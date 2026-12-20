import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { DeviceRegistry } from "../../delivery/http/access/devices.ts";
import type { PushOutboxStatus } from "../../delivery/http/http-helpers.ts";
import { pushEventMessage, type PushIdentity } from "./identity.ts";
import type { NotificationDeliveryRecord } from "../../agent/communication/notifications/types.ts";

export type PushNotice = {
  /** `thebe.activity` or `thebe.permission`, the categories the App registers. */
  category: string;
  /** Short and generic. Never filenames, logs or credentials. */
  title: string;
  body: string;
  /** `thebe://...` route the App opens when the notice is tapped. */
  deepLink: string;
  /** Stable per event: the idempotency key the outbox and relay deduplicate on. */
  id: string;
  /**
   * What the notices are about, usually a ticket id. Notices with the same `ticket` keep their order
   * for one device and carry a sequence number to sort by. Without one, a notice stands alone.
   */
  ticket?: string;
  /** The selected Relay registration for an explicit device test. */
  relayDeviceId?: string;
  createdAt?: number;
};

export type PushNotifier = {
  /** Queues the notice for every device that registered with the relay for its category. */
  notify(notice: PushNotice): Promise<void>;
};

export type DurablePushNotifier = PushNotifier & {
  /** Attempts everything that is due now and waits for those attempts to finish. */
  flush(): Promise<void>;
  status(): PushOutboxStatus;
  history(limit: number): NotificationDeliveryRecord[];
  /** Stops the retry timer. Queued notices stay on disk. */
  close(): void;
  /** Re-arms the retry scheduler after a temporary quiesce. */
  resume?(): void;
};

type OutboxEntry = {
  /** `<relayDeviceId>|<ticket>`: one ordered queue per ticket per device. */
  queue: string;
  device: string;
  ticket: string;
  seq: number;
  id: string;
  category: string;
  title: string;
  body: string;
  deepLink: string;
  /** Failed attempts of any kind; drives the back-off. */
  failures: number;
  /** Failures where the relay answered with a transient error; three of them drop the notice. */
  transientFailures: number;
  nextAttemptAt: number;
  createdAt?: number;
  lastAttemptAt?: number;
  lastOutcome?: "failed" | "unknown";
  lastReason?: "relay_offline";
};

type Finished = {
  queue: string;
  device: string;
  id: string;
  outcome: "delivered" | "dropped";
  status?: "failed" | "skipped" | "unknown";
  reason?: string;
  at: number;
};

type SequenceState = {
  last: number;
  touchedAt: number;
};

type OutboxState = {
  version: 1;
  /** Last sequence number handed out per queue, so numbering continues after a restart. */
  seq: Record<string, SequenceState>;
  entries: OutboxEntry[];
  finished: Finished[];
  consecutiveFailures: number;
  lastError?: string;
  lastFailureAt?: number;
  quotaResetsAt?: number;
};

const OUTBOX_FILE = "push-outbox.json";
const FIRST_RETRY_SECONDS = 5;
const MAX_RETRY_SECONDS = 300;
const MAX_TRANSIENT_FAILURES = 3;
const MAX_QUEUE_LENGTH = 200;
const MAX_FINISHED = 1000;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

type Outcome =
  | { kind: "delivered" }
  | { kind: "obsolete"; reason: string }
  | { kind: "permanent"; reason: string }
  | { kind: "quota"; resetsAt?: number }
  | { kind: "transient"; reason: string }
  /** The attempt could not proceed, so wait and retry later. */
  | { kind: "unavailable"; reason: string };

/**
 * Hands signed, minimal events to the Push Relay for every device that registered with it for
 * this category. Core holds no APNs credentials; the relay does.
 *
 * Notices go through a durable outbox. Each ticket's notices for one device form a queue that is
 * delivered in order, one at a time, each with a sequence number. The head is retried with
 * back-off (5 s doubling to 300 s) and later notices wait behind it. When the relay is
 * unreachable, eligible notices keep retrying. When the relay
 * answers with a transient error the head is dropped after three of them; a permanent refusal
 * drops it at once. Every drop is recorded with its reason. A notice is retried under the same
 * `id`, which the relay uses to show it once.
 */
export function createPushNotifier(options: {
  relayUrl: string;
  identity: PushIdentity;
  devices: DeviceRegistry;
  /** Where the outbox is kept. Unset: kept in memory only. */
  dir?: string;
  fetch?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  /** Resolve original approval time or an eligibility failure before each delivery. */
  prepare?: (
    notice: Pick<PushNotice, "id" | "category" | "createdAt">
  ) => Promise<{ dropReason?: string; createdAt?: number } | undefined>;
}): DurablePushNotifier {
  const send = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const endpoint = new URL("/v1/events", options.relayUrl).toString();
  const file = options.dir ? join(options.dir, OUTBOX_FILE) : undefined;
  const state = load();
  const inflight = new Set<Promise<void>>();
  const running = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  function emptyState(): OutboxState {
    return {
      version: 1,
      seq: {},
      entries: [],
      finished: [],
      consecutiveFailures: 0,
    };
  }

  function load(): OutboxState {
    if (!file) return emptyState();
    try {
      const stored = JSON.parse(readFileSync(file, "utf8")) as unknown;
      if (!isRecord(stored) || stored.version !== 1) return emptyState();
      const cutoff = now().getTime() - RETENTION_MS;
      const entries = Array.isArray(stored.entries)
        ? stored.entries.filter(isOutboxEntry)
        : [];
      const pendingQueues = new Set(entries.map((entry) => entry.queue));
      const seq: Record<string, SequenceState> = {};
      entries.forEach((entry) => {
        const current = seq[entry.queue];
        seq[entry.queue] = {
          last: Math.max(current?.last ?? 0, entry.seq),
          touchedAt: Math.max(current?.touchedAt ?? 0, entry.nextAttemptAt),
        };
      });
      if (isRecord(stored.seq)) {
        for (const [queue, value] of Object.entries(stored.seq)) {
          if (
            !isSequenceState(value) ||
            (value.touchedAt < cutoff && !pendingQueues.has(queue))
          ) {
            continue;
          }
          const current = seq[queue];
          seq[queue] = current
            ? {
                last: Math.max(current.last, value.last),
                touchedAt: Math.max(current.touchedAt, value.touchedAt),
              }
            : value;
        }
      }
      const finished = Array.isArray(stored.finished)
        ? stored.finished
            .filter(isFinished)
            .filter((entry) => entry.at >= cutoff)
            .slice(-MAX_FINISHED)
        : [];
      return {
        version: 1,
        seq,
        entries,
        finished,
        consecutiveFailures:
          typeof stored.consecutiveFailures === "number" &&
          Number.isInteger(stored.consecutiveFailures) &&
          stored.consecutiveFailures >= 0
            ? stored.consecutiveFailures
            : 0,
        lastError:
          typeof stored.lastError === "string" ? stored.lastError : undefined,
        lastFailureAt:
          typeof stored.lastFailureAt === "number" &&
          Number.isFinite(stored.lastFailureAt)
            ? stored.lastFailureAt
            : undefined,
        quotaResetsAt: validTimestamp(stored.quotaResetsAt),
      };
    } catch {
      return emptyState();
    }
  }

  function persist(): void {
    if (!file) return;
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(temporary, `${JSON.stringify(state)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
      renameSync(temporary, file);
    } catch {
      // A disk that cannot be written must not break the caller; the queue still works in memory.
      try {
        rmSync(temporary, { force: true });
      } catch {
        // Nothing else to clean up.
      }
    }
  }

  function finish(
    entry: OutboxEntry,
    outcome: Finished["outcome"],
    reason?: string,
    status?: Finished["status"]
  ): void {
    state.entries = state.entries.filter((candidate) => candidate !== entry);
    state.finished.push({
      queue: entry.queue,
      device: entry.device,
      id: entry.id,
      outcome,
      status,
      reason,
      at: now().getTime(),
    });
    if (state.finished.length > MAX_FINISHED) {
      state.finished.splice(0, state.finished.length - MAX_FINISHED);
    }
  }

  function enqueue(notice: PushNotice, device: string): void {
    const ticket = notice.ticket?.trim() || notice.id;
    const queue = `${device}|${ticket}`;
    const known =
      state.entries.some(
        (entry) => entry.device === device && entry.id === notice.id
      ) ||
      state.finished.some(
        (entry) => entry.device === device && entry.id === notice.id
      );
    if (known) return;
    const queued = state.entries.filter((entry) => entry.queue === queue);
    if (queued.length >= MAX_QUEUE_LENGTH) {
      // Never drop the notice currently being sent.
      const removable = running.has(queue) ? queued[1] : queued[0];
      if (removable) finish(removable, "dropped", "queue full");
    }
    const sequence = state.seq[queue] ?? { last: 0, touchedAt: 0 };
    sequence.last += 1;
    sequence.touchedAt = now().getTime();
    state.seq[queue] = sequence;
    state.entries.push({
      queue,
      device,
      ticket,
      seq: sequence.last,
      id: notice.id,
      category: notice.category,
      title: notice.title,
      body: notice.body,
      deepLink: notice.deepLink,
      failures: 0,
      transientFailures: 0,
      nextAttemptAt: now().getTime(),
      createdAt: notice.createdAt ?? now().getTime(),
    });
  }

  function dueHeads(): { heads: OutboxEntry[]; nextAt?: number } {
    const seenQueues = new Set<string>();
    const heads: OutboxEntry[] = [];
    let nextAt: number | undefined;
    for (const entry of state.entries) {
      if (seenQueues.has(entry.queue)) continue;
      seenQueues.add(entry.queue);
      if (running.has(entry.queue)) continue;
      if (entry.nextAttemptAt <= now().getTime()) heads.push(entry);
      else nextAt = Math.min(nextAt ?? Infinity, entry.nextAttemptAt);
    }
    return { heads, nextAt };
  }

  function kick(): void {
    if (closed) return;
    if (timer) clearTimeout(timer);
    timer = undefined;
    const { heads, nextAt } = dueHeads();
    for (const entry of heads) {
      running.add(entry.queue);
      const attempt: Promise<void> = deliver(entry).finally(() => {
        running.delete(entry.queue);
        inflight.delete(attempt);
        kick();
      });
      inflight.add(attempt);
    }
    if (nextAt !== undefined) {
      timer = setTimeout(kick, Math.max(0, nextAt - now().getTime()));
      timer.unref?.();
    }
  }

  async function deliver(entry: OutboxEntry): Promise<void> {
    const outcome = await attempt(entry);
    if (outcome.kind === "obsolete") {
      finish(
        entry,
        "dropped",
        outcome.reason,
        entry.lastOutcome === "unknown" ? "unknown" : "skipped"
      );
    } else if (outcome.kind === "quota") {
      state.consecutiveFailures = 0;
      if (outcome.resetsAt !== undefined) {
        state.quotaResetsAt = Math.max(
          state.quotaResetsAt ?? 0,
          outcome.resetsAt
        );
      }
      finish(entry, "dropped", "push_quota_exceeded", "skipped");
    } else if (outcome.kind === "delivered" || outcome.kind === "permanent") {
      state.consecutiveFailures = 0;
      if (outcome.kind === "delivered") finish(entry, "delivered");
      else
        finish(
          entry,
          "dropped",
          outcome.reason,
          entry.lastOutcome === "unknown" ? "unknown" : "failed"
        );
    } else {
      state.consecutiveFailures += 1;
      state.lastError = outcome.reason;
      state.lastFailureAt = now().getTime();
      entry.lastAttemptAt = state.lastFailureAt;
      entry.lastOutcome =
        outcome.reason === "relay response timed out" ||
        entry.lastOutcome === "unknown"
          ? "unknown"
          : "failed";
      entry.lastReason =
        outcome.reason === "relay unreachable" ? "relay_offline" : undefined;
      entry.failures += 1;
      if (outcome.kind === "transient") entry.transientFailures += 1;
      if (entry.transientFailures >= MAX_TRANSIENT_FAILURES) {
        finish(
          entry,
          "dropped",
          `${entry.transientFailures} transient failures, last: ${outcome.reason}`,
          entry.lastOutcome
        );
      } else {
        const seconds = Math.min(
          MAX_RETRY_SECONDS,
          FIRST_RETRY_SECONDS * 2 ** (entry.failures - 1)
        );
        entry.nextAttemptAt = now().getTime() + seconds * 1000;
      }
    }
    persist();
  }

  async function attempt(entry: OutboxEntry): Promise<Outcome> {
    let createdAt: number | undefined;
    if (options.prepare) {
      try {
        const prepared = await options.prepare({
          id: entry.id,
          category: entry.category,
          createdAt: entry.createdAt,
        });
        if (prepared?.dropReason)
          return { kind: "obsolete", reason: prepared.dropReason };
        createdAt = prepared?.createdAt;
      } catch {
        return {
          kind: "unavailable",
          reason: "push notice validity check failed",
        };
      }
    }
    try {
      const devices = await options.devices.list();
      if (
        !devices.some(
          (device) =>
            device.relayDeviceId === entry.device &&
            (entry.category === "thebe.push_test" ||
              device.categories.includes(entry.category))
        )
      ) {
        return { kind: "obsolete", reason: "device no longer subscribed" };
      }
    } catch {
      return { kind: "unavailable", reason: "device registry unavailable" };
    }
    // Signed afresh each time: the relay refuses events older than five minutes, while `id` stays.
    const event = {
      relayDeviceId: entry.device,
      id: entry.id,
      ts: Math.floor(now().getTime() / 1000),
      category: entry.category,
      title: entry.title,
      body: entry.body,
      deepLink: entry.deepLink,
      ticket: entry.ticket,
      seq: entry.seq,
      ...(createdAt === undefined ? {} : { createdAt }),
    };
    let response: Response;
    try {
      response = await send(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...event,
          signature: options.identity.sign(pushEventMessage(event)),
        }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 5000),
      });
    } catch (error) {
      return {
        kind: "unavailable",
        reason:
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError")
            ? "relay response timed out"
            : "relay unreachable",
      };
    }
    if (response.ok) return { kind: "delivered" };
    let relayError: string | undefined;
    let relayCode: unknown;
    try {
      const body: unknown = await response.json();
      if (isRecord(body)) {
        if (typeof body.error === "string") relayError = body.error;
        relayCode = body.code;
      }
    } catch {
      // Not the relay's JSON: probably a proxy in front of it.
    }
    const status = response.status;
    const detail = relayError ? `: ${relayError}` : "";
    if (status === 429 && relayCode === "push_quota_exceeded") {
      const retryAfter = response.headers.get("Retry-After");
      // The relay computes the delay from whole Unix seconds to its UTC reset.
      const resetsAt =
        retryAfter && /^\d+$/.test(retryAfter)
          ? validTimestamp(
              (Math.floor(now().getTime() / 1000) + Number(retryAfter)) * 1000
            )
          : undefined;
      return { kind: "quota", resetsAt };
    }
    if (relayCode === "apns_result_unknown") {
      return { kind: "unavailable", reason: "relay response timed out" };
    }
    if (status === 408 || status === 429) {
      return { kind: "unavailable", reason: `relay busy (${status})${detail}` };
    }
    if (status >= 400 && status < 500) {
      return {
        kind: "permanent",
        reason: `relay refused (${status})${detail}`,
      };
    }
    if (relayError) {
      return {
        kind: "transient",
        reason: `relay answered ${status}${detail}`,
      };
    }
    return { kind: "unavailable", reason: `relay unavailable (${status})` };
  }

  kick();

  return {
    async notify(notice) {
      let devices;
      try {
        devices = await options.devices.list();
      } catch {
        return;
      }
      for (const device of devices) {
        if (
          device.relayDeviceId &&
          (notice.relayDeviceId
            ? device.relayDeviceId === notice.relayDeviceId
            : device.categories.includes(notice.category))
        ) {
          enqueue(notice, device.relayDeviceId);
        }
      }
      persist();
      kick();
    },
    async flush() {
      kick();
      while (inflight.size > 0) await Promise.allSettled(inflight);
    },
    history(limit) {
      const pending: NotificationDeliveryRecord[] = state.entries.map(
        (entry) => ({
          id: `app:${entry.device}:${entry.id}`,
          eventId: entry.id,
          targetId: entry.device,
          transport: "app",
          at: new Date(
            entry.lastAttemptAt ?? entry.createdAt ?? entry.nextAttemptAt
          ).toISOString(),
          status: entry.lastOutcome ?? "queued",
          ...(entry.lastOutcome
            ? {
                reason:
                  entry.lastOutcome === "unknown"
                    ? "relay_result_unknown"
                    : entry.lastReason === "relay_offline"
                      ? "relay_offline"
                      : "retry_pending",
              }
            : {}),
        })
      );
      const finished: NotificationDeliveryRecord[] = state.finished.map(
        (entry) => ({
          id: `app:${entry.device}:${entry.id}`,
          eventId: entry.id,
          targetId: entry.device,
          transport: "app",
          at: new Date(entry.at).toISOString(),
          status:
            entry.outcome === "delivered"
              ? "accepted"
              : (entry.status ?? "failed"),
          ...(entry.reason
            ? {
                reason:
                  entry.status === "skipped"
                    ? "routing_skipped"
                    : entry.status === "unknown"
                      ? "relay_result_unknown"
                      : "provider_rejected",
              }
            : {}),
        })
      );
      return [...pending, ...finished]
        .sort(
          (left, right) =>
            right.at.localeCompare(left.at) || left.id.localeCompare(right.id)
        )
        .slice(0, limit);
    },
    status() {
      const dropped = state.finished.filter(
        (entry) => entry.outcome === "dropped"
      );
      const last = dropped.at(-1);
      const lastDelivered = state.finished.findLast(
        (entry) => entry.outcome === "delivered"
      );
      const quotaResetsAt = state.quotaResetsAt;
      return {
        pending: state.entries.length,
        consecutiveFailures: state.consecutiveFailures,
        dropped: dropped.length,
        ...(quotaResetsAt !== undefined && quotaResetsAt > now().getTime()
          ? { quotaResetsAt: new Date(quotaResetsAt).toISOString() }
          : {}),
        ...(state.lastError ? { lastError: state.lastError } : {}),
        ...(state.lastFailureAt
          ? { lastFailureAt: new Date(state.lastFailureAt).toISOString() }
          : {}),
        ...(lastDelivered
          ? { lastDeliveredAt: new Date(lastDelivered.at).toISOString() }
          : {}),
        ...(last
          ? {
              lastDrop: {
                id: last.id,
                reason: last.reason ?? "dropped",
                at: new Date(last.at).toISOString(),
              },
            }
          : {}),
      };
    },
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      timer = undefined;
    },
    resume() {
      closed = false;
      kick();
    },
  };
}

function validTimestamp(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(new Date(value).getTime())
    ? value
    : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isSequenceState(value: unknown): value is SequenceState {
  return (
    isRecord(value) &&
    typeof value.last === "number" &&
    Number.isInteger(value.last) &&
    value.last >= 0 &&
    typeof value.touchedAt === "number" &&
    Number.isFinite(value.touchedAt)
  );
}

function isOutboxEntry(value: unknown): value is OutboxEntry {
  return (
    isRecord(value) &&
    typeof value.queue === "string" &&
    typeof value.device === "string" &&
    typeof value.ticket === "string" &&
    typeof value.seq === "number" &&
    Number.isInteger(value.seq) &&
    value.seq > 0 &&
    typeof value.id === "string" &&
    typeof value.category === "string" &&
    typeof value.title === "string" &&
    typeof value.body === "string" &&
    typeof value.deepLink === "string" &&
    typeof value.failures === "number" &&
    Number.isInteger(value.failures) &&
    value.failures >= 0 &&
    typeof value.transientFailures === "number" &&
    Number.isInteger(value.transientFailures) &&
    value.transientFailures >= 0 &&
    typeof value.nextAttemptAt === "number" &&
    Number.isFinite(value.nextAttemptAt)
  );
}

function isFinished(value: unknown): value is Finished {
  return (
    isRecord(value) &&
    typeof value.queue === "string" &&
    typeof value.device === "string" &&
    typeof value.id === "string" &&
    (value.outcome === "delivered" || value.outcome === "dropped") &&
    (value.reason === undefined || typeof value.reason === "string") &&
    typeof value.at === "number" &&
    Number.isFinite(value.at)
  );
}

import { z } from "zod";
import { openPushOutbox } from "./outbox-storage.ts";
import type {
  DeviceRegistration,
  DeviceRegistry,
} from "../../delivery/http/access/devices.ts";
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
  enqueueHeld?(notice: PushNotice): Promise<boolean>;
  /** Attempts everything that is due now and waits for those attempts to finish. */
  flush(): Promise<void>;
  status(): PushOutboxStatus;
  history(
    limit: number,
    devices?: DeviceRegistration[]
  ): NotificationDeliveryRecord[];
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
  attempts?: PushAttempt[];
  lastOutcome?: "failed" | "unknown";
  lastReason?:
    | "relay_offline"
    | "apns_temporary_failure"
    | "delivery_paused"
    | "retry_pending";
};

type Finished = {
  queue: string;
  device: string;
  id: string;
  outcome: "delivered" | "dropped";
  status?: "failed" | "skipped" | "unknown";
  reason?: string;
  at: number;
  attempts?: PushAttempt[];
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

const FIRST_RETRY_SECONDS = 5;
const MAX_RETRY_SECONDS = 300;
const MAX_TRANSIENT_FAILURES = 3;
const MAX_QUEUE_LENGTH = 200;
const MAX_FINISHED = 1000;
const MAX_ATTEMPTS = 20;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const pushAttempt = z.object({
  at: z.iso.datetime(),
  status: z.enum(["queued", "accepted", "unknown", "skipped", "failed"]),
  reason: z
    .enum([
      "relay_offline",
      "apns_temporary_failure",
      "delivery_paused",
      "retry_pending",
      "relay_result_unknown",
      "device_token_invalid",
      "device_revoked",
      "device_unsubscribed",
      "push_quota_exceeded",
      "push_test_rate_limited",
      "apns_rejected",
      "notice_expired",
      "approval_resolved",
      "routing_skipped",
      "provider_rejected",
    ])
    .optional(),
  nextAttemptAt: z.iso.datetime().optional(),
});
type PushAttempt = z.infer<typeof pushAttempt>;

// Damaged optional diagnostics must not invalidate queued work or deduplication keys.
function retainedAttempts(value: unknown): PushAttempt[] | undefined {
  if (!Array.isArray(value)) return;
  return value.slice(-MAX_ATTEMPTS).flatMap((row) => {
    const result = pushAttempt.safeParse(row);
    return result.success ? [result.data] : [];
  });
}

function recordAttempt(entry: OutboxEntry, step: PushAttempt) {
  const attempts = (entry.attempts ??= []);
  attempts.push(step);
  if (attempts.length > MAX_ATTEMPTS) attempts.shift();
}

type Outcome =
  | { kind: "delivered" }
  | {
      kind: "paused";
      seconds: number;
      reason: "delivery_paused" | "push_test_rate_limited";
    }
  | { kind: "unknown" }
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
  const storage = openPushOutbox<OutboxState>(options.dir, now, decode, {
    version: 1,
    seq: {},
    entries: [],
    finished: [],
    consecutiveFailures: 0,
  });
  const { state, persist } = storage;
  const inflight = new Set<Promise<void>>();
  const running = new Set<string>();
  const recoveryAt = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  function decode(stored: unknown): OutboxState {
    if (
      !isRecord(stored) ||
      stored.version !== 1 ||
      !isRecord(stored.seq) ||
      !Array.isArray(stored.entries) ||
      !stored.entries.every(isOutboxEntry) ||
      !Array.isArray(stored.finished) ||
      !stored.finished.every(isFinished)
    ) {
      throw new Error("Invalid push outbox");
    }
    const cutoff = now().getTime() - RETENTION_MS;
    const entries = stored.entries.map((entry) => ({
      ...entry,
      attempts: retainedAttempts(entry.attempts),
    }));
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
    const finished = stored.finished
      .filter((entry) => entry.at >= cutoff)
      .slice(-MAX_FINISHED)
      .map((entry) => ({
        ...entry,
        reason: safeDiagnostic(entry.reason),
        attempts: retainedAttempts(entry.attempts),
      }));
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
      lastError: safeDiagnostic(stored.lastError),
      lastFailureAt: validTimestamp(stored.lastFailureAt),
      quotaResetsAt: validTimestamp(stored.quotaResetsAt),
    };
  }

  function finish(
    entry: OutboxEntry,
    outcome: Finished["outcome"],
    reason?: string,
    status?: Finished["status"]
  ): void {
    state.entries = state.entries.filter((candidate) => candidate !== entry);
    const at = now().getTime();
    if (reason !== "queue full")
      recordAttempt(entry, {
        at: new Date(at).toISOString(),
        status: outcome === "delivered" ? "accepted" : (status ?? "failed"),
        reason: reason ? finishedReason({ reason, status }) : undefined,
      });
    state.finished.push({
      queue: entry.queue,
      device: entry.device,
      id: entry.id,
      outcome,
      status:
        outcome === "dropped" && entry.lastOutcome === "unknown"
          ? "unknown"
          : status,
      reason,
      at,
      attempts: entry.attempts,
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
    const at = now().getTime();
    if (recoveryAt.size) {
      const pending = new Set(state.entries.map((entry) => entry.device));
      for (const device of recoveryAt.keys())
        if (!pending.has(device)) recoveryAt.delete(device);
    }
    let nextAt: number | undefined;
    for (const entry of state.entries) {
      if (seenQueues.has(entry.queue)) continue;
      seenQueues.add(entry.queue);
      if (running.has(entry.queue)) continue;
      const slot = recoveryAt.get(entry.device);
      if (slot !== undefined)
        entry.nextAttemptAt = Math.max(entry.nextAttemptAt, slot);
      if (entry.nextAttemptAt <= at) {
        if (slot !== undefined || entry.lastReason === "delivery_paused") {
          recoveryAt.set(entry.device, at + 1000);
        }
        heads.push(entry);
      } else {
        nextAt = Math.min(nextAt ?? Infinity, entry.nextAttemptAt);
      }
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
    if (outcome.kind === "paused") {
      entry.lastAttemptAt = now().getTime();
      entry.nextAttemptAt = entry.lastAttemptAt + outcome.seconds * 1000;
      entry.lastReason =
        outcome.reason === "delivery_paused"
          ? "delivery_paused"
          : "retry_pending";
      if (entry.lastOutcome !== "unknown") delete entry.lastOutcome;
      recordAttempt(entry, {
        at: new Date(entry.lastAttemptAt).toISOString(),
        status: "queued",
        reason: outcome.reason,
        nextAttemptAt: new Date(entry.nextAttemptAt).toISOString(),
      });
    } else if (outcome.kind === "obsolete") {
      finish(entry, "dropped", outcome.reason, "skipped");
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
      else finish(entry, "dropped", outcome.reason, "failed");
    } else {
      state.consecutiveFailures += 1;
      const reason =
        outcome.kind === "unknown" ? "relay result unknown" : outcome.reason;
      state.lastError = reason;
      state.lastFailureAt = now().getTime();
      entry.lastAttemptAt = state.lastFailureAt;
      entry.lastOutcome =
        outcome.kind === "unknown" || entry.lastOutcome === "unknown"
          ? "unknown"
          : "failed";
      entry.lastReason =
        reason === "relay unreachable"
          ? "relay_offline"
          : reason === "apns_temporary_failure"
            ? reason
            : "retry_pending";
      entry.failures += 1;
      if (outcome.kind === "transient") entry.transientFailures += 1;
      if (entry.transientFailures >= MAX_TRANSIENT_FAILURES) {
        finish(
          entry,
          "dropped",
          reason === "apns_temporary_failure"
            ? reason
            : `${entry.transientFailures} transient failures, last: ${reason}`,
          "failed"
        );
      } else {
        const seconds = Math.min(
          MAX_RETRY_SECONDS,
          FIRST_RETRY_SECONDS * 2 ** (entry.failures - 1)
        );
        entry.nextAttemptAt = now().getTime() + seconds * 1000;
        recordAttempt(entry, {
          at: new Date(entry.lastAttemptAt).toISOString(),
          status: outcome.kind === "unknown" ? "unknown" : "failed",
          reason:
            outcome.kind === "unknown"
              ? "relay_result_unknown"
              : entry.lastReason,
          nextAttemptAt: new Date(entry.nextAttemptAt).toISOString(),
        });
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
      const device = (await options.devices.list()).find(
        (row) => row.relayDeviceId === entry.device
      );
      if (!device) return { kind: "obsolete", reason: "device_revoked" };
      if (
        entry.category !== "thebe.push_test" &&
        !device.categories.includes(entry.category)
      ) {
        return { kind: "obsolete", reason: "device_unsubscribed" };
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
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...event,
          signature: options.identity.sign(pushEventMessage(event)),
        }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 5000),
      });
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined;
      const code = isRecord(cause) ? cause.code : undefined;
      if (
        error instanceof Error &&
        (error.name === "TimeoutError" ||
          error.name === "AbortError" ||
          error.message === "socket hang up" ||
          code === "ECONNRESET" ||
          code === "UND_ERR_SOCKET" ||
          code === "UND_ERR_HEADERS_TIMEOUT" ||
          code === "UND_ERR_BODY_TIMEOUT")
      )
        return { kind: "unknown" };
      return { kind: "unavailable", reason: "relay unreachable" };
    }
    return relayOutcome(
      response,
      now().getTime(),
      createdAt !== undefined,
      entry.category
    );
  }

  async function enqueueHeld(notice: PushNotice): Promise<boolean> {
    const devices = await options.devices.list();
    let matched = false;
    for (const device of devices) {
      if (
        device.relayDeviceId &&
        (notice.relayDeviceId
          ? device.relayDeviceId === notice.relayDeviceId
          : device.categories.includes(notice.category))
      ) {
        matched = true;
        enqueue(notice, device.relayDeviceId);
      }
    }
    if (matched) {
      persist();
      kick();
    }
    return matched;
  }

  kick();

  return {
    enqueueHeld,
    async notify(notice) {
      await enqueueHeld(notice).catch(() => undefined);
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
          attempts: entry.attempts?.slice(),
          ...(entry.lastAttemptAt !== undefined
            ? {
                nextAttemptAt: new Date(entry.nextAttemptAt).toISOString(),
                reason:
                  entry.lastOutcome === "unknown"
                    ? "relay_result_unknown"
                    : (entry.attempts?.at(-1)?.reason ??
                      entry.lastReason ??
                      "retry_pending"),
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
          attempts: entry.attempts?.slice(),
          status:
            entry.outcome === "delivered"
              ? "accepted"
              : (entry.status ?? "failed"),
          ...(entry.reason ? { reason: finishedReason(entry) } : {}),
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
        storage: storage.status(),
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
      storage.close();
      if (timer) clearTimeout(timer);
      timer = undefined;
    },
    resume() {
      closed = false;
      storage.resume();
      kick();
    },
  };
}

function finishedReason(entry: Pick<Finished, "status" | "reason">) {
  if (entry.status === "unknown") return "relay_result_unknown";
  switch (entry.reason) {
    case "device_token_invalid":
    case "device_revoked":
    case "device_unsubscribed":
    case "push_quota_exceeded":
    case "apns_rejected":
      return entry.reason;
    case "push notice expired":
    case "approval notice expired":
      return "notice_expired";
    case "approval no longer pending":
      return "approval_resolved";
    case "apns_temporary_failure":
      return "apns_temporary_failure";
    default:
      return entry.status === "skipped"
        ? "routing_skipped"
        : "provider_rejected";
  }
}

async function relayOutcome(
  response: Response,
  now: number,
  signedV3: boolean,
  category: string
): Promise<Outcome> {
  const status = response.status;
  if (response.ok && !signedV3) return { kind: "delivered" };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    // A proxy can return a non-JSON response.
  }
  const code = isRecord(body) ? body.code : undefined;
  if (response.ok) {
    return status === 200 &&
      isRecord(body) &&
      body.ok === true &&
      !body.error &&
      !code
      ? { kind: "delivered" }
      : { kind: "unknown" };
  }
  const message =
    isRecord(body) && typeof body.error === "string" ? body.error : undefined;
  const hint = response.headers.get("Retry-After");
  const seconds = hint && /^\d+$/.test(hint) ? Number(hint) : undefined;
  if (
    status === 503 &&
    (code === "delivery_paused" ||
      (code === undefined && message === "delivery paused"))
  ) {
    return {
      kind: "paused",
      reason: "delivery_paused",
      seconds: Math.min(
        MAX_RETRY_SECONDS,
        Math.max(FIRST_RETRY_SECONDS, seconds ?? 60)
      ),
    };
  }
  if (
    status === 429 &&
    category === "thebe.push_test" &&
    code === "push_test_rate_limited"
  ) {
    return {
      kind: "paused",
      reason: code,
      seconds:
        seconds !== undefined && seconds >= 1 && seconds <= 60 ? seconds : 60,
    };
  }
  if (status === 429 && code === "push_quota_exceeded") {
    const resetsAt =
      seconds === undefined
        ? undefined
        : validTimestamp((Math.floor(now / 1000) + seconds) * 1000);
    return { kind: "quota", resetsAt };
  }
  if (status === 410)
    return { kind: "permanent", reason: "device_token_invalid" };
  if (status === 502) {
    if (code === "apns_result_unknown") return { kind: "unknown" };
    if (code === "apns_rejected") return { kind: "permanent", reason: code };
    if (code === "apns_temporary_failure")
      return { kind: "transient", reason: code };
    if (message === "APNs refused the notice")
      return { kind: "transient", reason: message };
    if (!message) return { kind: "unknown" };
  }
  if (status === 408 || status === 504) return { kind: "unknown" };
  if (status === 429)
    return { kind: "unavailable", reason: "relay busy (429)" };
  if (status >= 400 && status < 500) {
    const detail =
      status === 401 && message === "bad signature" ? ": bad signature" : "";
    return { kind: "permanent", reason: `relay refused (${status})${detail}` };
  }
  if (message) return { kind: "transient", reason: `relay answered ${status}` };
  return { kind: "unavailable", reason: `relay unavailable (${status})` };
}

const diagnostics = new Set([
  "delivery_paused",
  "relay result unknown",
  "relay unreachable",
  "push notice validity check failed",
  "device registry unavailable",
  "relay busy (429)",
  "APNs refused the notice",
  "apns_temporary_failure",
  "device_token_invalid",
  "device_revoked",
  "device_unsubscribed",
  "push_quota_exceeded",
  "apns_rejected",
  "push notice expired",
  "approval notice expired",
  "approval no longer pending",
  "queue full",
  "Relay does not support this notice",
  "official relay only accepts approval notices",
  "relay refused (401): bad signature",
]);
function safeDiagnostic(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  if (diagnostics.has(value)) return value;
  if (/^relay (?:refused|unavailable) \(\d{3}\)$/.test(value)) return value;
  if (
    /^(?:3 transient failures, last: )?(?:relay answered \d{3}|APNs refused the notice)$/.test(
      value
    )
  )
    return value;
  return "relay delivery failed";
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
    validTimestamp(value.nextAttemptAt) !== undefined &&
    (value.createdAt === undefined ||
      validTimestamp(value.createdAt) !== undefined) &&
    (value.lastAttemptAt === undefined ||
      validTimestamp(value.lastAttemptAt) !== undefined) &&
    (value.lastOutcome === undefined ||
      value.lastOutcome === "failed" ||
      value.lastOutcome === "unknown") &&
    (value.lastReason === undefined ||
      [
        "relay_offline",
        "apns_temporary_failure",
        "delivery_paused",
        "retry_pending",
      ].includes(String(value.lastReason)))
  );
}

function isFinished(value: unknown): value is Finished {
  return (
    isRecord(value) &&
    typeof value.queue === "string" &&
    typeof value.device === "string" &&
    typeof value.id === "string" &&
    (value.outcome === "delivered" || value.outcome === "dropped") &&
    (value.status === undefined ||
      value.status === "skipped" ||
      value.status === "failed" ||
      value.status === "unknown") &&
    (value.reason === undefined || typeof value.reason === "string") &&
    typeof value.at === "number" &&
    validTimestamp(value.at) !== undefined
  );
}

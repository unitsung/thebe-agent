import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { writeFileAtomic } from "../../atomic-write.ts";
import {
  isQuiet,
  msUntilQuietEnds,
  type QuietHours,
  type QuietHoursStore,
} from "../../agent/communication/notifications/quiet-hours.ts";
import type { NotificationDeliveryRecord } from "../../agent/communication/notifications/types.ts";
import type { DurablePushNotifier, PushNotice } from "./notifier.ts";

export const DEFAULT_HELD_NOTICES = 10;
const RETRY_MS = 5000;
const MAX_SKIPS = 100;
const HELD_FILE = "quiet-held.json";
const SKIPPED_FILE = "quiet-skipped.json";

export type QuietHoursNotifier = DurablePushNotifier & {
  resume(): Promise<void>;
  reschedule(): Promise<void>;
  stop(): void;
};

const notices = z.array(
  z.object({
    id: z.string(),
    title: z.string(),
    body: z.string(),
    category: z.string(),
    deepLink: z.string(),
    ticket: z.string().optional(),
    relayDeviceId: z.string().optional(),
    createdAt: z.number().min(0).max(8.64e15).optional(),
  })
);

const summary = z.object({
  overflow: z.int().nonnegative(),
  skipped: z.array(
    z.object({
      eventId: z.string(),
      targetId: z.string(),
      targeted: z.boolean().optional(),
      at: z.iso.datetime(),
      reason: z.enum([
        "quiet_overflow",
        "device_revoked",
        "device_unsubscribed",
      ]),
    })
  ),
});

type Skip = z.infer<typeof summary>["skipped"][number];

export function createQuietHoursNotifier(options: {
  inner: DurablePushNotifier;
  quiet: QuietHoursStore;
  dir?: string;
  now?: () => Date;
  maxHeld?: number;
  expiresAt?: (notice: PushNotice) => number | undefined;
}): QuietHoursNotifier {
  const now = options.now ?? (() => new Date());
  const maxHeld = options.maxHeld ?? DEFAULT_HELD_NOTICES;
  const { inner, dir } = options;
  const blocked = new Set<string>();
  let retrying = false;
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let chain = Promise.resolve();
  let window: QuietHours | undefined;

  function load<T>(name: string, schema: z.ZodType<T>, empty: T): T {
    if (!dir) return empty;
    try {
      return schema.parse(JSON.parse(readFileSync(join(dir, name), "utf8")));
    } catch (error) {
      if (!(
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
      ))
        blocked.add(name);
      return empty;
    }
  }

  // Older Core versions read quiet-held.json as an array on rollback.
  let held: PushNotice[] = load(HELD_FILE, notices, []).slice(-maxHeld);
  const log = load(SKIPPED_FILE, summary, { overflow: 0, skipped: [] });

  async function save() {
    if (!dirty || !dir) return;
    await mkdir(dir, { recursive: true });
    const mode = { mode: 0o600, flush: true };
    if (!blocked.has(HELD_FILE))
      await writeFileAtomic(
        join(dir, HELD_FILE),
        JSON.stringify(held) + "\n",
        mode
      );
    if (log.skipped.length && !blocked.has(SKIPPED_FILE))
      await writeFileAtomic(
        join(dir, SKIPPED_FILE),
        JSON.stringify(log) + "\n",
        mode
      );
    dirty = false;
  }

  function skip(notice: PushNotice, reason: Skip["reason"]) {
    if (reason === "quiet_overflow") log.overflow++;
    log.skipped.push({
      eventId: notice.id,
      targetId: notice.relayDeviceId ?? "quiet",
      targeted: Boolean(notice.relayDeviceId),
      at: now().toISOString(),
      reason,
    });
    if (log.skipped.length > MAX_SKIPS) log.skipped.shift();
  }

  function hold(notice: PushNotice) {
    const prior = held.find((row) => row.id === notice.id);
    held = held.filter((row) => row.id !== notice.id);
    held.push({
      ...notice,
      createdAt: prior?.createdAt ?? notice.createdAt ?? now().getTime(),
    });
    if (held.length > maxHeld) skip(held.shift()!, "quiet_overflow");
    dirty = true;
  }

  function stop() {
    stopped = true;
    clearTimeout(timer);
    timer = undefined;
  }

  function releaseTime() {
    const at = now();
    if (window && isQuiet(window, at))
      return at.getTime() + msUntilQuietEnds(window, at);
    return undefined;
  }

  function expires(notice: PushNotice, releaseAt: number | undefined) {
    const deadline = options.expiresAt?.(notice);
    return (
      deadline !== undefined && releaseAt !== undefined && deadline <= releaseAt
    );
  }

  async function release() {
    while (held.length && !stopped) {
      const notice = held[0]!;
      if (inner.enqueueHeld && !(await inner.enqueueHeld(notice))) {
        skip(
          notice,
          notice.relayDeviceId ? "device_revoked" : "device_unsubscribed"
        );
      } else {
        if (!inner.enqueueHeld) await inner.notify(notice);
        const storage = inner.status().storage;
        if (
          storage &&
          (storage.unsavedChanges || (dir && storage.state !== "saved"))
        ) {
          retrying = true;
          return;
        }
      }
      held.shift();
      dirty = true;
    }
  }

  function reschedule(notice?: PushNotice): Promise<void> {
    chain = chain.then(async () => {
      clearTimeout(timer);
      timer = undefined;
      retrying = false;
      let until: number | undefined;
      try {
        window = await options.quiet.get();
        until = releaseTime();
        if (until !== undefined || held.length) {
          if (notice && until === undefined && held.length === maxHeld)
            await release();
          if (notice) hold(notice);
          if (until === undefined && !retrying) await release();
        } else if (notice) {
          await inner.notify(notice);
        }
        await save();
      } catch {
        retrying = true;
      }
      if (stopped) return;
      const delay = retrying
        ? RETRY_MS
        : held.length && until !== undefined
          ? until - now().getTime()
          : undefined;
      if (delay !== undefined) {
        timer = setTimeout(() => void reschedule(), delay);
        timer.unref?.();
      }
    });
    return chain;
  }

  return {
    notify: reschedule,
    reschedule,
    async resume() {
      stopped = false;
      inner.resume?.();
      await reschedule();
    },
    async flush() {
      await reschedule();
      await inner.flush();
    },
    status() {
      const status = inner.status();
      const releaseAt = releaseTime();
      const storageError = blocked.size > 0 || retrying;
      if (!held.length && !log.overflow && !releaseAt && !storageError)
        return status;
      return {
        ...status,
        quiet: {
          held: held.length,
          overflow: log.overflow,
          ...(releaseAt !== undefined
            ? {
                releaseAt: new Date(releaseAt).toISOString(),
                expiresBeforeRelease: held.filter((row) =>
                  expires(row, releaseAt)
                ).length,
              }
            : {}),
          ...(storageError ? { storageError: true } : {}),
        },
      };
    },
    history(limit, devices) {
      const releaseAt = releaseTime();
      const rows: NotificationDeliveryRecord[] = inner.history(limit);
      for (const row of held) {
        if (retrying && rows.some((entry) => entry.eventId === row.id))
          continue;
        // Broadcast recipients can change until release. Project current subscriptions only.
        const targets = row.relayDeviceId
          ? [row.relayDeviceId]
          : (devices?.flatMap((device) =>
              !device.revocation &&
              device.relayDeviceId &&
              device.categories.includes(row.category)
                ? [device.relayDeviceId]
                : []
            ) ?? ["quiet"]);
        for (const targetId of targets)
          rows.push({
            id:
              row.relayDeviceId || targetId === "quiet"
                ? `quiet:${row.id}`
                : `quiet:${targetId}:${row.id}`,
            eventId: row.id,
            targetId,
            transport: "app",
            at: new Date(row.createdAt ?? now().getTime()).toISOString(),
            status: "queued",
            reason:
              releaseAt === undefined
                ? "retry_pending"
                : expires(row, releaseAt)
                  ? "quiet_expiring"
                  : "quiet_hours",
            ...(releaseAt !== undefined
              ? { nextAttemptAt: new Date(releaseAt).toISOString() }
              : {}),
          });
      }
      for (const { targeted, ...row } of log.skipped) {
        if (devices && row.targetId === "quiet" && !targeted) continue;
        rows.push({
          ...row,
          id: `quiet:${row.eventId}`,
          transport: "app",
          status: "skipped",
        });
      }
      return rows
        .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
        .slice(0, limit);
    },
    close() {
      stop();
      inner.close();
    },
    stop,
  };
}

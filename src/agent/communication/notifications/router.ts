import { randomBytes, randomUUID } from "node:crypto";
import { testLink } from "./test-link.ts";
import { isQuiet, msUntilQuietEnds } from "./quiet-hours.ts";
import { channelIdentity, deliverToAdapters } from "./delivery.ts";
import type { NotificationDigest } from "./digest.ts";
import type { NotificationOutbox, NotificationTargetOrigin } from "./outbox.ts";
import {
  NotificationSettingsConflict,
  type NotificationSettingsStore,
} from "./settings.ts";
import {
  noticePriorityRank,
  type Notification,
  type NotificationAdapter,
  type NotificationDeliveryAttempt,
  type NotificationSettings,
  type NotificationStatus,
  type NotificationTarget,
  type NotificationTargetStatus,
  type NoticeCategory,
  type NoticePriority,
} from "./types.ts";

export type NotificationTestGuard = {
  requestId: string;
  expectedUpdatedAt: string;
  adapterRevision: string;
};
export class NotificationTestRepeated extends Error {}

export type NotificationDispatchResult = {
  id: string;
  /** Target ids that accepted the notice into their queue. */
  targets: string[];
  /** Targets skipped because the category, priority, or rate limit excluded them. */
  skipped: number;
};

/**
 * Selects destinations from settings and queues one entry per target. Delivery itself is the outbox's
 * job; a slow or broken adapter never blocks another target.
 */
export function createNotificationRouter(options: {
  settings: NotificationSettingsStore;
  outbox: NotificationOutbox;
  adapters: readonly NotificationAdapter[];
  digest?: NotificationDigest;
  now?: () => Date;
  onError?: (error: unknown) => void;
}) {
  const now = options.now ?? (() => new Date());
  let adapters = adapterMap(options.adapters);
  const rateWindows = new Map<string, number[]>();
  let adapterRevision = randomUUID();
  const inFlight = new Set<string>();
  const recentTests = new Set<string>();

  // Model a fresh business event. No adapter calls, reservations, outbox
  // writes or digest additions are allowed on this path.
  async function preview(category: NoticeCategory, priority: NoticePriority) {
    const settings = await options.settings.get();
    const at = now();
    const sample: Notification = {
      id: "preview",
      title: "",
      body: "",
      createdAt: at.toISOString(),
      category,
      priority,
    };
    const seen = new Set<string>();
    const targets = settings.targets.map((target) => {
      const row = {
        targetId: target.id,
        available: adapters.has(target.channel.source),
      };
      if (!target.enabled) return { ...row, decision: "disabled" };
      if (!isEnabledTarget(target, sample))
        return { ...row, decision: "filtered" };
      const key = channelIdentity(target.channel);
      if (seen.has(key)) return { ...row, decision: "duplicate" };
      seen.add(key);
      if (!row.available) return { ...row, decision: "unavailable" };
      if (options.digest?.canDigest(target, sample))
        return { ...row, decision: "digest" };
      if (!rateAllows(settings, target, sample, false))
        return { ...row, decision: "rate_limited" };
      const end = quietEnd(settings, target, sample, at);
      return end
        ? { ...row, decision: "quiet", notBefore: end.toISOString() }
        : { ...row, decision: "queue" };
    });
    return {
      category,
      priority,
      targets,
      updatedAt: settings.updatedAt,
      adapterRevision,
    };
  }

  async function notify(
    notification: Notification,
    dispatch: {
      extraTargets?: readonly NotificationTarget[];
      onlyTargets?: readonly NotificationTarget[];
      digest?: { target: NotificationTarget; origin: NotificationTargetOrigin };
    } = {}
  ): Promise<NotificationDispatchResult> {
    const settings = await options.settings.get();
    const allowedChannels = dispatch.onlyTargets?.map((target) =>
      channelIdentity(target.channel)
    );
    const digest = dispatch.digest;
    const targets = selectTargets(
      settings,
      notification,
      digest?.origin === "event"
        ? [digest.target]
        : (dispatch.onlyTargets ?? dispatch.extraTargets)
    ).filter((target) => {
      if (digest)
        return (
          target.id === digest.target.id &&
          channelIdentity(target.channel) ===
            channelIdentity(digest.target.channel)
        );
      return (
        !allowedChannels ||
        allowedChannels.includes(channelIdentity(target.channel))
      );
    });
    if (targets.length === 0) {
      return { id: notification.id, targets: [], skipped: 0 };
    }
    function origin(target: NotificationTarget): NotificationTargetOrigin {
      return settings.targets.includes(target) ? "settings" : "event";
    }
    const accepted: NotificationTarget[] = [];
    const immediate: NotificationTarget[] = [];
    let skipped = 0;
    const seenChannels = new Set<string>();
    for (const target of targets) {
      const channelKey = channelIdentity(target.channel);
      if (seenChannels.has(channelKey)) {
        skipped += 1;
        continue;
      }
      seenChannels.add(channelKey);
      const adapter = adapters.get(target.channel.source);
      if (!adapter) {
        skipped += 1;
        await options.outbox.recordDropped({
          targetId: target.id,
          notificationId: notification.id,
          reason: `adapter_missing:${target.channel.source}`,
        });
        continue;
      }
      const known = await options.outbox.has(target.id, notification.id);
      if (known) {
        accepted.push(target);
        continue;
      }
      if (
        !notification.reportPeriod &&
        !digest &&
        options.digest?.canDigest(target, notification)
      ) {
        await options.digest.add(target, notification, origin(target));
        accepted.push(target);
        continue;
      }
      if (!rateAllows(settings, target, notification)) {
        skipped += 1;
        await options.outbox.recordDropped({
          targetId: target.id,
          notificationId: notification.id,
          reason: "rate_limited",
        });
        continue;
      }
      accepted.push(target);
      immediate.push(target);
    }
    const quietTargets = immediate.map((target) => ({
      target,
      notBefore: quietEnd(settings, target, notification, now()),
    }));
    await options.outbox.enqueue(
      quietTargets.map(({ target, notBefore }) => ({
        target,
        origin: origin(target),
        notification,
        ...(notBefore ? { notBefore } : {}),
      }))
    );
    if (immediate.length > 0) {
      void options.outbox.flush().catch((error) => options.onError?.(error));
    }
    return {
      id: notification.id,
      targets: accepted.map((target) => target.id),
      skipped,
    };
  }

  /** Sends a test notice immediately, outside the queue, so the settings page gets a real answer. */
  async function test(
    targetId: string,
    receiptOrigin?: string,
    guard?: NotificationTestGuard
  ): Promise<
    | {
        found: true;
        target: NotificationTarget;
        attempt: NotificationDeliveryAttempt;
        eventId: string;
        recorded: boolean;
      }
    | { found: false }
  > {
    const settings = await options.settings.get();
    const target = settings.targets.find((row) => row.id === targetId);
    if (!target) return { found: false };
    if (guard) {
      if (
        guard.expectedUpdatedAt !== settings.updatedAt ||
        guard.adapterRevision !== adapterRevision
      )
        throw new NotificationSettingsConflict("Notification target changed.");
      if (inFlight.has(guard.requestId) || recentTests.has(guard.requestId))
        throw new NotificationTestRepeated();
      inFlight.add(guard.requestId);
    }
    try {
      return await sendTest(target, receiptOrigin);
    } finally {
      if (guard) {
        inFlight.delete(guard.requestId);
        recentTests.add(guard.requestId);
        if (recentTests.size > 4096)
          recentTests.delete(recentTests.values().next().value!);
      }
    }
  }
  async function sendTest(target: NotificationTarget, receiptOrigin?: string) {
    const eventId = `notification-test-${randomUUID()}`;
    const proof = receiptOrigin ? randomBytes(32).toString("hex") : undefined;
    const notification: Notification = {
      id: eventId,
      category: "pipeline",
      priority: "normal",
      title: "Thebe notification test",
      body: `Test reference ${eventId.slice(-8)}. Confirm receipt in Thebe.`,
      deepLink:
        receiptOrigin && proof
          ? testLink(receiptOrigin, proof)
          : "thebe://core",
      createdAt: now().toISOString(),
    };
    const result = await deliverToAdapters(adapters, {
      target,
      notification,
      idempotencyKey: notification.id,
    });
    const attempt = testOutcome(result);
    try {
      await options.outbox.recordTest(target, eventId, attempt, proof);
    } catch (error) {
      options.onError?.(error);
      return {
        found: true as const,
        target,
        attempt,
        eventId,
        recorded: false,
      };
    }
    return { found: true as const, target, attempt, eventId, recorded: true };
  }

  async function status(): Promise<NotificationStatus> {
    // Loading the outbox is what makes its in-memory status truthful after a restart.
    await options.outbox.pending();
    const settings = await options.settings.get();
    const targets: NotificationTargetStatus[] = settings.targets.map(
      (target) => ({
        targetId: target.id,
        ...(target.label ? { label: target.label } : {}),
        enabled: target.enabled,
        ...options.outbox.status(target.id, target.channel),
      })
    );
    const total = options.outbox.status();
    return {
      pending: total.pending,
      dropped: total.dropped,
      unknown: total.unknown,
      ...(total.lastError ? { lastError: total.lastError } : {}),
      ...(total.lastFailureAt ? { lastFailureAt: total.lastFailureAt } : {}),
      targets,
    };
  }

  function selectTargets(
    settings: NotificationSettings,
    notification: Notification,
    extraTargets: readonly NotificationTarget[] = []
  ): NotificationTarget[] {
    const byId = new Map<string, NotificationTarget>();
    for (const target of settings.targets) byId.set(target.id, target);
    for (const target of extraTargets) {
      if (!byId.has(target.id)) byId.set(target.id, target);
    }
    return [...byId.values()].filter((target) =>
      isEnabledTarget(target, notification)
    );
  }

  function setAdapters(next: readonly NotificationAdapter[]): void {
    adapters = adapterMap(next);
    adapterRevision = randomUUID();
  }

  function rateAllows(
    settings: NotificationSettings,
    target: NotificationTarget,
    notification: Notification,
    consume = true
  ): boolean {
    const limit = settings.rateLimitPerHour;
    if (limit <= 0 || notification.priority === "critical") return true;
    const at = now().getTime();
    const window = rateWindows.get(target.id) ?? [];
    const recent = window.filter((entry) => entry > at - 60 * 60 * 1_000);
    if (!consume) return recent.length < limit;
    if (recent.length >= limit) {
      rateWindows.set(target.id, recent);
      return false;
    }
    recent.push(at);
    rateWindows.set(target.id, recent);
    return true;
  }

  function quietEnd(
    settings: NotificationSettings,
    target: NotificationTarget,
    notification: Notification,
    at: Date
  ): Date | undefined {
    const window = target.quietHours ?? settings.defaultQuietHours;
    if (!window || !isQuiet(window, at)) return undefined;
    if (
      notification.priority === "critical" &&
      settings.criticalBypassesQuietHours
    ) {
      return undefined;
    }
    return new Date(at.getTime() + msUntilQuietEnds(window, at));
  }

  return {
    notify,
    preview,
    adapterRevision: () => adapterRevision,
    test,
    status,
    setAdapters,
    flush: () => options.outbox.flush(),
    start: () => options.outbox.start(),
    stop: () => options.outbox.stop(),
  };
}

function testOutcome(
  attempt: NotificationDeliveryAttempt
): NotificationDeliveryAttempt {
  switch (attempt.status) {
    case "sent":
      return { status: "sent" };
    case "unknown":
      return { status: "unknown", reason: "provider_result_unknown" };
    case "retry":
      return { status: "retry", reason: "temporarily_unavailable" };
    case "discard":
      return {
        status: "discard",
        reason:
          attempt.reason === "address_rejected"
            ? "address_rejected"
            : attempt.reason.startsWith("adapter_missing:")
              ? "adapter_missing"
              : "provider_rejected",
      };
  }
}

export function isEnabledTarget(
  target: NotificationTarget,
  notification: Notification
): boolean {
  if (!target.enabled) return false;
  if (
    notification.reportPeriod &&
    !target.reports?.includes(notification.reportPeriod)
  )
    return false;
  if (
    target.categories !== "all" &&
    !target.categories.includes(notification.category)
  ) {
    return false;
  }
  const minimum = target.minPriority ?? "low";
  return (
    noticePriorityRank(notification.priority) >= noticePriorityRank(minimum)
  );
}

function adapterMap(
  adapters: readonly NotificationAdapter[]
): Map<string, NotificationAdapter> {
  const ids = adapters.map((adapter) => adapter.id);
  if (ids.some((id) => !id.trim())) {
    throw new Error("Notification adapter ids must not be empty");
  }
  if (new Set(ids).size !== ids.length) {
    throw new Error("Notification adapter ids must be unique");
  }
  return new Map(adapters.map((adapter) => [adapter.id, adapter]));
}

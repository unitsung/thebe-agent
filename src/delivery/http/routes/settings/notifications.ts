import { z } from "zod";
import {
  NOTICE_CATEGORIES,
  NOTICE_PRIORITIES,
} from "../../../../agent/communication/notifications/types.ts";
import { NotificationTestRepeated } from "../../../../agent/communication/notifications/router.ts";
import {
  testLinkOrigin,
  testProofPattern,
} from "../../../../agent/communication/notifications/test-link.ts";
import { quiescedWrite, type ThebeHttpContext } from "../../context.ts";
import { json, readJson } from "../../http-helpers.ts";
import {
  NotificationInputError,
  NotificationSettingsConflict,
} from "../../../../agent/communication/notifications/settings.ts";
import {
  NOTIFICATION_CHANNEL_CONFIG_GROUPS,
  NotificationChannelConfigError,
  redactNotificationChannelConfig,
} from "../../../../agent/communication/notifications/channel-config.ts";
import { exportNotificationHistory } from "./notification-history-export.ts";

export const notificationTestReceipt = z.strictObject({
  proof: z.string().regex(testProofPattern),
  kind: z.enum(["received", "clicked"]),
});
export const notificationPreview = z.strictObject({
  category: z.enum(NOTICE_CATEGORIES),
  priority: z.enum(NOTICE_PRIORITIES),
});
const testGuard = z.strictObject({
  requestId: z.string().regex(/^[a-f0-9]{32}$/),
  expectedUpdatedAt: z.string().min(1).max(64),
  adapterRevision: z.string().uuid(),
});

/** Settings, test sends, status, and the external `send` entry point for devloop and other hosts. */
export async function handleNotificationRoutes(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  const { request, path, notifications } = context;
  if (!path.startsWith("/v1/notifications")) return undefined;
  if (path === "/v1/notifications/approvals" && request.method === "GET") {
    if (!context.agent)
      return json({ ok: false, error: "agent unavailable" }, 503);
    const [activity, denied, runtime] = await Promise.all([
      context.agent.listActivity("recent"),
      context.agent.listAudit({
        method: "activity.approval_denied",
        limit: 100,
      }),
      context.agent.listAudit({
        method: "runtime.approval_resolved",
        limit: 100,
      }),
    ]);
    const items = [
      ...activity.flatMap((row) =>
        row.receiptId && row.approval?.required
          ? [
              {
                id: row.id,
                kind: "activity",
                result: row.approval.approved ? "allowed" : "denied",
                at: row.approval.approvedAt ?? row.updatedAt,
                title: row.summary,
                activityId: row.id,
              },
            ]
          : []
      ),
      ...denied.entries.map((row) => ({
        id: row.subjectId ?? row.id,
        kind: "activity",
        result: "denied",
        at: row.timestamp,
      })),
      ...runtime.entries.map((row) => ({
        id: row.subjectId ?? row.id,
        kind: "runtime",
        title: row.summary,
        result:
          row.source === "allow"
            ? "allowed"
            : row.source === "expired" || row.source === "cancelled"
              ? row.source
              : "denied",
        at: row.timestamp,
        sessionId: row.sessionId,
      })),
    ];
    return json({
      items: items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100),
    });
  }
  if (!notifications) {
    return json({ ok: false, error: "notifications unavailable" }, 503);
  }
  if (path === "/v1/notifications/settings") {
    if (request.method === "GET") {
      return json({ settings: await notifications.settings() });
    }
    if (request.method === "PUT") {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      try {
        const body = await readJson(request);
        const value =
          body.settings && typeof body.settings === "object"
            ? body.settings
            : body;
        return json({ settings: await notifications.updateSettings(value) });
      } catch (error) {
        if (error instanceof NotificationSettingsConflict) {
          return json(
            {
              ok: false,
              error: error.message,
              code: "notification_settings_changed",
            },
            409
          );
        }
        if (error instanceof NotificationInputError) {
          return json(
            {
              ok: false,
              error: error.message,
              code: "invalid_notification_settings",
            },
            400
          );
        }
        throw error;
      }
    }
    return json(
      { ok: false, error: "Use GET or PUT", code: "method_not_allowed" },
      405
    );
  }
  if (path === "/v1/notifications/channels" && request.method === "GET") {
    return json({ channels: notifications.channels() });
  }
  if (path === "/v1/notifications/config") {
    if (!context.notificationConfig) {
      return json(
        { ok: false, error: "notification channel config unavailable" },
        503
      );
    }
    if (request.method === "GET") {
      return json({
        revision: notifications.adapterRevision(),
        config: redactNotificationChannelConfig(
          await context.notificationConfig.get()
        ),
        fields: NOTIFICATION_CHANNEL_CONFIG_GROUPS,
      });
    }
    if (request.method === "PUT") {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      try {
        const body = await readJson(request);
        const value =
          body.config && typeof body.config === "object" ? body.config : body;
        const saved = await notifications.saveChannelConfig(
          context.notificationConfig,
          value,
          body.expectedRevision
        );
        return json({
          revision: notifications.adapterRevision(),
          config: redactNotificationChannelConfig(saved),
          fields: NOTIFICATION_CHANNEL_CONFIG_GROUPS,
        });
      } catch (error) {
        if (error instanceof NotificationSettingsConflict)
          return json(
            {
              error: "Refresh channel configuration and retry.",
              code: "notification_config_changed",
            },
            409
          );
        if (error instanceof NotificationChannelConfigError) {
          return json(
            {
              ok: false,
              error: error.message,
              code: "invalid_notification_channel_config",
            },
            400
          );
        }
        throw error;
      }
    }
    return json(
      { ok: false, error: "Use GET or PUT", code: "method_not_allowed" },
      405
    );
  }
  if (path === "/v1/notifications/status" && request.method === "GET") {
    return json(await notifications.status());
  }
  if (path === "/v1/notifications/history-export" && request.method === "GET") {
    return exportNotificationHistory(notifications, context.url.searchParams);
  }
  if (path === "/v1/notifications/history" && request.method === "GET") {
    const limit = Number(context.url.searchParams.get("limit") ?? 100);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      return json(
        { ok: false, error: "limit must be an integer between 1 and 100" },
        400
      );
    }
    const query = context.url.searchParams;
    const offset = Number(query.get("offset") ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) {
      return json(
        { ok: false, error: "offset must be a nonnegative integer" },
        400
      );
    }
    const transport = query.get("transport");
    const target = query.get("targetId");
    const event = query.get("eventId");
    if (transport !== null && transport !== "app" && transport !== "channel") {
      return json(
        { ok: false, error: "transport must be app or channel" },
        400
      );
    }
    const count =
      target !== null || event !== null
        ? Number.MAX_SAFE_INTEGER
        : offset + limit + 1;
    const devices =
      target !== null && transport !== "channel"
        ? (await context.deviceRegistry?.list())?.filter(
            (device) => device.relayDeviceId === target
          )
        : undefined;
    const items = [
      ...(transport === "app" ? [] : await notifications.history(count)),
      ...(transport === "channel"
        ? []
        : (context.pushOutbox?.history?.(count, devices) ?? [])),
    ].filter(
      (row) =>
        (target === null || row.targetId === target) &&
        (event === null || row.eventId === event)
    );
    return json({
      items: items
        .sort(
          (left, right) =>
            right.at.localeCompare(left.at) || left.id.localeCompare(right.id)
        )
        .slice(offset, offset + limit),
      ...(items.length > offset + limit ? { nextOffset: offset + limit } : {}),
    });
  }
  if (path === "/v1/notifications/retry" && request.method === "POST") {
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    const { retryId } = await readJson(request);
    if (typeof retryId !== "string" || !retryId.trim())
      return json(
        { ok: false, error: "retryId is required", code: "invalid_body" },
        400
      );
    try {
      return (await notifications.retry(retryId))
        ? json({ queued: true }, 202)
        : json(
            {
              ok: false,
              error: "Retry no longer available",
              code: "retry_unavailable",
            },
            409
          );
    } catch {
      return json({ ok: false, error: "Could not schedule retry" }, 503);
    }
  }
  if (path === "/v1/notifications/test/receipt" && request.method === "POST") {
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    if (!context.caller)
      return json({ ok: false, error: "Authentication required" }, 403);
    const body = notificationTestReceipt.safeParse(await readJson(request));
    if (!body.success)
      return json(
        { ok: false, error: "Invalid test receipt", code: "invalid_body" },
        400
      );
    try {
      const receipt = await notifications.recordReceipt(
        body.data.proof,
        body.data.kind
      );
      return receipt
        ? json(receipt)
        : json(
            {
              ok: false,
              error: "Test link unavailable or expired",
              code: "notification_receipt_unavailable",
            },
            409
          );
    } catch {
      return json({ ok: false, error: "Could not save test receipt" }, 503);
    }
  }
  if (path === "/v1/notifications/test/confirm" && request.method === "POST") {
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    const body = await readJson(request);
    const targetId =
      typeof body.targetId === "string" ? body.targetId.trim() : "";
    const eventId = typeof body.eventId === "string" ? body.eventId.trim() : "";
    if (!targetId || !eventId)
      return json(
        {
          ok: false,
          error: "targetId and eventId are required",
          code: "invalid_body",
        },
        400
      );
    try {
      const result = await notifications.confirmTest(targetId, eventId);
      return result
        ? json(result)
        : json(
            {
              ok: false,
              error: "This test cannot be confirmed for the current target",
              code: "notification_test_not_confirmable",
            },
            409
          );
    } catch {
      return json(
        { ok: false, error: "Could not save receipt confirmation" },
        503
      );
    }
  }
  if (path === "/v1/notifications/preview" && request.method === "POST") {
    const input = notificationPreview.safeParse(await readJson(request));
    if (!input.success)
      return json(
        { error: "Invalid notification preview", code: "invalid_body" },
        400
      );
    return json(
      await notifications.preview(input.data.category, input.data.priority),
      200,
      { "Cache-Control": "no-store" }
    );
  }
  if (path === "/v1/notifications/test" && request.method === "POST") {
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    const body = await readJson(request);
    const targetId =
      typeof body.targetId === "string" ? body.targetId.trim() : "";
    if (!targetId) {
      return json(
        { ok: false, error: "targetId is required", code: "invalid_body" },
        400
      );
    }
    if (
      body.trackReceipt !== undefined &&
      typeof body.trackReceipt !== "boolean"
    )
      return json(
        {
          ok: false,
          error: "Expected a boolean trackReceipt",
          code: "invalid_body",
        },
        400
      );
    let origin: string | undefined;
    if (body.trackReceipt) {
      if (!context.caller)
        return json({ ok: false, error: "Authentication required" }, 403);
      origin = testLinkOrigin(request.headers.get("origin"), context.url.host);
      if (!origin)
        return json(
          {
            ok: false,
            error: "Tracking requires a matching HTTPS or loopback Origin",
            code: "invalid_origin",
          },
          400
        );
    }
    const { targetId: _target, trackReceipt: _track, ...fields } = body;
    const guard = Object.keys(fields).length
      ? testGuard.safeParse(fields)
      : undefined;
    if (guard && !guard.success)
      return json({ error: "Invalid test request", code: "invalid_body" }, 400);
    let result;
    try {
      result = await notifications.test(targetId, origin, guard?.data);
    } catch (error) {
      if (error instanceof NotificationSettingsConflict)
        return json(
          {
            error: "Review the current target before testing.",
            code: "notification_settings_changed",
          },
          409
        );
      if (error instanceof NotificationTestRepeated)
        return json(
          {
            error: "This test was already submitted. Check the history.",
            code: "notification_test_repeated",
          },
          409
        );
      throw error;
    }
    if (!result.found) {
      return json({ ok: false, error: "unknown notification target" }, 404);
    }
    return json({
      ok: result.attempt.status === "sent",
      targetId: result.targetId,
      eventId: result.eventId,
      recorded: result.recorded,
      status: result.attempt.status,
      ...(result.attempt.status !== "sent"
        ? { reason: result.attempt.reason }
        : {}),
    });
  }
  if (path === "/v1/notifications/send" && request.method === "POST") {
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    try {
      const body = await readJson(request);
      const result = await notifications.notifyInput(body);
      return json(
        {
          ok: true,
          id: result.id,
          targets: result.targets,
          skipped: result.skipped,
        },
        202
      );
    } catch (error) {
      if (error instanceof NotificationInputError) {
        return json(
          { ok: false, error: error.message, code: "invalid_notification" },
          400
        );
      }
      throw error;
    }
  }
  return json(
    { ok: false, error: "Use GET, PUT, or POST on a notifications route" },
    405
  );
}

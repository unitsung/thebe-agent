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
  restoreNotificationChannelConfigSecrets,
} from "../../../../agent/communication/notifications/channel-config.ts";
import { redactToolOutput } from "../../../../agent/security/redaction.ts";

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
        const current = await context.notificationConfig.get();
        const saved = await context.notificationConfig.set(
          restoreNotificationChannelConfigSecrets(value, current)
        );
        return json({
          config: redactNotificationChannelConfig(saved),
          fields: NOTIFICATION_CHANNEL_CONFIG_GROUPS,
        });
      } catch (error) {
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
    const result = await notifications.test(targetId);
    if (!result.found) {
      return json({ ok: false, error: "unknown notification target" }, 404);
    }
    return json({
      ok: result.attempt.status === "sent",
      targetId: result.targetId,
      status: result.attempt.status,
      ...(result.attempt.status !== "sent"
        ? { reason: redactToolOutput(result.attempt.reason) }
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

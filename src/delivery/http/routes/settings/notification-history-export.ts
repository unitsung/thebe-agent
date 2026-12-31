import { z } from "zod";
import { notificationChannels } from "../../../../agent/communication/notifications/channels.ts";
import type { NotificationService } from "../../../../agent/communication/notifications/service.ts";
import { json } from "../../http-helpers.ts";

const channel = z.enum(notificationChannels([]).map((item) => item.id));
const reason = z.enum([
  "address_rejected",
  "adapter_missing",
  "temporarily_unavailable",
  "provider_rejected",
  "provider_result_unknown",
  "routing_skipped",
  "retry_pending",
]);

export const notificationHistoryExport = z.object({
  version: z.literal(1),
  exportedAt: z.iso.datetime(),
  items: z.array(
    z.object({
      kind: z.enum(["test", "notification"]),
      channel: channel.optional().catch(undefined),
      at: z.iso.datetime(),
      status: z.enum(["queued", "accepted", "failed", "unknown", "skipped"]),
      reason: reason.optional().catch(undefined),
      nextAttemptAt: z.iso.datetime().optional(),
      confirmedAt: z.iso.datetime().optional(),
      receiptExpiresAt: z.iso.datetime().optional(),
      receivedAt: z.iso.datetime().optional(),
      clickedAt: z.iso.datetime().optional(),
    })
  ),
});

export async function exportNotificationHistory(
  notifications: NotificationService,
  query: URLSearchParams
) {
  const targets = query.getAll("targetId");
  const target = targets[0]?.trim();
  if (targets.length > 1 || target === "")
    return json({ ok: false, error: "Expected one non-empty targetId" }, 400);
  const rows = await notifications
    .history(Number.MAX_SAFE_INTEGER)
    .catch(() => null);
  const report = notificationHistoryExport.safeParse({
    version: 1,
    exportedAt: new Date().toISOString(),
    items: rows
      ?.filter(
        (row) =>
          row.transport === "channel" && (!target || row.targetId === target)
      )
      .map((row) => ({ ...row, kind: row.test ? "test" : "notification" })),
  });
  if (!report.success)
    return json({ ok: false, error: "Notification history unavailable" }, 503);
  return json(report.data, 200, {
    "cache-control": "no-store",
    "content-disposition": 'attachment; filename="notification-history.json"',
  });
}

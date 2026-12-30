import { z } from "zod";
import type { ThebeHttpContext } from "../../context.ts";
import { json } from "../../http-helpers.ts";
import { decodeSegment } from "../../protocol/parsing.ts";

const step = z.object({
  at: z.iso.datetime(),
  status: z.enum(["queued", "accepted", "failed", "unknown", "skipped"]),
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
      "quiet_overflow",
      "quiet_hours",
      "quiet_expiring",
    ])
    .optional()
    .catch(undefined),
  nextAttemptAt: z.iso.datetime().optional().catch(undefined),
});

export const pushHistoryExport = z.object({
  version: z.literal(1),
  exportedAt: z.iso.datetime(),
  items: z.array(
    step.extend({
      kind: z.enum(["test", "alert"]),
      attempts: z.array(step).optional(),
    })
  ),
});

export async function exportPushHistory({
  parts,
  deviceRegistry,
  pushOutbox,
}: ThebeHttpContext) {
  const id = decodeSegment(parts[3], "device id");
  if (!id.ok) return id.response;
  const unavailable = () =>
    json({ ok: false, error: "Push history unavailable" }, 503);
  const devices = await deviceRegistry?.listManaged().catch(() => undefined);
  if (!devices || !pushOutbox?.history) return unavailable();
  const device = devices.find((entry) => entry.registrationId === id.value);
  if (!device?.relayDeviceId)
    return json({ ok: false, error: "Paired device not found" }, 404);

  const { storage, quiet } = pushOutbox.status();
  if (storage?.state === "read_error" || quiet?.storageError)
    return unavailable();
  const items = pushOutbox
    .history(Number.MAX_SAFE_INTEGER, [device])
    .filter(
      (row) => row.transport === "app" && row.targetId === device.relayDeviceId
    )
    .map((row) => ({
      ...row,
      kind: row.eventId.startsWith("device-test-") ? "test" : "alert",
    }));
  const result = pushHistoryExport.safeParse({
    version: 1,
    exportedAt: new Date().toISOString(),
    items,
  });
  if (!result.success) return unavailable();
  return json(result.data, 200, {
    "cache-control": "no-store",
    "content-disposition": 'attachment; filename="push-history.json"',
  });
}

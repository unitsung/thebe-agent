import type { NotificationDeliveryRecord } from "../../../../src/agent/communication/notifications/types.ts";
import type { AdminApi, Json } from "../../shared/types.ts";

export type ChannelDelivery = Extract<
  NotificationDeliveryRecord,
  { transport: "channel" }
>;

export const pageSize = 10;

export async function readHistory(
  api: AdminApi,
  targetId: string,
  offset: number,
  limit = pageSize
): Promise<{ items: ChannelDelivery[]; next?: number }> {
  const query = new URLSearchParams({
    transport: "channel",
    offset: String(offset),
    limit: String(limit),
  });
  if (targetId) query.set("targetId", targetId);
  const { items, nextOffset } = await api("/v1/notifications/history?" + query);
  if (
    !Array.isArray(items) ||
    !items.every(
      (row) =>
        row?.transport === "channel" &&
        typeof row.eventId === "string" &&
        typeof row.targetId === "string" &&
        (!targetId || row.targetId === targetId)
    )
  )
    throw new Error("Invalid channel history");
  return {
    items,
    next: nextOffset === offset + limit ? nextOffset : undefined,
  };
}

export function canConfirm(row: ChannelDelivery) {
  return (
    row.test === true &&
    !row.confirmedAt &&
    (row.status === "accepted" || row.status === "unknown")
  );
}

type Report = "push" | "notification";

export function exportContents(report: Json, source: Report) {
  if (
    report.version !== 1 ||
    typeof report.exportedAt !== "string" ||
    !Number.isFinite(Date.parse(report.exportedAt)) ||
    !Array.isArray(report.items)
  )
    throw new Error("Invalid delivery history export");
  return JSON.stringify(
    report,
    [
      "version",
      "exportedAt",
      "items",
      "kind",
      "at",
      "status",
      "reason",
      "nextAttemptAt",
      ...(source === "push"
        ? ["attempts"]
        : [
            "channel",
            "confirmedAt",
            "receiptExpiresAt",
            "receivedAt",
            "clickedAt",
          ]),
    ],
    2
  );
}

export function downloadHistory(report: Json, source: Report) {
  const contents = exportContents(report, source);
  const link = document.createElement("a");
  const url = URL.createObjectURL(
    new Blob([contents], { type: "application/json" })
  );
  try {
    link.href = url;
    link.download = source + "-history.json";
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

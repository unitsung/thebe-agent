import { expect, it } from "vitest";
import {
  canConfirm,
  exportContents,
  readHistory,
  type ChannelDelivery,
} from "../admin/pages/access/notification-history.ts";

const at = "2026-12-30T10:00:00.000Z";
const row: ChannelDelivery = {
  at,
  transport: "channel",
  channel: "ntfy",
  id: "private-row",
  eventId: "notification-test-private",
  targetId: "private-ops & home",
  status: "accepted",
};

it("only offers a manual receipt for an unconfirmed accepted or unknown test", () => {
  const test = { ...row, test: true as const };
  expect(canConfirm(row)).toBe(false);
  expect(canConfirm(test)).toBe(true);
  expect(canConfirm({ ...test, status: "unknown" })).toBe(true);
  expect(canConfirm({ ...test, confirmedAt: at })).toBe(false);
  for (const status of ["queued", "failed", "skipped"] as const)
    expect(canConfirm({ ...test, status })).toBe(false);
});

it("requests channel pages with the exact target and rejects mismatched history", async () => {
  const result = await readHistory(
    async (path) => {
      const url = new URL(path, "http://localhost");
      expect(url.pathname).toBe("/v1/notifications/history");
      expect(Object.fromEntries(url.searchParams)).toEqual({
        transport: "channel",
        offset: "10",
        limit: "10",
        targetId: row.targetId,
      });
      return { items: [row], nextOffset: 20 };
    },
    row.targetId,
    10
  );
  expect(result).toEqual({ items: [row], next: 20 });
  await expect(
    readHistory(async () => ({ items: [row] }), "other", 0)
  ).rejects.toThrow();
  await expect(
    readHistory(async () => ({ items: [{ ...row, transport: "app" }] }), "", 0)
  ).rejects.toThrow();
});

it("keeps only channel receipts or push attempts in the respective download", () => {
  const report = {
    version: 1,
    exportedAt: at,
    items: [
      {
        ...row,
        kind: "test",
        confirmedAt: at,
        receiptExpiresAt: at,
        clickedAt: at,
        receivedAt: at,
        proof: "private-proof",
        message: "private-body",
        attempts: [{ at, status: "accepted", token: "private-token" }],
      },
    ],
  };
  const shared = { kind: "test", at, status: "accepted" };
  expect(JSON.parse(exportContents(report, "notification")).items).toEqual([
    {
      ...shared,
      channel: "ntfy",
      confirmedAt: at,
      receiptExpiresAt: at,
      clickedAt: at,
      receivedAt: at,
    },
  ]);
  expect(JSON.parse(exportContents(report, "push")).items).toEqual([
    { ...shared, attempts: [{ at, status: "accepted" }] },
  ]);
  expect(() =>
    exportContents({ error: "private-error" }, "notification")
  ).toThrow();
});

import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it, vi } from "vitest";
import { createReportDelivery } from "../../../src/agent/observability/report-delivery.ts";
import { buildOperationsReport } from "../../../src/agent/observability/reports.ts";
import { createAuditLog } from "../../../src/agent/security/audit-log.ts";
import { createNotificationService } from "../../../src/agent/communication/notifications/service.ts";
import type { NotificationSendInput } from "../../../src/agent/communication/notifications/types.ts";

it("delivers only completed periods to subscribers and honors unsubscribe while a report waits in quiet hours", async () => {
  const dir = await mkdtemp(join(tmpdir(), "thebe-report-"));
  let clock = new Date("2026-12-27T23:59:59Z");
  const now = () => clock;
  const audit = createAuditLog(join(dir, "audit.jsonl"), now);
  await audit.append({
    method: "schedule.inspect",
    result: "error",
    parameterHash: "private",
    summary: JSON.stringify({
      status: "anomaly",
      checked: 4,
      anomalies: 2,
      resource: "private",
    }),
    responseBytes: 10,
    budgetConsumed: 0,
    redactionFired: false,
  });
  const delivered: NotificationSendInput[] = [];
  const open = () =>
    createNotificationService({
      dir,
      now,
      adapters: [
        {
          id: "webhook",
          accepts: () => true,
          send: async (input) => {
            delivered.push(input);
            return { status: "sent" };
          },
        },
      ],
    });
  const daily = {
    id: "ops",
    channel: { source: "webhook", thread: "ops" },
    categories: "all",
    reports: ["daily"],
  };
  const weekly = {
    ...daily,
    id: "team",
    channel: { source: "webhook", thread: "team" },
    reports: ["weekly"],
  };
  const other = {
    ...daily,
    id: "none",
    channel: { source: "webhook", thread: "none" },
    reports: [],
  };
  const quiet = {
    ...daily,
    id: "quiet",
    channel: { source: "webhook", thread: "quiet" },
    quietHours: { start: "23:00", end: "08:00", timeZone: "UTC" },
  };
  let service = open();
  const read = vi.fn((period: "daily" | "weekly", offset: number) =>
    buildOperationsReport(audit, now(), period, offset)
  );
  const boot = () =>
    createReportDelivery({ now, read, notifications: service });
  let delivery = boot();
  try {
    for (const reports of [["monthly"], ["daily", "daily"], "daily"])
      await expect(
        service.updateSettings({ targets: [{ ...daily, reports }] })
      ).rejects.toThrow();
    await service.updateSettings({ targets: [daily, weekly, other, quiet] });
    service.start();
    delivery.start();
    await delivery.stop();
    expect(read).not.toHaveBeenCalled();
    clock = new Date("2026-12-28T00:00:00Z");
    delivery.start();
    await delivery.stop();
    await service.flush();
    expect(delivered.map((row) => row.target.id).sort()).toEqual([
      "ops",
      "team",
    ]);
    expect(delivered.map((row) => row.notification.id).sort()).toEqual([
      "operations-daily-2026-12-27",
      "operations-weekly-2026-12-21",
    ]);
    expect(delivered[0]?.notification.body).toContain("Anomalies 2");
    expect(JSON.stringify(delivered)).not.toContain("private");
    await service.stop();
    service = open();
    service.start();
    delivery = boot();
    delivery.start();
    await delivery.stop();
    await service.flush();
    expect(delivered).toHaveLength(2);
    await service.updateSettings({
      targets: [daily, weekly, other, { ...quiet, reports: [] }],
    });
    clock = new Date("2026-12-28T09:00:00Z");
    await service.flush();
    expect(delivered).toHaveLength(2);
    clock = new Date("2026-12-29T01:00:00Z");
    delivery.start();
    await delivery.stop();
    await service.flush();
    expect(delivered).toHaveLength(3);
    expect(delivered.at(-1)?.notification.id).toBe(
      "operations-daily-2026-12-28"
    );
  } finally {
    await delivery.stop();
    await service.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

it("runs at midnight UTC and pauses during maintenance", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-27T23:59:59.500Z"));
  const now = () => new Date();
  const notifications = createNotificationService({ now });
  await notifications.updateSettings({
    targets: [
      {
        id: "ops",
        channel: { source: "webhook", thread: "ops" },
        categories: "all",
        reports: ["daily"],
      },
    ],
  });
  const read = vi.fn((period: "daily" | "weekly", offset: number) =>
    buildOperationsReport(undefined, now(), period, offset)
  );
  const delivery = createReportDelivery({ now, notifications, read });
  try {
    delivery.start();
    await vi.advanceTimersByTimeAsync(499);
    expect(read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledExactlyOnceWith("daily", 1);
    await delivery.stop();
    await vi.advanceTimersByTimeAsync(86400000);
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    await delivery.stop();
    vi.useRealTimers();
  }
});

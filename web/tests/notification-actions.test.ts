import { expect, it, vi } from "vitest";
import {
  allowsReport,
  prepareTest,
  previewRoutes,
  submitTest,
  validMinutes,
  validQuiet,
  wechatLoginPath,
} from "../admin/pages/access/notification-actions.ts";
import type {
  NotificationSettings,
  NotificationTarget,
} from "../../src/agent/communication/notifications/types.ts";

const target: NotificationTarget = {
  id: "ops",
  enabled: false,
  categories: "all",
  channel: {
    source: "wechat",
    thread: "ops",
    address: { accountId: "private" },
  },
};
const settings: NotificationSettings = {
  version: 1,
  updatedAt: "initial",
  targets: [target],
  criticalBypassesQuietHours: true,
  rateLimitPerHour: 1,
};
const preview = {
  category: "pipeline",
  priority: "normal",
  updatedAt: "initial",
  adapterRevision: "service",
  targets: [{ targetId: "ops", available: true, decision: "disabled" }],
};

it("checks only routing until confirmation and ties the live test to reviewed recipients", async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce(preview)
    .mockResolvedValueOnce({
      targetId: "ops",
      status: "sent",
      ok: true,
      eventId: "e",
      recorded: true,
    });
  const request = await prepareTest(api, settings, target, true);
  expect(request).toEqual({
    requestId: expect.stringMatching(/^[a-f0-9]{32}$/),
    targetId: "ops",
    trackReceipt: true,
    expectedUpdatedAt: "initial",
    adapterRevision: "service",
  });
  expect(api.mock.calls).toEqual([
    [
      "/v1/notifications/preview",
      "POST",
      { category: "pipeline", priority: "normal" },
    ],
  ]);
  await expect(submitTest(api, request)).resolves.toMatchObject({
    eventId: "e",
  });
  expect(api.mock.calls.at(-1)).toEqual([
    "/v1/notifications/test",
    "POST",
    request,
  ]);
  expect(JSON.stringify(api.mock.calls)).not.toContain("private");
});

it("blocks stale or incompatible previews and never replays an unknown response", async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce({ ...preview, updatedAt: "stale" })
    .mockResolvedValueOnce({ ...preview, targets: [] })
    .mockResolvedValueOnce(preview)
    .mockRejectedValueOnce(new Error("offline"));
  await expect(
    previewRoutes(api, settings, "pipeline", "normal")
  ).rejects.toThrow();
  await expect(prepareTest(api, settings, target, false)).rejects.toThrow();
  const request = await prepareTest(api, settings, target, false);
  expect(request).not.toHaveProperty("trackReceipt");
  await expect(submitTest(api, request)).rejects.toThrow("offline");
  expect(
    api.mock.calls.filter(([path]) => path.endsWith("/test"))
  ).toHaveLength(1);
});

it("checks overnight windows, invalid zones, report eligibility and digest bounds", () => {
  const quiet = { start: "23:00", end: "06:30", timeZone: "Asia/Shanghai" };
  expect(validQuiet(quiet)).toBe(true);
  expect(validQuiet({ ...quiet, end: "23:00" })).toBe(false);
  expect(validQuiet({ ...quiet, timeZone: "not/a/zone" })).toBe(false);
  expect(validQuiet({ ...quiet, start: "24:00" })).toBe(false);
  expect(allowsReport("all", "critical")).toBe(false);
  expect(allowsReport(["pipeline"], "normal")).toBe(false);
  expect(allowsReport(["completed"], "normal")).toBe(true);
  expect([0, 1, 1.5, 1440, 1441].map(validMinutes)).toEqual([
    false,
    true,
    false,
    true,
    false,
  ]);
});

it("does not let invalid or opaque WeChat login ids escape the login route", () => {
  for (const id of [".", "..", "", null])
    expect(() => wechatLoginPath(id)).toThrow();
  expect(wechatLoginPath("a/b?#")).toBe("/v1/im/logins/a%2Fb%3F%23");
});

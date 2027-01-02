import { afterEach, expect, test, vi } from "vitest";
import {
  localDay,
  startOfDay,
} from "../../../src/agent/observability/local-day.ts";
import { createTokenUsage } from "../../../src/agent/observability/usage/tokens.ts";

afterEach(() => vi.unstubAllEnvs());

// 18:30 UTC on Jan 1 is already Jan 2 in Shanghai.
const at = new Date("2027-01-01T18:30:00.000Z");

test("names the calendar day of the machine's time zone", () => {
  vi.stubEnv("TZ", "Asia/Shanghai");
  expect(localDay(at)).toBe("2027-01-02");
  expect(new Date(startOfDay(at)).toISOString()).toBe(
    "2027-01-01T16:00:00.000Z"
  );
  expect(localDay(startOfDay(at, -2))).toBe("2026-12-31");
  vi.stubEnv("TZ", "UTC");
  expect(localDay(at)).toBe("2027-01-01");
});

test("records usage on the local day", async () => {
  vi.stubEnv("TZ", "Asia/Shanghai");
  const usage = createTokenUsage(undefined, () => at);
  await usage.recordEntries("session", [
    {
      providerId: "p",
      modelId: "m",
      tokens: { input: 5, output: 1, cacheRead: 0, cacheWrite: 0 },
      cost: 0,
    },
  ]);
  const report = usage.report(2);
  expect(report.history.map((row) => [row.day, row.total])).toEqual([
    ["2027-01-01", 0],
    ["2027-01-02", 6],
  ]);
});

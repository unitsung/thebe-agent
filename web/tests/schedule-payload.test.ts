import { describe, expect, it } from "vitest";
import {
  buildAdminScheduleInput,
  localScheduleDate,
} from "../admin/pages/schedule-payload.ts";

describe("admin schedule payload", () => {
  it("retains model, criteria, iteration limit, and cron settings when editing", () => {
    const values = new FormData();
    values.set("title", "Nightly check");
    values.set("goal", "Review current state");
    values.set("startAt", "2026-12-10T02:00");
    values.set("acceptMode", "observe");
    values.set("cron", "0 2 * * *");
    values.set("timeZone", "Asia/Shanghai");
    const result = buildAdminScheduleInput(values, {
      id: "schedule-1",
      title: "Old title",
      goal: "Old goal",
      startAt: "2026-12-09T18:00:00.000Z",
      enabled: true,
      cron: "0 2 * * *",
      timeZone: "Asia/Shanghai",
      model: { providerId: "provider-a", modelId: "model-a" },
      criteria: ["Check the result"],
      maxIterations: 4,
    });
    expect(result).toMatchObject({
      title: "Nightly check",
      acceptMode: "observe",
      cron: "0 2 * * *",
      timeZone: "Asia/Shanghai",
      model: { providerId: "provider-a", modelId: "model-a" },
      criteria: ["Check the result"],
      maxIterations: 4,
    });
    expect(result).not.toHaveProperty("intervalMinutes");
  });

  it("preserves the exact first run and leaves an unset iteration limit to Core", () => {
    const startAt = "2026-12-10T02:00:37.125Z";
    const values = new FormData();
    values.set("title", "Renamed check");
    values.set("goal", "Review current state");
    values.set("startAt", localScheduleDate(startAt));
    values.set("maxIterations", "");

    const result = buildAdminScheduleInput(values, { startAt });
    expect(result.startAt).toBe(startAt);
    expect(result).not.toHaveProperty("maxIterations");
    expect(
      buildAdminScheduleInput(values, { startAt, maxIterations: 4 })
    ).not.toHaveProperty("maxIterations");

    const nextStart = "2026-12-10T04:00:00.000Z";
    values.set("startAt", localScheduleDate(nextStart));
    expect(buildAdminScheduleInput(values, { startAt }).startAt).toBe(
      nextStart
    );
  });
});

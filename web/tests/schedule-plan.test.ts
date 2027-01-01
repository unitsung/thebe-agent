import { expect, it, vi } from "vitest";
import {
  planTimes,
  scheduleBudget,
  scheduleHistory,
  submissionId,
} from "../admin/pages/operations/schedule-plan.ts";
import { buildAdminScheduleInput } from "../admin/pages/operations/schedule-payload.ts";
import { performAction } from "../admin/pages/tasks/actions.ts";

const input = {
  title: "Check",
  goal: "Review",
  startAt: "2026-02-01T00:00:00.000Z",
};
const schedule = {
  ...input,
  id: "schedule",
  enabled: true,
  createdAt: input.startAt,
  updatedAt: input.startAt,
  nextRunAt: input.startAt,
};
it("uses scheduler timing, drops missed slots and preserves paused state", () => {
  expect(
    planTimes(
      { ...input, cron: "0 9 * * *", timeZone: "Asia/Shanghai" },
      undefined,
      Date.parse(input.startAt)
    )
  ).toEqual([
    "2026-02-01T01:00:00.000Z",
    "2026-02-02T01:00:00.000Z",
    "2026-02-03T01:00:00.000Z",
  ]);
  const time = Date.parse("2026-02-01T01:15:00Z");
  expect(planTimes({ ...input, intervalMinutes: 30 }, schedule, time)[0]).toBe(
    "2026-02-01T01:30:00.000Z"
  );
  expect(planTimes(input, { ...schedule, enabled: false }, time)).toEqual([]);
});
it("ignores hidden recurrence fields and uses a fresh key per submission", () => {
  const fields = new FormData();
  fields.set("startAt", "2026-02-01T08:00");
  fields.set("repeat", "once");
  fields.set("cron", "0 9 * * *");
  fields.set("intervalMinutes", "5");
  const next = buildAdminScheduleInput(fields);
  expect(next).not.toHaveProperty("cron");
  expect(next).not.toHaveProperty("intervalMinutes");
  const key = submissionId();
  expect(key).toMatch(/^[a-f0-9]{32}$/);
  expect(submissionId()).not.toBe(key);
});
it("checks exhausted budgets with a read only and rejects inconsistent figures", async () => {
  const budget = {
    remainingTokens: 0,
    dailyTokens: 100,
    paused: true,
    resetsAt: input.startAt,
  };
  const api = vi.fn(async () => ({ budget }));
  expect((await scheduleBudget(api)).paused).toBe(true);
  expect(api.mock.calls).toEqual([["/v1/usage/summary"]]);
  await expect(
    scheduleBudget(async () => ({ budget: { ...budget, paused: false } }))
  ).rejects.toThrow();
});
it("matches ticket executions and rechecks before stopping a run without disabling the schedule", async () => {
  const ticket = {
    ticket: { id: "a", title: "Check", links: { legacyGoalId: "one" } },
    stage: "running",
    execution: { controls: { stop: true } },
  };
  const api = vi.fn(async (path: string) =>
    path.includes("?view") ? { tickets: [ticket] } : ticket
  );
  const [current, old] = await scheduleHistory(api, {
    ...schedule,
    lastSessionId: "one",
    recentSessionIds: ["one", "two"],
  });
  expect(old?.task).toBeUndefined();
  await performAction(api, current!.task!, "stop");
  expect(api.mock.calls).toEqual([
    ["/v1/tickets?view=execution"],
    ["/v1/tickets/a/execution"],
    ["/v1/tickets/a/stop", "POST", {}],
  ]);
  ticket.execution.controls.stop = false;
  await expect(performAction(api, current!.task!, "stop")).rejects.toThrow();
  expect(api).toHaveBeenLastCalledWith("/v1/tickets/a/execution");
});

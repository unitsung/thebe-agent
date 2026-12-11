import type {
  GoalScheduleInput,
  GoalSchedule,
} from "../../../src/agent/schedules/types.ts";

export function buildAdminScheduleInput(
  values: FormData,
  existing?: Partial<GoalSchedule>
): GoalScheduleInput {
  const input: GoalScheduleInput = {
    title: String(values.get("title") ?? "").trim(),
    goal: String(values.get("goal") ?? "").trim(),
    startAt: new Date(String(values.get("startAt"))).toISOString(),
    acceptMode:
      String(values.get("acceptMode")) === "observe" ? "observe" : "auto",
    allowAsk: values.get("allowAsk") === "on",
    reviewBeforeDone: values.get("reviewBeforeDone") === "on",
    ...(values.has("criteria")
      ? String(values.get("criteria") ?? "").trim()
        ? {
            criteria: String(values.get("criteria"))
              .split("\n")
              .map((value) => value.trim())
              .filter(Boolean),
          }
        : {}
      : existing?.criteria
        ? { criteria: existing.criteria }
        : {}),
    ...(existing?.model ? { model: existing.model } : {}),
    ...(String(values.get("maxIterations") ?? "").trim()
      ? { maxIterations: Number(values.get("maxIterations")) }
      : existing?.maxIterations
        ? { maxIterations: existing.maxIterations }
        : {}),
  };
  const cron = String(values.get("cron") ?? "").trim();
  const interval = String(values.get("intervalMinutes") ?? "").trim();
  if (cron) {
    input.cron = cron;
    const timeZone = String(values.get("timeZone") ?? "").trim();
    if (timeZone) input.timeZone = timeZone;
  } else if (interval) {
    input.intervalMinutes = Number(interval);
  }
  return input;
}

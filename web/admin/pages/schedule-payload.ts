import type {
  GoalScheduleInput,
  GoalSchedule,
} from "../../../src/agent/schedules/types.ts";

export function buildAdminScheduleInput(
  values: FormData,
  existing?: Partial<GoalSchedule>
): GoalScheduleInput {
  const localStart = String(values.get("startAt") ?? "");
  const savedStart = existing?.startAt;
  const criteria = values.has("criteria")
    ? String(values.get("criteria") ?? "")
        .split("\n")
        .map((value) => value.trim())
        .filter(Boolean)
    : existing?.criteria;
  const iterationField = String(values.get("maxIterations") ?? "").trim();
  const maxIterations = values.has("maxIterations")
    ? iterationField
      ? Number(iterationField)
      : undefined
    : existing?.maxIterations;
  const input: GoalScheduleInput = {
    title: String(values.get("title") ?? "").trim(),
    goal: String(values.get("goal") ?? "").trim(),
    // The form displays minutes. Preserving the saved instant also avoids changing
    // which occurrence of an ambiguous local time the operator selected.
    startAt:
      savedStart && localStart === localScheduleDate(savedStart)
        ? savedStart
        : new Date(localStart).toISOString(),
    acceptMode:
      String(values.get("acceptMode")) === "observe" ? "observe" : "auto",
    allowAsk: values.get("allowAsk") === "on",
    reviewBeforeDone: values.get("reviewBeforeDone") === "on",
    ...(criteria?.length ? { criteria } : {}),
    ...(existing?.model ? { model: existing.model } : {}),
    ...(maxIterations === undefined ? {} : { maxIterations }),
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

export function localScheduleDate(value?: string) {
  const date = value ? new Date(value) : new Date(Date.now() + 300_000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

import type {
  GoalScheduleInput,
  GoalSchedule,
} from "../../../../src/agent/orchestration/schedules/types.ts";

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
  if (
    maxIterations !== undefined &&
    (!Number.isSafeInteger(maxIterations) || maxIterations < 1)
  )
    throw new Error("Maximum iterations must be a positive integer.");
  const start = new Date(localStart);
  if (Number.isNaN(start.getTime()))
    throw new Error("Enter a valid first run time.");
  const input: GoalScheduleInput = {
    title: String(values.get("title") ?? "").trim(),
    goal: String(values.get("goal") ?? "").trim(),
    // The form displays minutes. Preserving the saved instant also avoids changing
    // which occurrence of an ambiguous local time the operator selected.
    startAt:
      savedStart && localStart === localScheduleDate(savedStart)
        ? savedStart
        : start.toISOString(),
    acceptMode:
      String(values.get("acceptMode")) === "observe" ? "observe" : "auto",
    allowAsk: values.get("allowAsk") === "on",
    reviewBeforeDone: values.get("reviewBeforeDone") === "on",
    ...(criteria?.length ? { criteria } : {}),
    ...(existing?.model ? { model: existing.model } : {}),
    ...(maxIterations === undefined ? {} : { maxIterations }),
  };
  const repeat = values.get("repeat");
  const cron =
    !repeat || repeat === "cron"
      ? String(values.get("cron") ?? "")
          .trim()
          .replace(/\s+/g, " ")
      : "";
  const interval =
    !repeat || repeat === "interval"
      ? String(values.get("intervalMinutes") ?? "").trim()
      : "";
  if (cron && interval) throw new Error("Choose either cron or an interval.");
  if (values.get("repeat") === "cron" && !cron)
    throw new Error("Enter a cron expression.");
  if (values.get("repeat") === "interval" && !interval)
    throw new Error("Enter a repeat interval.");
  if (cron) {
    input.cron = cron;
    const timeZone = String(values.get("timeZone") ?? "").trim();
    if (timeZone) input.timeZone = timeZone;
  } else if (interval) {
    const minutes = Number(interval);
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 525600)
      throw new Error("Interval must be an integer from 5 to 525600.");
    input.intervalMinutes = minutes;
  }
  return input;
}

export function localScheduleDate(value?: string) {
  const date = value ? new Date(value) : new Date(Date.now() + 300_000);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

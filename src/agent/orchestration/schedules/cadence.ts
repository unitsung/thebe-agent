import { nextCronRun, parseCron } from "./cron.ts";
import type { ScheduleInput } from "./types.ts";

export function recurrenceChanged(a: ScheduleInput, b: ScheduleInput) {
  return (
    a.startAt !== b.startAt ||
    a.intervalMinutes !== b.intervalMinutes ||
    a.cron !== b.cron ||
    (!!a.cron && a.timeZone !== b.timeZone)
  );
}
function cronOccurrence(input: ScheduleInput, from: number) {
  const time = nextCronRun(
    parseCron(input.cron!),
    input.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    from
  );
  return time === undefined ? undefined : new Date(time).toISOString();
}
export function firstOccurrence(input: ScheduleInput) {
  return input.cron
    ? cronOccurrence(input, Date.parse(input.startAt))
    : input.startAt;
}
// Skip missed occurrences instead of dispatching a backlog after downtime.
export function followingOccurrence(
  input: ScheduleInput,
  dueAt: string,
  now: number
) {
  const due = Date.parse(dueAt);
  if (input.cron) return cronOccurrence(input, Math.max(now, due) + 1);
  if (!input.intervalMinutes) return;
  const interval = input.intervalMinutes * 60_000;
  return new Date(
    due + (Math.floor(Math.max(0, now - due) / interval) + 1) * interval
  ).toISOString();
}

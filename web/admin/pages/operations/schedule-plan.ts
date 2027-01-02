import type { GoalScheduleInput } from "../../../../src/agent/orchestration/schedules/types.ts";
import {
  firstOccurrence,
  followingOccurrence,
  recurrenceChanged,
} from "../../../../src/agent/orchestration/schedules/cadence.ts";
import { containsCredential } from "../../../../src/agent/security/redaction.ts";
import type { AdminApi, Schedule } from "../../shared/types.ts";
import { budgetPeriods } from "../../shared/budget.ts";
import { feeds, field, project, readPage } from "../tasks/catalog.ts";

export function planTimes(
  input: GoalScheduleInput,
  existing?: Schedule,
  now = Date.now()
) {
  const first = firstOccurrence(input);
  if (!first) throw new Error("Invalid cron expression.");
  if (existing && !existing.enabled) return [];
  let next: string | undefined = first;
  if (existing) {
    if (!recurrenceChanged(input, existing)) next = existing.nextRunAt;
    else if (Date.parse(first) <= now)
      next = followingOccurrence(input, first, now);
  }
  const times: string[] = [];
  while (next && times.length < 3) {
    times.push(next);
    next = followingOccurrence(input, next, now);
  }
  return times;
}
export function privateText(text: string) {
  return containsCredential(text);
}
export function submissionId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, "0")
  ).join("");
}
export async function scheduleBudget(api: AdminApi) {
  const { budget } = await readPage(api, "/v1/usage/summary");
  const {
    remainingTokens,
    dailyTokens,
    paused,
    resetsAt,
    periods,
    pausedPeriod,
  } = field(budget);
  if (
    typeof remainingTokens !== "number" ||
    !Number.isSafeInteger(remainingTokens) ||
    remainingTokens < 0 ||
    typeof dailyTokens !== "number" ||
    !Number.isSafeInteger(dailyTokens) ||
    dailyTokens < remainingTokens ||
    paused !== (remainingTokens === 0) ||
    typeof resetsAt !== "string" ||
    !Number.isFinite(Date.parse(resetsAt))
  )
    throw new Error("Budget unavailable");
  return {
    remainingTokens,
    dailyTokens,
    paused,
    resetsAt,
    periods: budgetPeriods(periods),
    pausedPeriod,
  };
}
export async function scheduleHistory(api: AdminApi, row: Schedule) {
  const ids = [
    ...new Set(
      [row.lastSessionId, ...(row.recentSessionIds ?? [])].filter(
        (id): id is string => !!id
      )
    ),
  ];
  if (!ids.length) return [];
  const { tickets } = await readPage(api, feeds.ticket[0]);
  if (!Array.isArray(tickets)) throw new Error("History unavailable");
  const projected = tickets.map((ticket) => project("ticket", ticket));
  return ids.map((id) => {
    const matches = projected.filter((task) => task.executor === id);
    return { id, task: matches.length === 1 ? matches[0] : undefined };
  });
}

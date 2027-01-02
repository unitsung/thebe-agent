// The day, week and month parts of `budget.periods` in GET /v1/usage/summary.
const names = ["day", "week", "month"] as const;

export type BudgetPeriodName = (typeof names)[number];

export type BudgetPeriod = {
  period: BudgetPeriodName;
  /** Null means the period has no limit. */
  limit: number | null;
  used: number;
  remaining: number | null;
  resetsAt: string;
  paused: boolean;
};

export type BudgetPeriods = [BudgetPeriod, BudgetPeriod, BudgetPeriod];

export const periodLabels: Record<BudgetPeriodName, [string, string]> = {
  day: ["今日", "Today"],
  week: ["本周", "This week"],
  month: ["本月", "This month"],
};

const count = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;

/** Returns nothing unless all three periods are present and consistent. */
export function budgetPeriods(value: unknown): BudgetPeriods | undefined {
  if (!Array.isArray(value) || value.length !== names.length) return;
  const rows: BudgetPeriod[] = [];
  for (const [index, item] of value.entries()) {
    const { period, limit, used, remaining, resetsAt, paused } = (item ??
      {}) as Record<string, unknown>;
    if (
      period !== names[index] ||
      !(limit === null || count(limit)) ||
      !count(used) ||
      remaining !== (limit === null ? null : Math.max(0, limit - used)) ||
      paused !== (remaining === 0) ||
      typeof resetsAt !== "string" ||
      !Number.isFinite(Date.parse(resetsAt))
    )
      return;
    rows.push({
      period: names[index]!,
      limit,
      used,
      remaining: remaining as number | null,
      resetsAt,
      paused,
    });
  }
  return rows as BudgetPeriods;
}

/** The limit that matters now: the one keeping work paused, else the one closest to running out. */
export function bindingPeriod(periods: BudgetPeriods, pausedPeriod?: unknown) {
  return (
    periods.find((row) => row.period === pausedPeriod) ??
    periods.reduce((tightest, row) =>
      row.remaining !== null && row.remaining <= (tightest.remaining ?? 0)
        ? row
        : tightest
    )
  );
}

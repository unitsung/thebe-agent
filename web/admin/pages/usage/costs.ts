import type {
  TokenTotals,
  TokenUsageReport,
} from "../../../../src/agent/observability/usage/types.ts";

export const categories = [
  ["input", "Uncached input"],
  ["output", "Output"],
  ["cacheRead", "Cache read"],
  ["cacheWrite", "Cache write"],
] as const;

export function compactTokens(n: number) {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(n);
}

export function dollars(n: number, language: string) {
  if (n > 0 && n < 0.0001) return "<$0.0001";
  return (
    "$" +
    n.toLocaleString(language, {
      maximumFractionDigits: 4,
      minimumFractionDigits: 2,
    })
  );
}

export function estimated(
  row: TokenTotals,
  language: string,
  t: (s: string) => string
) {
  if (row.unpricedRuns && row.unpricedRuns === row.runs && row.cost === 0)
    return t("Price unknown");
  return (
    dollars(row.cost, language) + (row.unpricedRuns ? " · " + t("Partial") : "")
  );
}

function amount(n: number) {
  return Number.isFinite(n) && n >= 0;
}
function validTotals(row: TokenTotals) {
  return (
    row &&
    [
      row.runs,
      row.input,
      row.output,
      row.cacheRead,
      row.cacheWrite,
      row.total,
      row.cost,
      row.unpricedRuns ?? 0,
      row.fallbackRuns ?? 0,
    ].every(amount)
  );
}

export function validReport(
  value: unknown,
  days: number
): value is TokenUsageReport {
  const data = value as TokenUsageReport;
  const budget = data?.costBudget;
  return Boolean(
    budget &&
    ["disabled", "ok", "warning", "exceeded"].includes(budget.status) &&
    typeof budget.month === "string" &&
    amount(budget.estimatedUsd) &&
    amount(budget.unpricedRuns) &&
    (budget.monthlyUsd === null || amount(budget.monthlyUsd)) &&
    amount(budget.warningPercent) &&
    validTotals(data.totals) &&
    (!data.attribution ||
      (["session", "task", "expert", "rule"] as const).every((key) => {
        const group = data.attribution?.[key];
        return (
          !!group &&
          typeof group.truncated === "boolean" &&
          validTotals(group.other) &&
          Array.isArray(group.rows) &&
          group.rows.every(
            (row) => validTotals(row) && typeof row.id === "string"
          )
        );
      })) &&
    (!data.previous ||
      (typeof data.previous.from === "string" &&
        typeof data.previous.to === "string" &&
        validTotals(data.previous.totals))) &&
    Array.isArray(data.history) &&
    data.history.length === days &&
    data.history.every(
      (row) => validTotals(row) && typeof row.day === "string"
    ) &&
    Array.isArray(data.providers) &&
    data.providers.every(
      (row) => validTotals(row) && typeof row.providerId === "string"
    ) &&
    Array.isArray(data.models) &&
    data.models.every(
      (row) =>
        validTotals(row) &&
        typeof row.providerId === "string" &&
        typeof row.modelId === "string"
    ) &&
    Array.isArray(data.modelPrices) &&
    data.modelPrices.every(
      (row) =>
        typeof row?.providerId === "string" &&
        typeof row.modelId === "string" &&
        categories.every(([key]) => amount(row.rates?.[key]))
    )
  );
}

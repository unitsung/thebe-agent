import type {
  TokenTotals,
  TokenUsageReport,
} from "../../../../src/agent/observability/usage/types.ts";
import { csv } from "../../shared/csv.ts";
export const dimensions = ["session", "task", "expert", "rule"] as const;
type Daily = TokenUsageReport["history"][number];
export function spikes(days: Daily[]) {
  return days.flatMap((day, index) => {
    const reference = days
      .slice(Math.max(0, index - 7), index)
      .filter((row) => row.runs > 0 && row.total > 0);
    if (reference.length < 3) return [];
    const sorted = reference.map((d) => d.total).sort((a, b) => a - b);
    const median =
      (sorted[Math.floor((sorted.length - 1) / 2)]! +
        sorted[Math.floor(sorted.length / 2)]!) /
      2;
    return day.total >= median * 2
      ? [{ day: day.day, ratio: day.total / median }]
      : [];
  });
}

export function exportUsage(report: TokenUsageReport) {
  const rows: (string | number)[][] = [
    [
      "from_utc",
      "to_utc",
      "dimension",
      "id",
      "model",
      "runs",
      "input",
      "output",
      "cache_read",
      "cache_write",
      "total",
      "known_usd",
      "unpriced_runs",
      "fallback_runs",
    ],
  ];
  function include(
    dimension: string,
    id: string,
    r: TokenTotals,
    model = "",
    day?: string
  ) {
    const missing = r.unpricedRuns ?? 0;
    rows.push([
      day ?? report.history[0]!.day,
      day ?? report.history.at(-1)!.day,
      dimension,
      id,
      model,
      r.runs,
      r.input,
      r.output,
      r.cacheRead,
      r.cacheWrite,
      r.total,
      missing === r.runs && !r.cost ? "" : r.cost,
      missing,
      r.fallbackRuns ?? 0,
    ]);
  }
  include("total", "", report.totals);
  for (const r of report.history) include("day", r.day, r, "", r.day);
  for (const r of report.providers) include("provider", r.providerId, r);
  for (const r of report.models) include("model", r.providerId, r, r.modelId);
  for (const dim of dimensions) {
    const group = report.attribution?.[dim];
    if (!group) continue;
    for (const row of group.rows) include(dim, row.id, row);
    if (group.other.runs) include(dim, "(other)", group.other);
  }
  return csv(rows);
}

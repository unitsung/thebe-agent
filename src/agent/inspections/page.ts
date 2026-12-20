import { redactStructured, redactToolOutput } from "../security/redaction.ts";
import { MODEL_RESULT_CHAR_LIMIT } from "../tools/tool-support.ts";
import type { DownloadInspectionWindow } from "../capabilities/pipeline.ts";
import type { InspectionFlag } from "../capabilities/inspections.ts";

export function inspectionQuery<F extends string>(
  args: Record<string, unknown>,
  filters: readonly F[]
) {
  const { view, offset = 0, limit = 30 } = args;
  const filter = filters.find((value) => value === args.filter);
  if (args.filter !== undefined && !filter)
    throw new Error("Unknown inspection filter");
  if (view !== undefined && view !== "summary" && view !== "full")
    throw new Error("Inspection view must be summary or full");
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0)
    throw new Error("offset must be a non-negative integer");
  if (
    typeof limit !== "number" ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  )
    throw new Error("limit must be an integer from 1 to 100");
  return {
    filter,
    view: view ?? (filter && filter !== "anomalies" ? "full" : "summary"),
    offset,
    limit,
  } as const;
}

export type InspectionQuery = ReturnType<typeof inspectionQuery>;

/** Keep the reference intact even for very long names. Redact before clipping a possible credential. */
export function evidenceText(value: string) {
  const safe = redactToolOutput(value);
  return safe.length > 160 ? `${safe.slice(0, 160)}…` : safe;
}

export type Inspection<T> = {
  /** Matching rows in deterministic order, with the exceptions first. */
  rows: T[];
  anomalies: number;
  checked: number;
  unreachable?: string[];
  windows?: DownloadInspectionWindow[];
};

export function inspectionCoverage(
  source: Inspection<unknown>,
  hasMore: boolean
) {
  const { rows, checked, unreachable, windows } = source;
  const flags: InspectionFlag[] = [];
  if (unreachable?.length) flags.push("partial_offline");
  if (windows?.length) flags.push("window_limited");
  if (hasMore) flags.push("truncated_paginated");
  if (!rows.length && !flags.length) flags.push("checked_empty");
  return { checked, flags, ...(windows?.length ? { windows } : {}) };
}

export function inspectionPage<T, R>(
  key: "containers" | "downloads",
  source: Inspection<T>,
  query: InspectionQuery,
  project: (rows: T[]) => R[],
  modelResultLimit?: number,
  summary?: {
    counts: Record<string, number>;
    byEngine?: Record<string, Record<string, number>>;
    missingHealthReason?: "unknown";
  }
) {
  const { rows, anomalies, unreachable } = source;
  const { view, offset, limit } = query;
  const total = view === "summary" ? anomalies : rows.length;
  const candidates = project(
    rows.slice(offset, Math.min(total, offset + limit))
  );
  const budget =
    modelResultLimit && modelResultLimit > 0
      ? modelResultLimit
      : MODEL_RESULT_CHAR_LIMIT;

  // Measure the redacted payload before the generic tool limiter can drop rows and invalidate nextOffset.
  let count = candidates.length;
  while (true) {
    const hasMore = offset + count < total;
    const result = {
      view,
      ...(query.filter ? { filter: query.filter } : {}),
      total: rows.length,
      normal: rows.length - anomalies,
      anomalies,
      ...summary,
      ...(unreachable?.length ? { unreachable } : {}),
      coverage: inspectionCoverage(source, hasMore),
      page: {
        total,
        offset,
        count,
        hasMore,
        ...(hasMore ? { nextOffset: offset + count } : {}),
      },
      [key]: candidates.slice(0, count),
    };
    if (JSON.stringify(redactStructured(result)).length <= budget)
      return result;
    // A per-engine breakdown is optional. Preserve the item ref and coverage
    // even when a small response budget cannot fit all the aggregate counts.
    if (count <= 1 && summary?.byEngine) {
      const compact = { ...result, byEngine: undefined };
      if (JSON.stringify(redactStructured(compact)).length <= budget)
        return compact;
      const minimal = { ...compact, counts: undefined };
      if (JSON.stringify(redactStructured(minimal)).length <= budget)
        return minimal;
    }
    if (count <= 1)
      throw new Error("Inspection exceeds the result limit for a single row");
    count = Math.floor(count / 2);
  }
}

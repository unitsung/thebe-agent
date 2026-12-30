import { z } from "zod";
import type { createAuditLog } from "../security/audit-log.ts";
import type {
  OperationsReport,
  ReportBucket,
  ReportPeriod,
} from "./report-schema.ts";
import { inspectionStatus } from "../orchestration/schedules/recipe-schema.ts";

const inspection = z.object({
  status: inspectionStatus,
  checked: z.int().nonnegative(),
  anomalies: z.int().nonnegative(),
});
const day = 86400000;
const iso = (time: number) => new Date(time).toISOString();

function bucket(start: number, end: number): ReportBucket {
  return {
    start: iso(start),
    end: iso(end),
    inspections: 0,
    passed: 0,
    inconclusive: 0,
    checked: 0,
    anomalies: 0,
    repairs: 0,
    failedRepairs: 0,
    denied: 0,
  };
}

export async function buildOperationsReport(
  audit: Pick<ReturnType<typeof createAuditLog>, "scanRetained"> | undefined,
  now: Date,
  period: ReportPeriod,
  offset: number
): Promise<OperationsReport> {
  const weekly = period === "weekly";
  const duration = weekly ? 7 * day : day;
  const today = Math.floor(now.getTime() / day) * day;
  const start =
    today -
    (weekly ? ((now.getUTCDay() + 6) % 7) * day : 0) -
    offset * duration;
  const end = Math.min(now.getTime() + 1, start + duration);
  const first = start - 6 * duration;
  const trend = Array.from({ length: 7 }, (_, i) =>
    bucket(first + i * duration, Math.min(end, first + (i + 1) * duration))
  );
  const previous = bucket(start - duration, end - duration);
  let earliest = Infinity;
  let skipped = 0;
  const seen = new Set<string>();
  const invalid = await audit?.scanRetained((record) => {
    const time = Date.parse(record.timestamp);
    if (!Number.isFinite(time)) {
      skipped++;
      return;
    }
    if (time > now.getTime()) return;
    earliest = Math.min(earliest, time);
    if (time < first || time >= end || seen.has(record.id)) return;
    const point = trend[Math.floor((time - first) / duration)]!;
    const targets = [point];
    if (time >= start - duration && time < end - duration)
      targets.push(previous);
    switch (record.method) {
      case "schedule.inspect": {
        let result;
        try {
          result = inspection.safeParse(JSON.parse(record.summary ?? "")).data;
        } catch {
          skipped++;
          return;
        }
        if (!result) {
          skipped++;
          return;
        }
        for (const item of targets) {
          item.inspections++;
          item.checked += result.checked;
          item.anomalies += result.anomalies;
          if (result.status === "passed") item.passed++;
          else if (
            result.status !== "anomaly" &&
            result.status !== "assertion_failed"
          )
            item.inconclusive++;
        }
        break;
      }
      case "container_restart":
      case "container_start":
        // MCP envelopes include approval requests and polls. Actions emit their own receipts.
        if (record.source === "mcp") return;
        if (record.result !== "ok" && record.result !== "error") return;
        for (const item of targets) {
          item.repairs++;
          if (record.result === "error") item.failedRepairs++;
        }
        break;
      case "activity.approval_denied":
        for (const item of targets) item.denied++;
        break;
      default:
        return;
    }
    seen.add(record.id);
  });
  skipped += invalid ?? 0;
  return {
    period,
    offset,
    generatedAt: now.toISOString(),
    current: trend[6]!,
    previous,
    trend,
    coverage: !audit
      ? "disabled"
      : !Number.isFinite(earliest)
        ? "empty"
        : earliest > first || skipped
          ? "partial"
          : "retained",
    ...(Number.isFinite(earliest) ? { retainedFrom: iso(earliest) } : {}),
    skipped,
  };
}

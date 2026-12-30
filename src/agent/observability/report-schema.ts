import { z } from "zod";

export const reportPeriod = z.enum(["daily", "weekly"]);
const count = z.int().nonnegative();
const totals = z.strictObject({
  inspections: count,
  passed: count,
  inconclusive: count,
  checked: count,
  anomalies: count,
  repairs: count,
  failedRepairs: count,
  denied: count,
});
const bucket = totals.extend({
  start: z.iso.datetime(),
  end: z.iso.datetime(),
});
export const operationsReport = z.strictObject({
  period: reportPeriod,
  generatedAt: z.iso.datetime(),
  offset: count.max(52),
  coverage: z.enum(["disabled", "empty", "partial", "retained"]),
  retainedFrom: z.iso.datetime().optional(),
  skipped: count,
  current: bucket,
  previous: bucket,
  trend: z.array(bucket).length(7),
});
export type ReportPeriod = z.infer<typeof reportPeriod>;
export type OperationsReport = z.infer<typeof operationsReport>;
export type ReportBucket = OperationsReport["current"];

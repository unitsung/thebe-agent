import { z } from "zod";
import type {
  RuntimeModelRef,
  ThebeSessionStats,
} from "../../runtime/interface.ts";

const usd = z.number().min(0).max(1_000_000_000);
export const costBudgetUpdate = z.strictObject({
  monthlyUsd: usd.min(0.000001).nullable(),
  warningPercent: z.int().min(1).max(99),
});
export const costBudgetStatus = costBudgetUpdate.extend({
  month: z.string(),
  estimatedUsd: z.number(),
  unpricedRuns: z.int(),
  status: z.enum(["disabled", "ok", "warning", "exceeded"]),
});
const rates = z.strictObject({
  input: usd,
  output: usd,
  cacheRead: usd,
  cacheWrite: usd,
});
export const modelPrice = z.strictObject({
  providerId: z.string().trim().min(1).max(512),
  modelId: z.string().trim().min(1).max(512),
  rates,
});
export const modelPriceUpdate = modelPrice.extend({ rates: rates.nullable() });
export type CostBudget = z.infer<typeof costBudgetStatus>;
export type ModelPrice = z.infer<typeof modelPrice>;
export type ModelPriceUpdate = z.infer<typeof modelPriceUpdate>;

export type TokenTotals = ThebeSessionStats["tokens"] & {
  runs: number;
  cost: number;
  unpricedRuns?: number;
  fallbackRuns?: number;
};

export type UsageAttribution = Record<
  "session" | "task" | "expert" | "rule",
  {
    rows: (TokenTotals & { id: string })[];
    other: TokenTotals;
    truncated: boolean;
  }
>;

export type TokenUsageReport = {
  generatedAt: string;
  attribution?: UsageAttribution;
  totals: TokenTotals;
  history: (TokenTotals & { day: string })[];
  models: (TokenTotals & RuntimeModelRef)[];
  providers: (TokenTotals & { providerId: string })[];
  previous?: { from: string; to: string; totals: TokenTotals };
  costBudget: CostBudget;
  modelPrices: ModelPrice[];
};

import type {
  RuntimeModelRef,
  ThebeSessionStats,
} from "../../runtime/interface.ts";

export type TokenTotals = ThebeSessionStats["tokens"] & {
  runs: number;
  unpricedRuns?: number;
  cost: number;
};

export type TokenUsageReport = {
  generatedAt: string;
  totals: TokenTotals;
  history: (TokenTotals & { day: string })[];
  models: (TokenTotals & RuntimeModelRef)[];
};

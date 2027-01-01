import { it, expect } from "vitest";
import { csv } from "../admin/shared/csv.ts";
import { exportUsage, spikes } from "../admin/pages/usage/analytics.ts";
const totals = {
  runs: 1,
  total: 4,
  input: 2,
  output: 1,
  cacheRead: 1,
  cacheWrite: 0,
  cost: 0,
};
it("requires three active reference days and excludes the current day from its baseline", () => {
  const rows = [2, 0, 4, 6, 8].map((total, i) => ({
    ...totals,
    day: String(i),
    total,
    runs: total === 0 ? 0 : 1,
  }));
  expect(spikes(rows)).toEqual([{ day: "4", ratio: 2 }]);
});
it("quotes spreadsheet text and protects leading formula characters", () => {
  expect(csv([[" =1+1", '"quoted",text', 12]])).toEqual(
    '\uFEFF"\' =1+1","""quoted""' + ',text",12\r\n'
  );
});
it("exports exact totals and distinguishes an unknown price from a free run", () => {
  const day = "2027-01-01";
  const body = exportUsage({
    generatedAt: day,
    totals,
    history: [{ ...totals, day }],
    models: [
      { ...totals, providerId: "p", modelId: "free" },
      { ...totals, providerId: "p", modelId: "missing", unpricedRuns: 1 },
    ],
    providers: [],
    modelPrices: [],
    costBudget: {
      status: "disabled",
      estimatedUsd: 0,
      unpricedRuns: 0,
      warningPercent: 80,
      monthlyUsd: null,
      month: "2027-01",
    },
  });
  expect(body).toContain('"free",1,2,1,1,0,4,0,0,0');
  expect(body).toContain('"missing",1,2,1,1,0,4,"",1,0');
});

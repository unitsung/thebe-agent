import { expect, it } from "vitest";
import {
  compactTokens,
  estimated,
  validReport,
} from "../admin/pages/usage/costs.ts";

it("scales token counts and period changes with consistent units", () => {
  expect([999, 1000, 1025040, 2300000000, -12300].map(compactTokens)).toEqual([
    "999",
    "1K",
    "1.03M",
    "2.3B",
    "-12.3K",
  ]);
});

const totals = {
  runs: 1,
  input: 1,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  total: 1,
  cost: 0,
};
const label = (s: string) => s;

it("distinguishes free, unpriced, partially priced and sub-cent model usage", () => {
  expect(estimated({ ...totals, fallbackRuns: 1 }, "en-US", label)).toBe(
    "$0.00"
  );
  expect(estimated({ ...totals, unpricedRuns: 1 }, "en-US", label)).toBe(
    "Price unknown"
  );
  expect(
    estimated({ ...totals, unpricedRuns: 1, cost: 0.5 }, "en-US", label)
  ).toBe("$0.50 · Partial");
  expect(
    estimated({ ...totals, runs: 2, unpricedRuns: 1 }, "en-US", label)
  ).toBe("$0.00 · Partial");
  expect(estimated({ ...totals, cost: 0.0000001 }, "en-US", label)).toBe(
    "<$0.0001"
  );
});

it("guards report rendering against malformed cost, price and provider data", () => {
  const report = {
    totals,
    models: [],
    providers: [],
    modelPrices: [],
    history: [{ ...totals, day: "2026-12-01" }],
    costBudget: {
      monthlyUsd: null,
      month: "2026-12",
      warningPercent: 80,
      estimatedUsd: 0,
      unpricedRuns: 0,
      status: "disabled",
    },
  };
  expect(validReport(report, 1)).toBe(true);
  expect(validReport({ ...report, modelPrices: [null] }, 1)).toBe(false);
  expect(
    validReport(
      { ...report, providers: [{ ...totals, cost: -1, providerId: "test" }] },
      1
    )
  ).toBe(false);
  expect(validReport({ ...report, previous: { totals: null } }, 1)).toBe(false);
  expect(
    validReport(
      { ...report, costBudget: { ...report.costBudget, estimatedUsd: NaN } },
      1
    )
  ).toBe(false);
  expect(
    validReport(
      {
        ...report,
        modelPrices: [{ providerId: "a", modelId: "b", rates: { input: 1 } }],
      },
      1
    )
  ).toBe(false);
});

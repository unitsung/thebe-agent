import { expect, it } from "vitest";
import {
  auditPath,
  budgetInput,
  policyInput,
  permissionChange,
} from "../admin/pages/operations/operations-input.ts";
it("supports pausing the background budget and a warning at exactly 100%", () => {
  expect(budgetInput("0", "0.5, 0.8, 1")).toEqual({
    dailyTokens: 0,
    thresholds: [0.5, 0.8, 1],
  });
  expect(budgetInput("50", "")).toEqual({ dailyTokens: 50, thresholds: [] });
});
it.each([
  ["10", "0"],
  ["10", "1.01"],
  ["10", "bad"],
  ["-1", "1"],
  ["1.5", "1"],
  ["", "1"],
])("blocks invalid quota %s or ratio %s", (daily, thresholds) => {
  expect(() => budgetInput(daily, thresholds)).toThrow();
});
it("edits Eval rules independently of the configured model and preserves multiline rules", () => {
  expect(policyInput("observe", ["  a\nb ", ""])).toEqual({
    acceptMode: "observe",
    rules: ["a\nb"],
  });
  expect(() => policyInput("auto", ["x".repeat(501)])).toThrow();
});
it("requires explicit confirmation to save bypass mode", () => {
  expect(permissionChange("bypassPermissions")).toEqual({
    mode: "bypassPermissions",
    confirm: true,
  });
  expect(permissionChange("plan").confirm).toBe(false);
  expect(() => permissionChange("full-access")).toThrow();
});
it("encodes audit filters and opaque pagination without empty criteria", () => {
  expect(
    auditPath(
      { identity: " A & B ", method: "mcp/call", result: "denied" },
      "20"
    )
  ).toBe(
    "/v1/audit?limit=25&identity=A+%26+B&method=mcp%2Fcall&result=denied&cursor=20"
  );
  expect(auditPath({ identity: "", method: "", result: "" })).toBe(
    "/v1/audit?limit=25"
  );
});

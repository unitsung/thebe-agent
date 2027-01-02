import { expect, it } from "vitest";
import { summarizeComparisons } from "../admin/pages/operations/comparisons.ts";
import {
  auditPath,
  budgetInput,
  classifierChange,
  classifierMode,
  classifierName,
  policyInput,
  permissionChange,
  permissionLabels,
} from "../admin/pages/operations/operations-input.ts";
it("counts per-rule differences against the assessor and isolates providers and failed samples", () => {
  const model = { providerId: "typesafe", modelId: "jev-latest" };
  const result = {
    ...model,
    status: "disagree" as const,
    elapsedMs: 20,
    threshold: 0.5,
    rules: [
      { ruleId: "one", probability: 0.1, assessed: true, classified: false },
      { ruleId: "two", probability: 0.9, assessed: false, classified: true },
    ],
  };
  expect(
    summarizeComparisons(
      [
        {},
        { classifierComparison: result },
        { classifierComparison: { ...result, providerId: "other" } },
        {
          classifierComparison: {
            ...model,
            status: "unavailable",
            reason: "timeout",
            elapsedMs: 10000,
          },
        },
      ],
      "typesafe/jev-latest",
      [
        { id: "one", text: "First" },
        { id: "two", text: "Second" },
      ]
    )
  ).toEqual({
    samples: 1,
    unavailable: 1,
    meanMs: 20,
    rules: [
      { id: "one", text: "First", samples: 1, missed: 1, extra: 0 },
      { id: "two", text: "Second", samples: 1, missed: 0, extra: 1 },
    ],
  });
});
it("keeps chat and native results separate for the same model, including failures", () => {
  const model = { providerId: "host", modelId: "model" };
  const chat = { ...model, mode: "chat" as const };
  const rules = [{ id: "id", text: "Check backups" }];
  const row = { ruleId: "id", assessed: true, classified: true };
  const failed = {
    status: "unavailable" as const,
    reason: "timeout" as const,
    elapsedMs: 10000,
  };
  const decisions = [
    {
      classifierComparison: {
        ...chat,
        status: "agree" as const,
        elapsedMs: 20,
        rules: [row],
      },
    },
    {
      classifierComparison: {
        ...model,
        status: "agree" as const,
        elapsedMs: 80,
        threshold: 0.5,
        rules: [{ ...row, probability: 0.95 }],
      },
    },
    { classifierComparison: { ...chat, ...failed } },
  ];
  expect(
    summarizeComparisons(decisions, "host/model", rules, "chat")
  ).toMatchObject({ samples: 1, meanMs: 20, unavailable: 1 });
  expect(summarizeComparisons(decisions, "host/model", rules)).toMatchObject({
    samples: 1,
    meanMs: 80,
    unavailable: 0,
  });
});
it("supports pausing the background budget and a warning at exactly 100%", () => {
  expect(budgetInput("0", "0.5, 0.8, 1")).toEqual({
    dailyTokens: 0,
    thresholds: [0.5, 0.8, 1],
  });
  expect(budgetInput("50", "")).toEqual({ dailyTokens: 50, thresholds: [] });
  expect(budgetInput("50", "", " ", "900")).toEqual({
    dailyTokens: 50,
    thresholds: [],
    weeklyTokens: null,
    monthlyTokens: 900,
  });
  expect(() => budgetInput("50", "", "-1")).toThrow();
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
it("enables comparison, preserves the provider on rules-only edits and clears it explicitly", () => {
  const classifier = { providerId: "openrouter", modelId: "typesafe/jev-1.14" };
  expect(classifierChange("")).toEqual({});
  expect(classifierChange(" openrouter/typesafe/jev-1.14 ")).toEqual({
    classifier,
  });
  expect(classifierChange(classifierName(classifier), classifier)).toEqual({});
  expect(classifierChange("typesafe/jev-latest", classifier)).toEqual({
    classifier: { providerId: "typesafe", modelId: "jev-latest" },
  });
  expect(classifierChange(" ", classifier)).toEqual({ classifier: null });
});
it("saves mode changes with the same model and omits native mode on the wire", () => {
  const model = { providerId: "host", modelId: "team/model" };
  const chat = { ...model, mode: "chat" };
  const name = classifierName(model);
  expect(classifierMode(undefined)).toBe("native");
  expect(classifierMode(model)).toBe("native");
  expect(classifierMode(chat)).toBe("chat");
  expect(classifierChange(name, model, "chat")).toEqual({ classifier: chat });
  expect(classifierChange(name, chat, "native")).toEqual({ classifier: model });
  expect(classifierChange(name, chat, "chat")).toEqual({});
  expect(classifierChange("", chat, "chat")).toEqual({ classifier: null });
  expect(classifierChange("", undefined, "chat")).toEqual({});
  expect(() => classifierChange(name, chat, "auto")).toThrow();
});
it.each(["typesafe", "typesafe/ ", "/jev", "typesafe//jev"])(
  "rejects incomplete comparison model %s",
  (name) => {
    expect(() => classifierChange(name)).toThrow(/provider and model/);
  }
);

it("saves Auto independently of Manual and Full Access", () => {
  expect(permissionLabels.auto).toBe("Auto (model decides)");
  expect(permissionChange("manual")).toEqual({
    mode: "manual",
  });
  expect(permissionChange("auto")).toEqual({ mode: "auto" });
});
it("does not offer full access as a host default", () => {
  expect(() => permissionChange("bypassPermissions")).toThrow();
  expect(permissionChange("plan")).toEqual({ mode: "plan" });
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

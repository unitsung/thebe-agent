import type {
  Decision,
  PolicyRule,
} from "../../../../src/agent/events/eval/types.ts";
import { classifierMode, classifierName } from "./operations-input.ts";

export function summarizeComparisons(
  decisions: Pick<Decision, "classifierComparison">[],
  model: string,
  rules: PolicyRule[],
  mode: ReturnType<typeof classifierMode> = "native"
) {
  const counts = new Map(
    rules.map((rule) => [rule.id, { ...rule, samples: 0, missed: 0, extra: 0 }])
  );
  let unavailable = 0,
    samples = 0,
    elapsed = 0;
  for (const { classifierComparison: result } of decisions) {
    if (
      !result ||
      classifierName(result) !== model ||
      classifierMode(result) !== mode
    )
      continue;
    if (result.status === "unavailable") {
      unavailable++;
      continue;
    }
    samples++;
    elapsed += result.elapsedMs;
    for (const rule of result.rules) {
      const count = counts.get(rule.ruleId);
      if (!count) continue;
      count.samples++;
      if (rule.assessed && !rule.classified) count.missed++;
      if (!rule.assessed && rule.classified) count.extra++;
    }
  }
  return {
    samples,
    unavailable,
    meanMs: samples ? Math.round(elapsed / samples) : undefined,
    rules: [...counts.values()].filter((r) => r.samples),
  };
}

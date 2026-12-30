import { z } from "zod";

const id = z.string().trim().min(1).max(512);
export const classifierModel = z.strictObject({
  providerId: id,
  modelId: id,
  mode: z.literal("chat").optional(),
});
const probability = z.number().min(0).max(1);
const tokens = z.int().nonnegative();
const comparison = classifierModel.omit({ mode: true }).extend({
  elapsedMs: tokens,
  usage: z
    .strictObject({
      input: tokens,
      output: tokens,
      cacheRead: tokens,
      cacheWrite: tokens,
      cost: z.number().nonnegative().optional(),
    })
    .optional(),
});
const rule = z.strictObject({
  ruleId: id,
  assessed: z.boolean(),
  classified: z.boolean(),
});
export const classifierComparison = z.union([
  comparison.extend({
    mode: z.literal("native").optional(),
    status: z.enum(["agree", "disagree"]),
    threshold: probability,
    rules: z.array(rule.extend({ probability })).min(1).max(20),
  }),
  comparison.extend({
    mode: z.literal("chat"),
    status: z.enum(["agree", "disagree"]),
    rules: z.array(rule).min(1).max(20),
  }),
  comparison.extend({
    mode: z.literal("chat").optional(),
    status: z.literal("unavailable"),
    reason: z.enum([
      "unavailable",
      "timeout",
      "cancelled",
      "busy",
      "daily_budget",
    ]),
  }),
]);
export type ClassifierComparison = z.infer<typeof classifierComparison>;

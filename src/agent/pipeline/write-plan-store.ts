import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomicSync } from "../../atomic-write.ts";
import { z } from "zod";
const stepId = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/);
const stepInput = z.strictObject({
  id: stepId,
  action: z.enum(["download_pause", "download_resume", "download_delete"]),
  ref: z.string().regex(/^dl_[a-f0-9]{32}$/),
  deleteFiles: z.literal(false).optional(),
  dependsOn: z.array(stepId).max(20).optional(),
});
export const submission = z.strictObject({
  idempotencyKey: z.string().trim().min(1).max(128),
  steps: z.array(stepInput).min(1).max(20),
});
export type Input = z.infer<typeof stepInput>;
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const resolution = z.strictObject({
  digest: hash,
  response: z.enum(["allow", "deny"]),
});
export const selection = z.strictObject({
  digest: hash,
  selected: z.array(stepId).min(1).max(20),
});
const preparedStep = stepInput.extend({
  dependsOn: z.array(stepId).max(20),
  selected: z.boolean(),
  target: z.strictObject({
    name: z.string().max(256),
    instanceId: z.string().max(256),
    phase: z.enum(["queued", "downloading", "paused", "error", "completed"]),
    engine: z.enum(["qbittorrent", "aria2"]),
    ref: z.string(),
  }),
  irreversible: z.boolean(),
  impact: z.string(),
  fingerprint: hash,
  expiresAt: z.number(),
  status: z.enum([
    "pending",
    "executing",
    "verified",
    "unverified",
    "unknown",
    "failed",
    "skipped",
    "denied",
    "expired",
  ]),
  reason: z.string().optional(),
  receipt: z
    .strictObject({
      idempotencyKey: z.string(),
      verified: z.boolean(),
      phase: z
        .enum(["queued", "downloading", "paused", "error", "completed"])
        .optional(),
      badges: z
        .array(
          z.enum([
            "no_progress",
            "seeding",
            "retrying",
            "cancelling",
            "cancelled",
          ])
        )
        .optional(),
      present: z.boolean().optional(),
      at: z.number(),
    })
    .optional(),
});
const record = z.strictObject({
  id: z.uuid(),
  sessionId: z.string(),
  callerId: z.string(),
  ownerHash: hash.optional(),
  createdAt: z.number(),
  expiresAt: z.number(),
  steps: z.array(preparedStep).min(1).max(20),
  key: hash,
  requestHash: hash,
  digest: hash,
  status: z.enum([
    "pending",
    "refreshing",
    "executing",
    "succeeded",
    "partial",
    "failed",
    "unknown",
    "denied",
    "expired",
  ]),
  revision: z.number(),
  decidedBy: z.string().optional(),
  decidedAt: z.number().optional(),
});
export type Plan = z.infer<typeof record>;
export type Step = Plan["steps"][number];
export function expire(plan: Plan) {
  plan.status = "expired";
  for (const step of plan.steps) if (step.selected) step.status = "expired";
  return plan;
}
function recover(plan: Plan) {
  // Issued references are scoped to the previous Agent's in-memory registry.
  if (plan.status === "pending" || plan.status === "refreshing")
    return expire(plan);
  if (plan.status === "executing") {
    for (const step of plan.steps) {
      if (step.status === "executing" || step.status === "pending") {
        step.status = step.status === "executing" ? "unknown" : "skipped";
        step.reason = "interrupted";
      }
    }
    plan.status = outcome(plan);
  }
  return plan;
}
export function outcome(plan: Plan) {
  const selected = plan.steps.filter((s) => s.selected);
  if (selected.some((s) => s.status === "unknown")) return "unknown";
  if (selected.every((s) => s.status === "verified")) return "succeeded";
  return selected.some((s) => s.status === "verified") ? "partial" : "failed";
}

export function createWritePlanStore(dir?: string) {
  const records = new Map<string, Plan>();
  if (dir && existsSync(dir)) {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      try {
        const saved = record.parse(
          JSON.parse(readFileSync(join(dir, name), "utf8"))
        );
        if (name === saved.id + ".json") records.set(saved.id, recover(saved));
      } catch {
        // A malformed or unreadable record cannot authorize any operation.
      }
    }
  }
  function save(plan: Plan) {
    const validated = record.parse(plan);
    if (dir) {
      mkdirSync(dir, { mode: 0o700, recursive: true });
      writeFileAtomicSync(
        join(dir, validated.id + ".json"),
        JSON.stringify(validated),
        { mode: 0o600 }
      );
    }
    records.set(plan.id, validated);
    return plan;
  }
  return { records, save };
}

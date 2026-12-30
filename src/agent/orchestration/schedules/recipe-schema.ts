import { z } from "zod";
import { INSPECTION_FLAGS } from "../../capabilities/inspections/fields.ts";
import { ARIA2_INSPECTION_WINDOW } from "../../capabilities/pipeline/interface.ts";
import { containsCredential } from "../../security/redaction.ts";

const binding = {
  instanceId: z.string().regex(/^ins_[\w-]{43}$/),
  connectionRevision: z.string().regex(/^rev_[\w-]{43}$/),
  contract: z.literal("inspection.v1"),
  assertion: z.literal("no_anomalies"),
} as const;
const recipe = z.union([
  z.strictObject({
    ...binding,
    capability: z.enum(["container_list", "download_list"]),
    minimumChecked: z.int().nonnegative().optional(),
  }),
  z
    .strictObject({
      ...binding,
      capability: z.literal("storage_space"),
      alertBelowPercent: z.number().positive().lt(100),
      recoverAtPercent: z.number().positive().max(100),
      consecutiveChecks: z.int().min(1).max(100),
    })
    .refine((p) => p.alertBelowPercent < p.recoverAtPercent),
]);
const fingerprint = z.string().regex(/^[0-9a-f]{32}$/);
export const containerDiagnosis = z.strictObject({
  resource: fingerprint,
  code: z.enum([
    "container_dead",
    "container_restarting",
    "container_exited",
    "oom_killed",
    "disk_full",
    "container_unhealthy",
    "container_paused",
    "running_with_errors",
  ]),
  restartSuggested: z.boolean(),
});
export const incidentDiagnosis = z.union([
  containerDiagnosis,
  z.strictObject({
    resource: fingerprint,
    code: z.enum(["low_space", "errored", "no_progress"]),
    restartSuggested: z.literal(false),
  }),
]);
export type IncidentDiagnosis = z.infer<typeof incidentDiagnosis>;
export type IncidentDiagnoses = {
  diagnosis?: IncidentDiagnosis;
  additionalDiagnoses?: IncidentDiagnosis[];
};
const finding = z.strictObject({
  resource: fingerprint,
  reason: z.enum([
    "unhealthy",
    "non_running",
    "starting",
    "missing_health",
    "errored",
    "no_progress",
    "low_space",
  ]),
});
export const inspectionStatus = z.enum([
  "passed",
  "anomaly",
  "binding_changed",
  "assertion_failed",
  "window_limited",
  "offline",
  "unauthorized",
  "contract_drift",
  "capacity_unknown",
  "mount_changed",
  "watching",
]);
const inspection = z.strictObject({
  trigger: z.enum(["manual", "scheduled"]),
  status: inspectionStatus,
  checked: z.int().nonnegative(),
  anomalies: z.int().nonnegative(),
  flags: z.array(z.enum(INSPECTION_FLAGS)),
  windows: z
    .array(
      z.strictObject({
        source: z.literal(ARIA2_INSPECTION_WINDOW.source),
        active: z.literal(ARIA2_INSPECTION_WINDOW.active),
        waiting: z.literal(ARIA2_INSPECTION_WINDOW.waiting),
        recentStopped: z.literal(ARIA2_INSPECTION_WINDOW.recentStopped),
        observed: z
          .strictObject({
            active: z.int().nonnegative(),
            waiting: z.int().nonnegative(),
            recentStopped: z.int().nonnegative(),
          })
          .optional(),
      })
    )
    .optional(),
  findings: z.array(finding).max(10),
  volumes: z
    .array(
      z.strictObject({
        resource: fingerprint,
        totalBytes: z.number().positive(),
        availableBytes: z.number().nonnegative(),
        availablePercent: z.number().min(0).max(100),
        lowReadings: z.int().nonnegative(),
      })
    )
    .optional(),
});

export const recipeInput = z.strictObject({
  kind: z.literal("recipe"),
  title: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine((value) => !containsCredential(value)),
  startAt: z.iso.datetime({ offset: true }),
  intervalMinutes: z.int().min(5).max(525600).optional(),
  cron: z.string().max(100).optional(),
  timeZone: z.string().optional(),
  recipe,
});

export const recipeSchedule = recipeInput.extend({
  id: z.uuid(),
  enabled: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  nextRunAt: z.iso.datetime().optional(),
  lastRunAt: z.iso.datetime().optional(),
  lastError: z.string().optional(),
  dispatching: z.boolean().optional(),
  lastInspection: inspection.optional(),
  capacityBaseline: z.array(fingerprint).optional(),
  capacityAlerts: z.array(fingerprint).optional(),
  consecutiveDrift: z.int().nonnegative().optional(),
  quarantined: z.boolean().optional(),
  incident: z
    .strictObject({
      triggerId: fingerprint,
      ticketId: fingerprint.optional(),
      retryAt: z.iso.datetime().optional(),
      openingDiagnoses: z
        .strictObject({
          diagnosis: containerDiagnosis.optional(),
          additionalDiagnoses: z.array(containerDiagnosis).max(2).optional(),
        })
        .optional(),
    })
    .optional(),
});
export type RecipeInput = z.infer<typeof recipeInput>;
export type RecipeSchedule = z.infer<typeof recipeSchedule> & {
  acceptMode?: never;
  lastSessionId?: never;
  maxIterations?: never;
};
export type Recipe = z.infer<typeof recipe>;
export type Evidence = z.infer<typeof inspection>;
export type Finding = z.infer<typeof finding>;

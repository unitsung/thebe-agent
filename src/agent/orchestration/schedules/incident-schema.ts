import { z } from "zod";
import { incidentDiagnosis } from "./recipe-schema.ts";
export const incidentRestart = z.object({
  operation: z.literal("start").optional(),
  approvalId: z.uuid(),
  status: z.enum([
    "pending",
    "unknown",
    "succeeded",
    "failed",
    "rejected",
    "provider_unavailable",
    "verification_failed",
  ]),
});
export type IncidentRestart = z.infer<typeof incidentRestart>;
export const resource = z.string().regex(/^[a-f0-9]{32}$/);
export const repairTarget = z.strictObject({ resource: resource.optional() });
export const incident = z.object({
  ticketId: z.string().regex(/^[a-f0-9]{32}$/),
  openedAt: z.iso.datetime(),
  kind: z.enum(["anomaly", "assertion_failed", "contract_drift"]),
  state: z.enum(["active", "recovered", "unverified"]),
  recoveredAt: z.iso.datetime().optional(),
  checked: z.int().nonnegative(),
  anomalies: z.int().nonnegative(),
  diagnosis: incidentDiagnosis.optional().catch(undefined),
  additionalDiagnoses: z
    .array(incidentDiagnosis)
    .max(2)
    .optional()
    .catch(undefined),
  restart: incidentRestart.optional(),
  additionalRepairs: z
    .array(incidentRestart.extend({ resource }))
    .max(2)
    .optional(),
  hypothesis: z
    .object({
      cause: z.enum([
        "memory_pressure",
        "storage_pressure",
        "shared_dependency",
        "simultaneous_exits",
      ]),
      resources: z.int().min(2),
      relatedTicketId: resource.optional(),
    })
    .optional(),
});
export type InspectionIncident = z.infer<typeof incident>;
export const limit = 20;
export const inspectionIncidentHistory = z.object({
  items: z.array(incident).max(limit),
});

import { randomUUID } from "node:crypto";
import type {
  RecipeSchedule,
  RecipeInput,
  Evidence,
  IncidentDiagnoses,
} from "./recipe-schema.ts";
import type { DiagnosisApi } from "../../capabilities/diagnosis/service.ts";
import type { CreateThebeAgentOptions } from "../../interface.ts";
import {
  bindInspection,
  checkInspection,
  type InspectionProviders,
} from "./recipe-check.ts";
import {
  hashParameters,
  type createAuditLog,
} from "../../security/audit-log.ts";
import type { TicketStore } from "../tickets/store.ts";
import { key } from "../tickets/helpers.ts";
import type { Trigger } from "../../events/sources/types.ts";
import { httpError } from "../../types.ts";

export type RecipeRunner = ReturnType<typeof createRecipeRunner>;

function evaluateCapacity(row: RecipeSchedule, result: Evidence) {
  const policy = row.recipe;
  if (policy.capability !== "storage_space" || !result.volumes) return;
  const ids = result.volumes.map((v) => v.resource).sort();
  if (
    row.capacityBaseline &&
    (ids.length !== row.capacityBaseline.length ||
      ids.some((id, i) => id !== row.capacityBaseline?.[i]))
  ) {
    result.status = "mount_changed";
    result.volumes = undefined;
    return;
  }
  const previous = new Map(
    row.lastInspection?.volumes?.map((v) => [v.resource, v.lowReadings])
  );
  const active = new Set(row.capacityAlerts);
  const alerts: string[] = [];
  for (const sample of result.volumes) {
    const low = sample.availablePercent < policy.alertBelowPercent;
    sample.lowReadings = low
      ? Math.min(
          policy.consecutiveChecks,
          (previous.get(sample.resource) ?? 0) + 1
        )
      : 0;
    if (
      sample.lowReadings >= policy.consecutiveChecks ||
      (active.has(sample.resource) &&
        sample.availablePercent < policy.recoverAtPercent)
    ) {
      alerts.push(sample.resource);
      result.anomalies++;
      if (result.findings.length < 10)
        result.findings.push({
          resource: sample.resource,
          reason: "low_space",
        });
    }
  }
  result.status = result.anomalies
    ? "anomaly"
    : result.volumes.some((v) => v.lowReadings)
      ? "watching"
      : "passed";
  return { capacityBaseline: ids, capacityAlerts: alerts };
}

export function pendingIncidentUpdate({
  incident,
  lastInspection,
}: RecipeSchedule) {
  if (!incident) return;
  if (
    !incident.ticketId ||
    incident.retryAt ||
    lastInspection?.status === "passed"
  )
    return incident;
}

export function createRecipeRunner(
  options: InspectionProviders &
    Pick<CreateThebeAgentOptions, "onRecipeIncident"> & {
      audit?: ReturnType<typeof createAuditLog>;
      preview: DiagnosisApi["preview"];
      tickets: Pick<TicketStore, "recordDirect" | "attachToTicket">;
      now: () => Date;
    }
) {
  return {
    check(input: RecipeInput) {
      if (!bindInspection(options, input.recipe))
        throw httpError(
          409,
          "Refresh the configured inspection target",
          "recipe_binding_changed"
        );
    },
    async run(row: RecipeSchedule, manual: boolean) {
      const { diagnoses, ...result } = await checkInspection(
        options,
        row.recipe,
        manual,
        row.incident ? undefined : options.preview
      );
      const capacity = evaluateCapacity(row, result);
      const consecutiveDrift =
        result.status === "contract_drift"
          ? (row.consecutiveDrift ?? 0) + 1
          : 0;
      const quarantined = consecutiveDrift >= 2;
      let incident = row.incident;
      if (
        quarantined ||
        (!incident &&
          (result.status === "anomaly" || result.status === "assertion_failed"))
      )
        incident = {
          triggerId: key("recipe-incident", row.id, randomUUID()),
          ...(diagnoses ? { openingDiagnoses: diagnoses } : {}),
        };
      const summary = JSON.stringify({
        ...row.recipe,
        ...result,
        consecutiveDrift,
        quarantined,
        triggerId: incident?.triggerId,
        ticketId: incident?.ticketId,
      });
      const completed = {
        ...row,
        lastInspection: result,
        ...capacity,
        incident,
        dispatching: false,
        consecutiveDrift,
        quarantined,
        ...(quarantined ? { enabled: false, nextRunAt: undefined } : {}),
      };
      await options.audit
        ?.append({
          method: "schedule.inspect",
          subjectId: row.id,
          source: "schedule",
          summary,
          parameterHash: hashParameters(row.recipe),
          responseBytes: Buffer.byteLength(summary),
          result: result.status === "passed" ? "ok" : "error",
          budgetConsumed: 0,
          redactionFired: false,
        })
        .catch(() => {
          completed.lastError = "Could not append inspection audit.";
        });
      return completed;
    },
    async syncIncident(row: RecipeSchedule): Promise<RecipeSchedule> {
      const { lastInspection, lastRunAt } = row;
      const incident = pendingIncidentUpdate(row);
      if (!incident || !lastInspection || !lastRunAt) return row;
      let diagnoses: IncidentDiagnoses | undefined = incident.openingDiagnoses;
      const recovering = lastInspection.status === "passed";
      const first = lastInspection.findings[0];
      const reason = first?.reason;
      if (
        first &&
        (reason === "low_space" ||
          reason === "errored" ||
          reason === "no_progress")
      ) {
        diagnoses = {
          diagnosis: {
            resource: first.resource,
            code: reason,
            restartSuggested: false,
          },
        };
      }
      let ticketId = incident.ticketId;
      const thread = "schedule:" + row.id;
      const trigger: Trigger = {
        id: recovering
          ? key("recipe-recovery", incident.triggerId)
          : incident.triggerId,
        source: "schedule",
        kind: recovering ? "recovered" : lastInspection.status,
        human: false,
        at: lastRunAt,
        threads: [thread],
        payload: {
          scheduleId: row.id,
          recipe: row.recipe,
          ...(recovering ? { recoveredTriggerId: incident.triggerId } : {}),
          ...lastInspection,
          ...diagnoses,
          consecutiveDrift: row.consecutiveDrift,
        },
      };
      const attach = (id: string) =>
        options.tickets.attachToTicket({
          ticketId: id,
          triggers: [trigger],
          attachedAt: trigger.at,
        });
      try {
        const lastError = incident.retryAt ? undefined : row.lastError;
        if (recovering) {
          const attached = ticketId && (await attach(ticketId));
          return {
            ...row,
            incident: undefined,
            lastError: attached
              ? lastError
              : "Original inspection Ticket unavailable.",
          };
        }
        const title = row.quarantined
          ? "Inspection quarantined. Review the changed provider contract."
          : trigger.kind === "assertion_failed"
            ? "Scheduled inspection found fewer resources than expected."
            : "Scheduled inspection detected an anomaly.";
        if (!ticketId) {
          const ticket = await options.tickets.recordDirect({
            thread,
            triggerId: trigger.id,
            kind: trigger.kind,
            at: trigger.at,
            idempotencyKey: trigger.id,
            title,
            requester: trigger.source,
            triggers: [trigger],
          });
          const attached = await attach(ticket.id);
          if (!attached) throw new Error("Inspection Ticket unavailable");
          ticketId = ticket.id;
        }
        await options.onRecipeIncident?.({
          id: "recipe-" + trigger.id,
          category: "attention",
          priority: "normal",
          title: "Thebe",
          body: title,
          ticketId,
          createdAt: trigger.at,
        });
        return {
          ...row,
          incident: { triggerId: trigger.id, ticketId },
          lastError,
        };
      } catch {
        return {
          ...row,
          incident: {
            triggerId: incident.triggerId,
            ...(!ticketId && incident.openingDiagnoses
              ? { openingDiagnoses: incident.openingDiagnoses }
              : {}),
            ticketId,
            retryAt: new Date(options.now().getTime() + 60_000).toISOString(),
          },
          lastError: recovering
            ? "Inspection recovery pending."
            : "Inspection escalation pending.",
        };
      }
    },
  };
}

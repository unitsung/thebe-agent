import { randomUUID } from "node:crypto";
import type { ActivityStore } from "../../activity/store.ts";
import {
  hasRestartRecommendation,
  type ActivityRecord,
} from "../../activity/types.ts";
import { DIAGNOSIS_ACTION_ID } from "../../capabilities/diagnosis/types.ts";
import type { DiagnosisApi } from "../../capabilities/diagnosis/service.ts";
import { inspectContainers } from "../../capabilities/inspections/containers.ts";
import { httpError } from "../../types.ts";
import { key } from "../tickets/helpers.ts";
import type { TicketStore } from "../tickets/store.ts";
import { inspectionIncidents, restartSummary } from "./incident-history.ts";
import { bindInspection, type InspectionProviders } from "./recipe-check.ts";
import type { RecipeSchedule } from "./recipe-schema.ts";

function stale() {
  return httpError(
    409,
    "Recheck the incident before requesting a restart",
    "incident_changed"
  );
}
function unavailable() {
  return httpError(
    503,
    "Inspection restart approval unavailable",
    "approval_unavailable"
  );
}

export function createIncidentRestarts(
  options: InspectionProviders & {
    tickets: Pick<TicketStore, "get">;
    activity: ActivityStore;
    preview: DiagnosisApi["preview"];
    checkWritable: () => void;
  }
) {
  async function verify(
    row: RecipeSchedule,
    ticketId: string,
    fingerprint: string | undefined,
    start: boolean,
    signal: AbortSignal
  ) {
    const { recipe } = row;
    if (
      recipe.capability !== "container_list" ||
      !(start
        ? options.provider.startContainer
        : options.provider.restartContainer) ||
      row.quarantined ||
      row.incident?.ticketId !== ticketId ||
      row.incident.retryAt ||
      row.lastInspection?.status !== "anomaly" ||
      !bindInspection(options, recipe)
    )
      return;
    const ticket = await options.tickets.get(ticketId);
    if (!ticket) return;
    const incident = inspectionIncidents(row, [ticket]).items[0];
    const initial = fingerprint
      ? [incident?.diagnosis, ...(incident?.additionalDiagnoses ?? [])].find(
          (item) => item?.resource === fingerprint
        )
      : incident?.diagnosis;
    if (
      incident?.state !== "active" ||
      !initial?.restartSuggested ||
      (start && initial.code !== "container_exited")
    )
      return;
    const containers = inspectContainers(
      await options.provider.listContainers({ inspection: true }),
      "anomalies"
    );
    signal.throwIfAborted();
    const target = containers.rows.find(
      (item) =>
        key("recipe-resource", recipe.instanceId, item.id) === initial.resource
    );
    if (
      !target ||
      (start && target.state !== "exited") ||
      (target.state === "running" && target.health !== "unhealthy")
    )
      return;
    const result = await options.preview(
      {
        resource: {
          kind: "container",
          provider: "unknown",
          instanceId: recipe.instanceId,
          id: target.id,
          name: target.name,
        },
      },
      { includeHost: false, signal }
    );
    if (
      !result.observations.some((o) => o.kind === "state") ||
      result.observations.some((o) => o.kind === "error") ||
      !hasRestartRecommendation(result) ||
      result.diagnosis.code !== initial.code ||
      !bindInspection(options, recipe)
    )
      return;
    return result;
  }

  async function current(
    row: RecipeSchedule,
    ticketId: string,
    fingerprint: string | undefined,
    start: boolean
  ) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        verify(row, ticketId, fingerprint, start, controller.signal),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(unavailable()), 5000);
        }),
      ]);
    } catch {
      throw unavailable();
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  return {
    async request(
      row: RecipeSchedule,
      ticketId: string,
      fingerprint?: string,
      start = false
    ) {
      if (row.incident?.ticketId !== ticketId) throw stale();
      const ticket = await options.tickets.get(ticketId);
      const selected =
        fingerprint ??
        (ticket &&
          inspectionIncidents(row, [ticket]).items[0]?.diagnosis?.resource);
      if (!selected) throw stale();
      const prior = (await options.activity.list()).find(
        (item) =>
          item.inspectionTicketId === ticketId &&
          key("recipe-resource", row.recipe.instanceId, item.resource.id) ===
            selected
      );
      if (prior) {
        if ((prior.actionId === "container_start") !== start) throw stale();
        const existing = restartSummary(prior);
        if (!existing) throw unavailable();
        return existing;
      }
      const preview = await current(row, ticketId, selected, start);
      if (!preview) throw stale();
      options.checkWritable();
      const record = await options.activity
        .upsertFromDiagnosis(
          {
            runId: "inspection-" + randomUUID(),
            actionId: DIAGNOSIS_ACTION_ID,
            status: "completed",
            resource: preview.resource,
            diagnosis: preview.diagnosis,
            observations: preview.observations.filter(
              (o) => o.kind === "state" || o.kind === "health"
            ),
            recommendations: preview.recommendations,
            technicalDetails: { evidence: [], toolTranscript: [] },
          },
          ticketId,
          start ? "container_start" : "container_restart"
        )
        .catch(() => {
          throw unavailable();
        });
      if (!record) throw stale();
      const summary = restartSummary(record);
      if (!summary) throw unavailable();
      return summary;
    },
    async validate(row: RecipeSchedule, record: ActivityRecord) {
      if (!record.inspectionTicketId) return false;
      const preview = await current(
        row,
        record.inspectionTicketId,
        key("recipe-resource", row.recipe.instanceId, record.resource.id),
        record.actionId === "container_start"
      );
      options.checkWritable();
      return (
        preview?.resource.id === record.resource.id &&
        (await options.activity.get(record.id))?.status === "pending"
      );
    },
    async withdraw(ticketId: string) {
      await options.activity.closeInspection(ticketId);
    },
  };
}

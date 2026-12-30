import {
  incident,
  incidentRestart,
  resource,
  limit,
  type InspectionIncident,
} from "./incident-schema.ts";
import type { ActivityRecord } from "../../activity/types.ts";
import type { Ticket, TicketInput } from "../tickets/types.ts";
import { key } from "../tickets/helpers.ts";
import { incidentDiagnosis, type RecipeSchedule } from "./recipe-schema.ts";

export function restartSummary(record: ActivityRecord) {
  return incidentRestart.safeParse({
    approvalId: record.id,
    ...(record.actionId === "container_start" ? { operation: "start" } : {}),
    status: record.action?.outcomeUncertain ? "unknown" : record.status,
  }).data;
}

export function inspectionIncidents(
  schedule: RecipeSchedule,
  tickets: readonly Ticket[],
  activity: readonly ActivityRecord[] = []
) {
  const belongs = (input: TicketInput) =>
    input.source === "schedule" &&
    input.thread === "schedule:" + schedule.id &&
    input.payload?.scheduleId === schedule.id;
  const items: InspectionIncident[] = [];
  for (const ticket of tickets) {
    if (ticket.mandate.requester !== "schedule") continue;
    const opening = ticket.inputs.find(
      (input) =>
        belongs(input) &&
        ticket.origins.some(
          (origin) =>
            origin.source === "schedule" && origin.triggerId === input.triggerId
        )
    );
    if (!opening || opening.kind !== opening.payload?.status) continue;
    const recovery = ticket.inputs.find(
      (input) =>
        belongs(input) &&
        input.seq > opening.seq &&
        input.kind === "recovered" &&
        input.payload?.recoveredTriggerId === opening.triggerId &&
        input.payload.status === "passed" &&
        input.payload.anomalies === 0
    );
    const active =
      schedule.incident?.triggerId === opening.triggerId &&
      schedule.incident.ticketId === ticket.id;
    const row = incident.safeParse({
      ticketId: ticket.id,
      openedAt: opening.at,
      kind: opening.kind,
      state: recovery ? "recovered" : active ? "active" : "unverified",
      recoveredAt: recovery?.at,
      checked: opening.payload.checked,
      anomalies: opening.payload.anomalies,
      diagnosis: opening.payload.diagnosis,
      additionalDiagnoses: opening.payload.additionalDiagnoses,
    });
    if (!row.success) continue;
    const item = row.data;
    for (const record of activity) {
      if (record.inspectionTicketId !== ticket.id) continue;
      const id = key(
        "recipe-resource",
        schedule.recipe.instanceId,
        record.resource.id
      );
      const summary = restartSummary(record);
      if (!summary) continue;
      if (id === item.diagnosis?.resource) item.restart = summary;
      else if (item.additionalDiagnoses?.some((d) => d.resource === id)) {
        (item.additionalRepairs ??= []).push({ ...summary, resource: id });
      }
    }
    items.push(item);
  }
  items.sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  const visible = items.slice(0, limit);
  for (const item of visible) {
    const hypothesis = inferCause(item, tickets);
    if (hypothesis) item.hypothesis = hypothesis;
  }
  return { items: visible };
}

function inferCause(
  item: InspectionIncident,
  tickets: readonly Ticket[]
): InspectionIncident["hypothesis"] {
  const findings = new Map(
    [item.diagnosis, ...(item.additionalDiagnoses ?? [])].flatMap((d) =>
      d ? [[d.resource, d.code] as const] : []
    )
  );
  const codes = [...findings.values()];
  for (const [code, cause] of [
    ["oom_killed", "memory_pressure"],
    ["disk_full", "storage_pressure"],
    ["low_space", "storage_pressure"],
    ["container_unhealthy", "shared_dependency"],
    ["container_exited", "simultaneous_exits"],
  ] as const) {
    const resources = codes.filter((c) => c === code).length;
    if (resources >= 2) return { cause, resources };
  }
  if (
    !codes.some(
      (c) => c === "disk_full" || c === "errored" || c === "no_progress"
    )
  )
    return;
  let closest = 15 * 60 * 1000;
  let match: string | undefined;
  for (const ticket of tickets) {
    if (
      ticket.id === item.ticketId ||
      !resource.safeParse(ticket.id).success ||
      ticket.mandate.requester !== "schedule"
    )
      continue;
    for (const input of ticket.inputs) {
      const gap = Math.abs(Date.parse(input.at) - Date.parse(item.openedAt));
      if (
        !Number.isFinite(gap) ||
        gap > closest ||
        input.source !== "schedule" ||
        input.kind !== "anomaly" ||
        input.payload?.status !== "anomaly" ||
        input.thread !== "schedule:" + input.payload.scheduleId ||
        !ticket.origins.some(
          (o) => o.source === "schedule" && o.triggerId === input.triggerId
        )
      )
        continue;
      const recipe = input.payload.recipe;
      if (
        !recipe ||
        typeof recipe !== "object" ||
        !("capability" in recipe) ||
        recipe.capability !== "storage_space"
      )
        continue;
      const d = incidentDiagnosis.safeParse(input.payload.diagnosis).data;
      if (d?.code !== "low_space" || findings.has(d.resource)) continue;
      closest = gap;
      match = ticket.id;
    }
  }
  if (match)
    return {
      cause: "storage_pressure",
      resources:
        1 +
        codes.filter(
          (c) => c === "disk_full" || c === "errored" || c === "no_progress"
        ).length,
      relatedTicketId: match,
    };
}

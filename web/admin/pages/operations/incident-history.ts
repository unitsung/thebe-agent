import type { InspectionIncident } from "../../../../src/agent/orchestration/schedules/incident-schema.ts";
import { pathName, type AdminApi } from "../../shared/types.ts";

const guidance = {
  container_dead: "The container is dead. Check runtime events and storage.",
  container_restarting:
    "The container is restarting. Check its exit code and restart policy.",
  container_exited:
    "The container exited. Review its exit code and recent logs.",
  oom_killed:
    "Logs suggest memory pressure. Check memory limits and host usage.",
  disk_full:
    "Logs suggest a disk space problem. Check free space on mounted volumes.",
  container_unhealthy:
    "The health check failed. Review probe output and dependencies.",
  container_paused: "The container is paused. Check for planned maintenance.",
  running_with_errors:
    "The container is running with errors. Review recent logs.",
  low_space: "Free space is low. Check disk usage and the recovery threshold.",
  errored: "The download failed. Review the error in the download client.",
  no_progress:
    "The download has stalled. Check the source and network connection.",
} satisfies Record<
  NonNullable<InspectionIncident["diagnosis"]>["code"],
  string
>;

export function diagnosticAdvice(code: string) {
  return Object.hasOwn(guidance, code)
    ? guidance[code as keyof typeof guidance]
    : undefined;
}

type Restart = NonNullable<InspectionIncident["restart"]>;

export const restartStatus = {
  unknown: "Outcome unknown. Check the container before taking further action.",
  pending: "Awaiting device approval",
  succeeded: "Restart succeeded",
  rejected: "Restart declined",
  failed: "Restart failed",
  provider_unavailable: "Container service unavailable",
  verification_failed: "Restart verification failed",
} satisfies Record<Restart["status"], string>;

export const startStatus = {
  ...restartStatus,
  succeeded: "Start succeeded",
  rejected: "Start declined",
  failed: "Start failed",
  verification_failed: "Start verification failed",
};
export const possibleCause = {
  memory_pressure:
    "Possible memory pressure. Check host memory and container limits.",
  storage_pressure:
    "Possible storage pressure. Check whether affected services share a volume.",
  shared_dependency:
    "Multiple health probes failed. Check shared dependencies.",
  simultaneous_exits:
    "Several containers exited together. Check runtime events and maintenance.",
};
function validRestart(value: unknown): value is Restart {
  return (
    typeof value === "object" &&
    value !== null &&
    (!("operation" in value) || value.operation === "start") &&
    "approvalId" in value &&
    typeof value.approvalId === "string" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
      value.approvalId
    ) &&
    "status" in value &&
    typeof value.status === "string" &&
    Object.hasOwn(restartStatus, value.status)
  );
}

function validDiagnosis(value: unknown) {
  return (
    typeof value === "object" &&
    value !== null &&
    "resource" in value &&
    typeof value.resource === "string" &&
    /^[a-f0-9]{32}$/.test(value.resource) &&
    "code" in value &&
    typeof value.code === "string" &&
    "restartSuggested" in value &&
    typeof value.restartSuggested === "boolean"
  );
}

export function canRequestRestart(
  item: InspectionIncident,
  activeTicketId?: string,
  diagnosis = item.diagnosis
) {
  return (
    item.state === "active" &&
    item.ticketId === activeTicketId &&
    diagnosis?.restartSuggested === true &&
    !!diagnosticAdvice(diagnosis.code) &&
    (item.diagnosis?.resource === diagnosis.resource
      ? !item.restart
      : !item.additionalRepairs?.some((r) => r.resource === diagnosis.resource))
  );
}

export async function requestRestartApproval(
  api: AdminApi,
  id: string,
  ticketId: string,
  resource?: string,
  start = false
) {
  const result = await api(
    "/v1/schedules/" +
      pathName(id) +
      "/incidents/" +
      pathName(ticketId) +
      (start ? "/request-start" : "/request-restart"),
    "POST",
    resource ? { resource } : {}
  );
  if (!validRestart(result)) throw new Error("Invalid restart request");
  return result;
}

export async function readIncidents(
  api: AdminApi,
  id: string
): Promise<InspectionIncident[]> {
  const { items } = await api("/v1/schedules/" + pathName(id) + "/incidents");
  if (
    !Array.isArray(items) ||
    !items.every(
      (item) =>
        typeof item?.ticketId === "string" &&
        /^[a-f0-9]{32}$/.test(item.ticketId) &&
        typeof item.openedAt === "string" &&
        Number.isFinite(Date.parse(item.openedAt)) &&
        ["active", "recovered", "unverified"].includes(item.state) &&
        (item.state !== "recovered" ||
          (typeof item.recoveredAt === "string" &&
            Number.isFinite(Date.parse(item.recoveredAt)))) &&
        (item.diagnosis === undefined || validDiagnosis(item.diagnosis)) &&
        (item.additionalDiagnoses === undefined ||
          (Array.isArray(item.additionalDiagnoses) &&
            item.additionalDiagnoses.length <= 2 &&
            item.additionalDiagnoses.every(validDiagnosis))) &&
        (item.restart === undefined || validRestart(item.restart)) &&
        (item.additionalRepairs === undefined ||
          (Array.isArray(item.additionalRepairs) &&
            item.additionalRepairs.length <= 2 &&
            item.additionalRepairs.every(
              (r: unknown) =>
                validRestart(r) &&
                "resource" in r &&
                typeof r.resource === "string" &&
                /^[a-f0-9]{32}$/.test(r.resource)
            ))) &&
        (item.hypothesis === undefined ||
          (typeof item.hypothesis?.cause === "string" &&
            Object.hasOwn(possibleCause, item.hypothesis.cause) &&
            Number.isSafeInteger(item.hypothesis.resources) &&
            item.hypothesis.resources >= 2 &&
            (item.hypothesis.relatedTicketId === undefined ||
              (typeof item.hypothesis.relatedTicketId === "string" &&
                /^[a-f0-9]{32}$/.test(item.hypothesis.relatedTicketId))))) &&
        Number.isSafeInteger(item.checked) &&
        Number.isSafeInteger(item.anomalies)
    )
  )
    throw new Error("Invalid incident history");
  return items;
}

export function recoveryStatus(item?: InspectionIncident) {
  if (item?.state === "recovered") return "Recovery confirmed";
  if (item?.state === "active") return "Incident still active";
  return "Recovery unverified";
}

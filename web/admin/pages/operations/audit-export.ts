import type { AuditRecord as CoreAuditRecord } from "../../../../src/agent/security/audit-log.ts";
import type { AgentArtifact } from "../../../../src/agent/activity/artifacts/types.ts";
import type { Json } from "../../shared/types.ts";
import { csv } from "../../shared/csv.ts";
import { auditPath, type AuditFilters } from "./operations-input.ts";
import { localIso } from "../../shared/format.ts";

type AuditRecord = Pick<CoreAuditRecord, "id" | "timestamp" | "method"> &
  Partial<CoreAuditRecord>;
export type AuditPage = { entries: AuditRecord[]; nextCursor?: string };

export type LogFilters = AuditFilters & { sessionId: string; runId: string };
export const blankFilters: LogFilters = {
  identity: "",
  method: "",
  result: "",
  sessionId: "",
  runId: "",
};

export function logPath(
  filters: LogFilters,
  receipts: boolean,
  cursor?: string,
  limit = 25
) {
  const session = filters.sessionId.trim();
  if (receipts) {
    const params = new URLSearchParams({
      kind: "operation_receipt",
      limit: "100",
    });
    if (session) params.set("sessionId", session);
    if (filters.runId.trim()) params.set("runId", filters.runId.trim());
    return "/v1/artifacts?" + params;
  }
  return (
    auditPath(filters, cursor, limit) +
    (session ? "&sessionId=" + encodeURIComponent(session) : "")
  );
}

function object(value: unknown): value is Json {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function optionalText(row: Json, keys: string[]) {
  return keys.every((k) => row[k] === undefined || typeof row[k] === "string");
}

export function auditRecords(
  data: Json,
  cursors: string[],
  filters: LogFilters,
  limit = 25
): AuditPage {
  const { entries, nextCursor } = data;
  if (
    !Array.isArray(entries) ||
    entries.length > limit ||
    !entries.every(
      (row): row is AuditRecord =>
        object(row) &&
        typeof row.id === "string" &&
        !!row.id &&
        typeof row.method === "string" &&
        typeof row.timestamp === "string" &&
        optionalText(row, [
          "summary",
          "identity",
          "source",
          "sessionId",
          "subjectId",
          "parameterHash",
          "version",
        ]) &&
        [row.durationMs, row.responseBytes, row.budgetConsumed].every(
          (n) => n === undefined || Number.isFinite(n)
        ) &&
        (row.redactionFired === undefined ||
          typeof row.redactionFired === "boolean") &&
        (row.result === undefined ||
          (typeof row.result === "string" &&
            ["ok", "error", "denied"].includes(row.result))) &&
        (["sessionId", "identity", "method", "result"] as const).every(
          (key) => !filters[key].trim() || filters[key].trim() === row[key]
        )
    ) ||
    (nextCursor !== undefined &&
      (typeof nextCursor !== "string" ||
        !nextCursor ||
        cursors.includes(nextCursor) ||
        !entries.length))
  )
    throw Error("Invalid audit page");
  return { entries, nextCursor };
}

function receipt(value: unknown): value is AgentArtifact {
  return (
    object(value) &&
    value.kind === "operation_receipt" &&
    typeof value.artifactId === "string" &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(value.artifactId) &&
    typeof value.title === "string" &&
    typeof value.contentType === "string" &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    Number.isSafeInteger(value.sizeBytes) &&
    optionalText(value, ["runId", "sessionId"]) &&
    (value.resource === undefined ||
      (object(value.resource) &&
        typeof value.resource.kind === "string" &&
        typeof value.resource.id === "string"))
  );
}

export function operationRecords(
  data: Json,
  filters: LogFilters
): AgentArtifact[] {
  const rows = data.artifacts;
  if (
    !Array.isArray(rows) ||
    rows.length > 100 ||
    !rows.every(receipt) ||
    new Set(rows.map((r) => r.artifactId)).size !== rows.length ||
    rows.some(
      (r) =>
        (filters.sessionId.trim() &&
          r.sessionId !== filters.sessionId.trim()) ||
        (filters.runId.trim() && r.runId !== filters.runId.trim())
    )
  )
    throw Error("Invalid receipt list");
  return rows;
}

export function receiptFields(data: Json, entry: AgentArtifact) {
  if (
    !receipt(data.artifact) ||
    data.artifact.artifactId !== entry.artifactId ||
    data.artifact.runId !== entry.runId ||
    data.artifact.sessionId !== entry.sessionId ||
    data.artifact.updatedAt !== entry.updatedAt ||
    typeof data.content !== "string" ||
    data.content.length > 512 * 1024
  )
    throw Error("Invalid receipt");
  const raw: unknown = JSON.parse(data.content);
  if (!object(raw)) throw Error("Invalid receipt");
  const action = object(raw.action) ? raw.action : undefined;
  const approval = object(raw.approval) ? raw.approval : undefined;
  const verification = object(raw.verification) ? raw.verification : undefined;
  const status = action?.status ?? raw.status;
  if (typeof status !== "string") throw Error("Unsupported receipt");
  const approved = approval?.approved;
  return {
    status: action?.outcomeUncertain === true ? "unknown" : status,
    approved: typeof approved === "boolean" ? approved : undefined,
    verification:
      typeof verification?.status === "string"
        ? verification.status
        : undefined,
    verified: typeof raw.verified === "boolean" ? raw.verified : undefined,
    queueVerified:
      typeof raw.queueVerified === "boolean" ? raw.queueVerified : undefined,
    filesVerified:
      typeof raw.filesVerified === "boolean" ? raw.filesVerified : undefined,
    finishedAt:
      typeof action?.finishedAt === "string" ? action.finishedAt : undefined,
  };
}

// Only metadata belongs in the spreadsheet. Summaries and receipt bodies stay in the detail view.
export function auditCsv(rows: AuditRecord[]) {
  return csv([
    [
      "timestamp",
      "method",
      "result",
      "durationMs",
      "identity",
      "source",
      "sessionId",
      "subjectId",
      "eventId",
      "responseBytes",
      "redactionFired",
    ],
    ...rows.map((r) => [
      localIso(r.timestamp),
      r.method,
      r.result ?? "",
      r.durationMs ?? "",
      r.identity ?? "",
      r.source ?? "",
      r.sessionId ?? "",
      r.subjectId ?? "",
      r.id,
      r.responseBytes ?? "",
      String(r.redactionFired ?? ""),
    ]),
  ]);
}

export function receiptCsv(rows: AgentArtifact[]) {
  return csv([
    [
      "createdAt",
      "artifactId",
      "sessionId",
      "runId",
      "resourceKind",
      "resourceId",
      "sizeBytes",
    ],
    ...rows.map((r) => [
      localIso(r.createdAt),
      r.artifactId,
      r.sessionId ?? "",
      r.runId ?? "",
      r.resource?.kind ?? "",
      r.resource?.id ?? "",
      r.sizeBytes,
    ]),
  ]);
}

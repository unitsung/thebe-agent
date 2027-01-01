import type { AdminApi, Json } from "../../shared/types.ts";
import { AdminApiError } from "../../shared/api.ts";
import type { Decision } from "../../../../src/agent/events/eval/types.ts";
import type { ActivityRecord } from "../../../../src/agent/activity/types.ts";
import type { McpApprovalView } from "../../../../src/agent/control/mcp-approvals.ts";
type ActivityFeedItem = { type: string; id: string; approval: ActivityRecord };
type ProductPendingPermission = {
  id: string;
  requestedAt: string;
  toolName: string;
  risk?: string;
  sessionId?: string;
  argsSummary?: string;
  reason?: string;
};
type CandidateView = Pick<
  Decision,
  "id" | "intent" | "reason" | "decidedAt" | "acceptedTicketId"
> & { candidate: boolean; dismissed: boolean; attachedTicketId?: string };
type TicketTaskView = {
  ticket: { id: string; createdAt: string; title: string };
  stage: string;
  execution?: { updatedAt?: string };
  pendingPermissions?: { id: string }[];
};
const sources = {
  activity: [
    "/v1/activity?group=needs_approval&source=approval&limit=100",
    "items",
  ],
  permissions: ["/v1/permissions", "permissions"],
  "mcp-approvals": ["/v1/mcp-approvals", "approvals"],
  decisions: ["/v1/decisions?candidateOnly=true&limit=200", "decisions"],
  tickets: ["/v1/tickets?view=execution", "tickets"],
} as const;
export type Source = keyof typeof sources;
export type Pending = {
  source: Source;
  id: string;
  at: string;
  target: string;
  risk: string;
  related: string[];
  summary?: string;
  sessionId?: string;
  expiresAt?: string;
  caller?: string;
  hasArgs?: boolean;
  action?: Pick<
    ActivityRecord,
    "resource" | "actionId" | "diagnosisRunId" | "idempotencyKey"
  >;
};
function project(source: Source, value: unknown): Pending | undefined {
  const item = (
    id: string,
    at: string,
    target: string,
    risk: string,
    related: string[] = []
  ): Pending => ({ source, id, at, target, risk, related });
  switch (source) {
    case "activity": {
      const row = value as ActivityFeedItem;
      if (row.type !== "approval" || row.approval.status !== "pending") return;
      const { resource, createdAt } = row.approval;
      const {
        actionId,
        idempotencyKey,
        diagnosisRunId,
        summary,
        inspectionClosed,
      } = row.approval;
      if (inspectionClosed) return;
      const {
        id,
        kind,
        name,
        instanceId,
        provider,
        environmentId,
        endpointId,
      } = resource;
      return {
        ...item(
          row.id,
          createdAt,
          name || kind,
          actionId === "container_start"
            ? "Start"
            : actionId === "container_restart"
              ? "Restart"
              : "Review required"
        ),
        summary,
        action: {
          actionId,
          idempotencyKey,
          diagnosisRunId,
          resource: {
            id,
            kind,
            name,
            instanceId,
            provider,
            environmentId,
            endpointId,
          },
        },
      };
    }
    case "permissions": {
      const p = value as ProductPendingPermission;
      return {
        ...item(
          p.id,
          p.requestedAt,
          p.toolName,
          p.risk === "high" ? "High risk" : "Permission"
        ),
        sessionId: p.sessionId,
        hasArgs: !!p.argsSummary?.trim(),
        summary: [p.reason, p.argsSummary].filter(Boolean).join("\n"),
      };
    }
    case "mcp-approvals": {
      const m = value as McpApprovalView;
      if (m.status !== "pending" || !(Date.parse(m.expiresAt) > Date.now()))
        return;
      return {
        ...item(
          m.id,
          m.createdAt,
          m.tool,
          m.caller?.irreversible ? "High risk" : "Write"
        ),
        caller: m.caller?.name,
        expiresAt: m.expiresAt,
        hasArgs: !!m.argsSummary?.trim(),
        summary: [m.detailSummary, m.argsSummary].filter(Boolean).join("\n"),
      };
    }
    case "decisions": {
      const d = value as CandidateView;
      if (
        !d.candidate ||
        d.dismissed ||
        d.acceptedTicketId ||
        d.attachedTicketId
      )
        return;
      return {
        ...item(d.id, d.decidedAt, d.intent || "Decision", "Review required"),
        summary: d.reason,
      };
    }
    case "tickets": {
      const task = value as TicketTaskView;
      if (
        !["unassigned", "attention", "blocked", "failed"].includes(task.stage)
      )
        return;
      const ticket = task.ticket;
      return item(
        ticket.id,
        task.execution?.updatedAt ?? ticket.createdAt,
        ticket.title,
        task.stage,
        (task.pendingPermissions ?? []).map((p) => "permissions/" + p.id)
      );
    }
  }
}
function validId(id: string) {
  return (
    typeof id === "string" &&
    !!id.trim() &&
    ![".", ".."].includes(id) &&
    !/[\\/]/.test(id)
  );
}
export const pendingKey = (p: Pending) => p.source + "/" + p.id;
export const detailPath = (p: Pending) =>
  "/v1/" +
  p.source +
  "/" +
  encodeURIComponent(p.id) +
  (p.source === "tickets" ? "/execution" : "");

export async function loadPending(api: AdminApi) {
  const failed: Source[] = [];
  const truncated: Source[] = [];
  const groups = await Promise.all(
    (Object.keys(sources) as Source[]).map(async (source) => {
      const [path, key] = sources[source];
      try {
        const records: Pending[] = [];
        let url: string | undefined = path;
        const seen = new Set<string>();
        while (url) {
          const page: Json = await readPage(api, url);
          const values = page[key];
          if (!Array.isArray(values)) throw new Error();
          for (const value of values) {
            const record = project(source, value);
            if (
              record &&
              validId(record.id) &&
              typeof record.target === "string" &&
              typeof record.at === "string"
            )
              records.push(record);
          }
          const cursor: unknown = page.nextCursor;
          if (source === "decisions" && values.length >= 200)
            truncated.push(source);
          if (source !== "activity" || typeof cursor !== "string" || !cursor)
            break;
          if (seen.has(cursor) || seen.size >= 19) {
            truncated.push(source);
            break;
          }
          seen.add(cursor);
          url = path + "&cursor=" + encodeURIComponent(cursor);
        }
        return records;
      } catch (error) {
        if (!(
          error instanceof AdminApiError && [401, 403].includes(error.status)
        ))
          failed.push(source);
        return [];
      }
    })
  );
  const all = new Map(groups.flat().map((row) => [pendingKey(row), row]));
  for (const row of all.values()) {
    row.related = row.related.filter((key) => all.has(key));
    if (row.source === "tickets") {
      for (const key of row.related)
        all.get(key)?.related.push(pendingKey(row));
    }
  }
  return {
    rows: [...all.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
    failed,
    truncated,
  };
}

export async function readPending(api: AdminApi, row: Pending) {
  try {
    if (!validId(row.id)) return;
    const result = await readPage(api, detailPath(row));
    const current = project(row.source, result);
    return current && current.id === row.id ? current : undefined;
  } catch (e) {
    if (e instanceof AdminApiError && [403, 404].includes(e.status)) return;
    throw e;
  }
}

async function readPage(api: AdminApi, path: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      api(path),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Source timeout")), 8000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

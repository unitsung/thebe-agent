import type { AdminApi, Json } from "../../shared/types.ts";
import { AdminApiError } from "../../shared/api.ts";
import type { Decision } from "../../../../src/agent/events/eval/types.ts";
type ActivityFeedItem = {
  type: string;
  id: string;
  approval: {
    status: string;
    resource: { name?: string; kind: string };
    createdAt: string;
  };
};
type ProductPendingPermission = {
  id: string;
  requestedAt: string;
  toolName: string;
  risk?: string;
};
type McpApprovalView = {
  id: string;
  status: string;
  expiresAt: string;
  createdAt: string;
  tool: string;
};
type CandidateView = Pick<
  Decision,
  "id" | "intent" | "decidedAt" | "acceptedTicketId"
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
      return item(row.id, createdAt, resource.name || resource.kind, "Restart");
    }
    case "permissions": {
      const p = value as ProductPendingPermission;
      return item(
        p.id,
        p.requestedAt,
        p.toolName,
        p.risk === "high" ? "High risk" : "Permission"
      );
    }
    case "mcp-approvals": {
      const m = value as McpApprovalView;
      if (m.status !== "pending" || Date.parse(m.expiresAt) <= Date.now())
        return;
      return item(m.id, m.createdAt, m.tool, "Write");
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
      return item(d.id, d.decidedAt, d.intent || "Decision", "Review required");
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
              typeof record.id === "string" &&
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

import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomicSync } from "../../atomic-write.ts";
import { hashParameters } from "../security/audit/audit-log.ts";
import { summarizeArgs } from "../security/redaction.ts";

/**
 * Durable intents for writes an external agent asked for over `/mcp` while the host requires a
 * person to approve them (`THEBE_MCP_WRITES=approval`).
 *
 * A record binds the caller, the tool and the exact arguments. The transition out of `pending` is
 * made synchronously in memory, so two concurrent decisions cannot both dispatch. A record that was
 * `executing` when Core stopped becomes `unknown`: the external state must be checked before anyone
 * retries it.
 */
export const MCP_APPROVAL_STATUSES = [
  "pending",
  "executing",
  "succeeded",
  "failed",
  "unknown",
  "denied",
  "expired",
] as const;
export type McpApprovalStatus = (typeof MCP_APPROVAL_STATUSES)[number];

export const DEFAULT_MCP_APPROVAL_TTL_MS = 10 * 60_000;
export const MAX_PENDING_MCP_APPROVALS = 64;
const MAX_STORED = 200;
const ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export type McpApprovalCaller = {
  name?: string;
  /** Private credential identifier for approval-time validation. */
  fingerprint?: string;
  /** Exact scoped-token grants when the caller is scope-limited. */
  scopes?: readonly string[];
  writes: boolean;
  irreversible: boolean;
};

export type McpApprovalRecord = {
  id: string;
  tool: string;
  argsHash: string;
  /** The exact arguments to dispatch. Stored 0600 beside the other agent state, never listed. */
  args: unknown;
  caller: McpApprovalCaller;
  /** What the call will do when it is not obvious from its arguments, e.g. a confirm token's preview. */
  detail?: unknown;
  status: McpApprovalStatus;
  createdAt: string;
  expiresAt: string;
  decidedAt?: string;
  decidedBy?: string;
  result?: { text: string; isError: boolean };
  error?: string;
  /** The requesting agent has read the final outcome; an identical call is then a new request. */
  delivered?: boolean;
};

/** What the approval surface and audit log may see: secrets and raw arguments stay hidden. */
export type McpApprovalView = Pick<
  McpApprovalRecord,
  | "id"
  | "tool"
  | "status"
  | "createdAt"
  | "expiresAt"
  | "decidedAt"
  | "decidedBy"
> & {
  caller: Pick<McpApprovalCaller, "name" | "writes" | "irreversible">;
  argsSummary: string;
  detailSummary?: string;
};

export function toMcpApprovalView(record: McpApprovalRecord): McpApprovalView {
  const {
    id,
    tool,
    status,
    createdAt,
    expiresAt,
    decidedAt,
    decidedBy,
    args,
    caller,
    detail,
  } = record;
  return {
    id,
    tool,
    status,
    createdAt,
    expiresAt,
    decidedAt,
    decidedBy,
    caller: {
      ...(caller.name === undefined ? {} : { name: caller.name }),
      writes: caller.writes,
      irreversible: caller.irreversible,
    },
    argsSummary: summarizeArgs(args),
    ...(detail === undefined ? {} : { detailSummary: summarizeArgs(detail) }),
  };
}

export function mcpArgsHash(tool: string, args: unknown): string {
  return hashParameters({ tool, args: args ?? {} });
}

export type McpApprovalStore = {
  create(input: {
    tool: string;
    args: unknown;
    caller: McpApprovalCaller;
    detail?: unknown;
  }): McpApprovalRecord;
  get(id: string): McpApprovalRecord | undefined;
  list(): McpApprovalRecord[];
  /** The latest record of this caller, tool and arguments whose outcome has not been read yet. */
  findOpen(
    caller: McpApprovalCaller,
    tool: string,
    argsHash: string
  ): McpApprovalRecord | undefined;
  pendingCount(): number;
  /** Persist before exposing the next state. */
  update(
    id: string,
    patch: Partial<Omit<McpApprovalRecord, "id">>
  ): McpApprovalRecord;
};

export function createMcpApprovalStore(options: {
  dir?: string;
  now: () => Date;
  ttlMs?: number;
}): McpApprovalStore {
  const ttlMs = options.ttlMs ?? DEFAULT_MCP_APPROVAL_TTL_MS;
  const records = new Map<string, McpApprovalRecord>();
  function persist(record: McpApprovalRecord): void {
    if (!options.dir) return;
    mkdirSync(options.dir, { recursive: true, mode: 0o700 });
    writeFileAtomicSync(
      join(options.dir, `${record.id}.json`),
      `${JSON.stringify(record)}\n`,
      { mode: 0o600 }
    );
  }

  function load(): void {
    if (!options.dir) return;
    let names: string[] = [];
    try {
      names = readdirSync(options.dir).filter((name) =>
        /^[a-zA-Z0-9_-]{1,128}\.json$/.test(name)
      );
    } catch {
      return;
    }
    for (const name of names) {
      try {
        const parsed = JSON.parse(
          readFileSync(join(options.dir, name), "utf8")
        ) as McpApprovalRecord;
        if (
          !ID_RE.test(parsed.id) ||
          !MCP_APPROVAL_STATUSES.includes(parsed.status)
        )
          continue;
        let record = parsed;
        if (record.status === "executing") {
          record = {
            ...record,
            status: "unknown",
            error:
              "Core stopped while this write was running. Check the external service before retrying.",
          };
          // Keep the original executing record on disk. It is still safe on the next restart.
        }
        records.set(record.id, record);
      } catch {
        // An unreadable file is skipped, not trusted.
      }
    }
  }
  load();

  function expireIfDue(record: McpApprovalRecord): McpApprovalRecord {
    if (
      record.status === "pending" &&
      Date.parse(record.expiresAt) <= options.now().getTime()
    ) {
      const expired: McpApprovalRecord = {
        ...record,
        status: "expired",
        decidedAt: options.now().toISOString(),
      };
      records.set(expired.id, expired);
      // The expiry is derived from expiresAt on every startup.
      return expired;
    }
    return record;
  }

  function prune(): void {
    if (records.size <= MAX_STORED) return;
    const finished = [...records.values()]
      .filter((r) => r.status !== "pending" && r.status !== "executing")
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const record of finished.slice(0, records.size - MAX_STORED)) {
      records.delete(record.id);
    }
  }

  return {
    create({ tool, args, caller, detail }) {
      const created = options.now();
      const record: McpApprovalRecord = {
        id: randomUUID(),
        tool,
        argsHash: mcpArgsHash(tool, args),
        args,
        caller,
        ...(detail === undefined ? {} : { detail }),
        status: "pending",
        createdAt: created.toISOString(),
        expiresAt: new Date(created.getTime() + ttlMs).toISOString(),
      };
      persist(record);
      records.set(record.id, record);
      prune();
      return record;
    },
    get(id) {
      const record = records.get(id);
      return record ? expireIfDue(record) : undefined;
    },
    list() {
      return [...records.values()]
        .map(expireIfDue)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    findOpen(caller, tool, argsHash) {
      return [...records.values()]
        .map(expireIfDue)
        .filter(
          (r) =>
            r.caller.name === caller.name &&
            r.caller.fingerprint === caller.fingerprint &&
            r.tool === tool &&
            r.argsHash === argsHash &&
            !r.delivered
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    },
    pendingCount() {
      return [...records.values()]
        .map(expireIfDue)
        .filter((r) => r.status === "pending").length;
    },
    update(id, patch) {
      const current = records.get(id);
      if (!current) throw new Error(`unknown MCP approval: ${id}`);
      const next = { ...current, ...patch };
      persist(next);
      records.set(id, next);
      return next;
    },
  };
}

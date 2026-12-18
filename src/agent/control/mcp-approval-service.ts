import { SERVICE_API_CONFIRM_TOOL_NAME } from "../capabilities/service-api.ts";
import type { CreateThebeAgentOptions, McpCaller } from "../interface.ts";
import type { createAuditLog } from "../security/audit/audit-log.ts";
import { redactErrorMessage } from "../security/redaction.ts";
import { httpError } from "../types.ts";
import {
  MAX_PENDING_MCP_APPROVALS,
  createMcpApprovalStore,
  mcpArgsHash,
  toMcpApprovalView,
  type McpApprovalRecord,
  type McpApprovalView,
} from "./mcp-approvals.ts";

type McpToolResult = { text: string; isError: boolean };

export function createMcpApprovalApi({
  dir,
  now,
  ttlMs,
  audit,
  callerActive,
  isQuiesced,
  writesRequireApproval,
  pendingServiceWrite,
  dispatch,
}: {
  dir?: string;
  now: () => Date;
  ttlMs?: number;
  audit?: Pick<ReturnType<typeof createAuditLog>, "append">;
  callerActive?: CreateThebeAgentOptions["mcpCallerActive"];
  isQuiesced: () => boolean;
  writesRequireApproval: () => boolean;
  pendingServiceWrite: (token: string) =>
    | {
        service: string;
        operationId: string;
        request: { method: string; path: string; body?: unknown };
      }
    | undefined;
  dispatch: (
    name: string,
    args: unknown,
    caller: McpCaller
  ) => Promise<McpToolResult>;
}) {
  const mcpApprovals = createMcpApprovalStore({
    dir,
    now,
    ttlMs,
  });

  const approvalNote = (id: string, expiresAt: string) =>
    `No change was made yet. A person must approve this write at /v1/mcp-approvals/${id} (until ${expiresAt}). Repeat the identical call later to read the outcome; do not assume it ran.`;

  /** The state of a held write, as the requesting agent sees it. */
  function approvalReply(record: McpApprovalRecord): McpToolResult {
    const base = { approvalId: record.id, tool: record.tool };
    if (record.status === "pending") {
      return {
        text: JSON.stringify({
          ...base,
          status: "pending_approval",
          expiresAt: record.expiresAt,
          note: approvalNote(record.id, record.expiresAt),
        }),
        isError: false,
      };
    }
    if (record.status === "executing") {
      return {
        text: JSON.stringify({
          ...base,
          status: "executing",
          note: "Approved and running. Repeat the identical call to read the outcome; do not run it again.",
        }),
        isError: false,
      };
    }
    if (record.status === "succeeded" || record.status === "failed") {
      return (
        record.result ?? {
          text: JSON.stringify({ ...base, status: record.status }),
          isError: record.status === "failed",
        }
      );
    }
    const messages: Record<string, string> = {
      denied: "A person denied this write. Nothing was changed.",
      expired:
        "Nobody decided in time. Nothing was changed; make the call again to ask afresh.",
      unknown:
        "Core could not confirm whether this write took effect. Check the external service before retrying.",
    };
    return {
      text: JSON.stringify({
        ...base,
        status: record.status,
        note: record.error ?? messages[record.status],
      }),
      isError: true,
    };
  }

  async function auditApproval(
    method: string,
    record: McpApprovalRecord,
    identity: string,
    result: "ok" | "error" | "denied"
  ): Promise<void> {
    try {
      await audit?.append({
        method,
        parameterHash: record.argsHash,
        responseBytes: 0,
        budgetConsumed: 0,
        redactionFired: false,
        source: "mcp",
        identity,
        result,
        durationMs: 0,
      });
    } catch {
      // A full disk must not undo a decision.
    }
  }

  async function requestMcpApproval(
    name: string,
    args: unknown,
    caller: McpCaller
  ): Promise<McpToolResult> {
    const hash = mcpArgsHash(name, args);
    const existing = mcpApprovals.findOpen(caller, name, hash);
    if (existing) {
      // An identical repeat reads the held write; it never creates or dispatches a second one.
      if (existing.status !== "pending" && existing.status !== "executing") {
        mcpApprovals.update(existing.id, { delivered: true });
      }
      return approvalReply(existing);
    }
    if (mcpApprovals.pendingCount() >= MAX_PENDING_MCP_APPROVALS) {
      throw httpError(
        429,
        "Too many /mcp writes are waiting for approval; ask a person to decide them first.",
        "mcp_approval_queue_full"
      );
    }
    const confirmToken =
      name === SERVICE_API_CONFIRM_TOOL_NAME
        ? (args as { token?: unknown } | undefined)?.token
        : undefined;
    const pendingConfirm =
      typeof confirmToken === "string"
        ? pendingServiceWrite(confirmToken)
        : undefined;
    const record = mcpApprovals.create({
      tool: name,
      args,
      ...(pendingConfirm
        ? {
            detail: {
              service: pendingConfirm.service,
              operation: pendingConfirm.operationId,
              method: pendingConfirm.request.method,
              path: pendingConfirm.request.path,
              ...(pendingConfirm.request.body === undefined
                ? {}
                : { body: pendingConfirm.request.body }),
            },
          }
        : {}),
      caller: {
        name: caller.name,
        fingerprint: caller.fingerprint,
        scopes: caller.scopes,
        writes: caller.writes,
        irreversible: caller.irreversible,
      },
    });
    await auditApproval(
      "mcp__approval__requested",
      record,
      caller.name ?? "anonymous",
      "ok"
    );
    return approvalReply(record);
  }

  async function resolveMcpApproval(
    id: string,
    response: "allow" | "deny",
    approver: string
  ): Promise<McpApprovalView> {
    const record = mcpApprovals.get(id);
    if (!record) throw httpError(404, `unknown MCP approval: ${id}`);
    if (record.status !== "pending") {
      throw httpError(
        409,
        `This write is already ${record.status}; it cannot be decided again.`,
        "mcp_approval_not_pending"
      );
    }
    if (isQuiesced()) {
      throw httpError(
        503,
        "System is quiesced for maintenance; write operations are temporarily disabled",
        "quiesced"
      );
    }
    const decidedAt = now().toISOString();
    if (response === "deny") {
      const denied = mcpApprovals.update(id, {
        status: "denied",
        decidedAt,
        decidedBy: approver,
      });
      await auditApproval("mcp__approval__resolve", denied, approver, "denied");
      return toMcpApprovalView(denied);
    }
    // Claimed before any await, so a second concurrent allow sees `executing` and is refused.
    try {
      mcpApprovals.update(id, {
        status: "executing",
        decidedAt,
        decidedBy: approver,
      });
    } catch {
      throw httpError(
        503,
        "Core could not persist the approval decision; the write was not sent.",
        "mcp_approval_persistence_failed"
      );
    }
    const refuse = async (reason: string) => {
      const refused = mcpApprovals.update(id, {
        status: "failed",
        error: reason,
        result: {
          text: JSON.stringify({
            approvalId: id,
            status: "failed",
            error: reason,
          }),
          isError: true,
        },
      });
      await auditApproval(
        "mcp__approval__resolve",
        refused,
        approver,
        "denied"
      );
      return toMcpApprovalView(refused);
    };
    if (!writesRequireApproval()) {
      return refuse("The MCP approval policy changed; nothing was changed.");
    }
    if (
      record.caller.name !== undefined &&
      callerActive &&
      !(await callerActive(
        record.caller.name,
        record.caller.fingerprint,
        record.caller.scopes
      ))
    ) {
      return refuse(
        `The token ${record.caller.name} was rotated, revoked, or its scopes changed; nothing was changed.`
      );
    }
    if (isQuiesced()) {
      return refuse("Core entered maintenance; nothing was changed.");
    }
    try {
      const done = await dispatch(record.tool, record.args, {
        ...record.caller,
      });
      const finished = mcpApprovals.update(id, {
        status: done.isError ? "failed" : "succeeded",
        result: done,
      });
      await auditApproval(
        "mcp__approval__resolve",
        finished,
        approver,
        done.isError ? "error" : "ok"
      );
      return toMcpApprovalView(finished);
    } catch (error) {
      const status = (error as { status?: unknown }).status;
      // A 4xx was refused before anything was sent; anything else may have reached the service.
      const refusedBeforeSend =
        typeof status === "number" && status >= 400 && status < 500;
      const message = redactErrorMessage(error);
      const failed = mcpApprovals.update(id, {
        status: refusedBeforeSend ? "failed" : "unknown",
        error: refusedBeforeSend
          ? message
          : `${message} Core could not confirm whether the write took effect; check the external service before retrying.`,
      });
      await auditApproval("mcp__approval__resolve", failed, approver, "error");
      return toMcpApprovalView(failed);
    }
  }
  return {
    requestMcpApproval,
    listMcpApprovals: () => mcpApprovals.list().map(toMcpApprovalView),
    getMcpApproval: (id: string) => {
      const record = mcpApprovals.get(id);
      return record ? toMcpApprovalView(record) : undefined;
    },
    resolveMcpApproval,
  };
}

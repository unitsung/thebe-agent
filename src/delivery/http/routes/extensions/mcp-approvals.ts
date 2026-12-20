import { PERMISSION_RESPONSES } from "../../../../agent/runtime/interface.ts";
import {
  agentUnavailable,
  quiescedWrite,
  type ThebeHttpContext,
} from "../../context.ts";
import { json, readJson } from "../../http-helpers.ts";
import { agentError, asMember, notFound } from "../../protocol/parsing.ts";

const BASE = "/v1/mcp-approvals";

/**
 * Writes an external agent asked for over `/mcp` and a person must decide
 * (`THEBE_MCP_WRITES=approval`). A token limited to `/mcp` never reaches these routes, so the agent
 * that asked cannot approve its own request.
 */
export async function handleMcpApprovalRoutes(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  if (context.path !== BASE && !context.path.startsWith(`${BASE}/`)) {
    return undefined;
  }
  if (!context.agent) return agentUnavailable();
  const { request, parts, agent } = context;
  try {
    if (request.method === "GET" && parts.length === 2) {
      return json({ approvals: agent.listMcpApprovals() });
    }
    const id = parts[2];
    if (!id) return undefined;
    if (request.method === "GET" && parts.length === 3) {
      const approval = agent.getMcpApproval(id);
      return approval ? json(approval) : notFound("MCP approval not found");
    }
    if (
      request.method === "POST" &&
      parts.length === 4 &&
      parts[3] === "resolve"
    ) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const body = await readJson(request);
      const response = asMember(body.response, PERMISSION_RESPONSES);
      if (!response) {
        return json(
          { ok: false, error: "response must be 'allow' or 'deny'" },
          400
        );
      }
      return json(
        await agent.resolveMcpApproval(
          id,
          response,
          context.caller?.name ?? "operator"
        )
      );
    }
    return undefined;
  } catch (error) {
    return agentError(error);
  }
}

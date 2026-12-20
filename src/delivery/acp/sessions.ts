import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import * as acp from "@agentclientprotocol/sdk";
import type { ThebeAgent } from "../../agent/interface.ts";
import type { RuntimeMessage } from "../../agent/runtime/interface.ts";
import { hashParameters } from "../../agent/security/audit/audit-log.ts";
import {
  redactErrorMessage,
  redactStructured,
  redactToolOutput,
} from "../../agent/security/redaction.ts";

async function workspaceId(
  agent: ThebeAgent,
  params: acp.NewSessionRequest | acp.ResumeSessionRequest
): Promise<string> {
  if (params.mcpServers?.length || params.additionalDirectories?.length)
    throw acp.RequestError.invalidParams(
      undefined,
      "Use only the workspace and MCP servers configured in Thebe"
    );
  const workspace =
    agent.workspacePath &&
    (await realpath(agent.workspacePath).catch(() => undefined));
  if (
    !workspace ||
    !isAbsolute(params.cwd) ||
    (await realpath(params.cwd).catch(() => undefined)) !== workspace
  )
    throw acp.RequestError.invalidParams(
      undefined,
      "cwd must match the configured Thebe workspace"
    );
  return hashParameters({ workspace });
}

function historyUpdate(message: RuntimeMessage): acp.SessionUpdate | undefined {
  if (message.role === "tool") {
    return {
      sessionUpdate: "tool_call",
      toolCallId: message.toolCallId || message.id,
      title: message.toolName || "Tool",
      status: message.isError ? "failed" : "completed",
      rawInput: redactStructured(message.args),
      content: [
        {
          type: "content",
          content: { type: "text", text: redactToolOutput(message.text) },
        },
      ],
    };
  }
  if (!message.text) return;
  const content = { type: "text" as const, text: message.text };
  return message.role === "user"
    ? { sessionUpdate: "user_message_chunk", content }
    : { sessionUpdate: "agent_message_chunk", content };
}

export function acpSessions(agent: ThebeAgent) {
  const attached = new Set<string>();
  const opening = new Set<string>();
  let initialized = false;

  function requireInitialized() {
    if (!initialized)
      throw acp.RequestError.invalidRequest(undefined, "Initialize first");
  }

  function requireIdle(id: string) {
    if (opening.has(id) || agent.isBusy(id))
      throw acp.RequestError.invalidRequest(undefined, "Session is busy");
  }

  async function restore(
    {
      params,
      client,
      signal,
    }: acp.AgentRequestContext<acp.ResumeSessionRequest>,
    replay: boolean
  ) {
    requireInitialized();
    const { sessionId } = params;
    requireIdle(sessionId);
    opening.add(sessionId);
    try {
      const workspace = await workspaceId(agent, params);
      const meta = await agent.getSession(sessionId);
      if (
        meta.thebeSessionId !== sessionId ||
        meta.acpWorkspaceId !== workspace
      )
        throw acp.RequestError.resourceNotFound(sessionId);
      signal.throwIfAborted();
      await agent.resume(sessionId);
      const history = await agent.loadMessages(sessionId);
      // Pi can reopen an empty handle when the original transcript is gone.
      if (meta.messageCount && !history.length)
        throw acp.RequestError.resourceNotFound(sessionId);
      if (replay) {
        for (const message of history) {
          signal.throwIfAborted();
          const update = historyUpdate(message);
          if (update)
            await client.notify("session/update", { sessionId, update });
        }
      }
      signal.throwIfAborted();
      attached.add(sessionId);
      return {};
    } catch (error) {
      if (error instanceof acp.RequestError || signal.aborted) throw error;
      if ((error as { status?: number }).status === 404)
        throw acp.RequestError.resourceNotFound(sessionId);
      throw acp.RequestError.internalError(
        undefined,
        redactErrorMessage(error)
      );
    } finally {
      opening.delete(sessionId);
    }
  }

  return {
    initialize() {
      if (initialized)
        throw acp.RequestError.invalidRequest(undefined, "Already initialized");
      initialized = true;
    },
    async create(params: acp.NewSessionRequest) {
      requireInitialized();
      const acpWorkspaceId = await workspaceId(agent, params);
      try {
        const { thebeSessionId } = await agent.createSession({
          acpWorkspaceId,
        });
        attached.add(thebeSessionId);
        return { sessionId: thebeSessionId };
      } catch (error) {
        throw acp.RequestError.internalError(
          undefined,
          redactErrorMessage(error)
        );
      }
    },
    restore,
    requireReady(sessionId: string) {
      if (!attached.has(sessionId))
        throw acp.RequestError.resourceNotFound(sessionId);
      requireIdle(sessionId);
    },
  };
}

import { acpSessions } from "./sessions.ts";
import * as acp from "@agentclientprotocol/sdk";
import type { ThebeAgent } from "../../agent/interface.ts";
import { redactErrorMessage } from "../../agent/security/redaction.ts";
import type { ProductPendingPermission } from "../../agent/security/permissions.ts";

function promptText(blocks: acp.ContentBlock[]): string {
  const text = blocks
    .map((block) => {
      if (block.type === "text") return block.text;
      if (block.type === "resource_link")
        return `[Resource: ${block.name} (${block.uri})]`;
      throw acp.RequestError.invalidParams(
        undefined,
        "Expected text or resource links"
      );
    })
    .join("\n");
  if (!text.trim())
    throw acp.RequestError.invalidParams(undefined, "Empty prompt");
  return text;
}

async function requestPermission(
  client: acp.AgentContext,
  permission: ProductPendingPermission,
  toolCallId: string,
  signal: AbortSignal
): Promise<"allow" | "deny"> {
  try {
    const { outcome } = await client.request(
      "session/request_permission",
      {
        sessionId: permission.sessionId,
        toolCall: {
          toolCallId,
          title: permission.title,
          status: "pending",
          rawInput: permission.input,
          content: permission.argsSummary
            ? [
                {
                  type: "content",
                  content: { type: "text", text: permission.argsSummary },
                },
              ]
            : [],
        },
        options: [
          { optionId: "allow", name: "Allow once", kind: "allow_once" },
          { optionId: "deny", name: "Deny", kind: "reject_once" },
        ],
      },
      { cancellationSignal: signal }
    );
    if (
      !signal.aborted &&
      outcome.outcome === "selected" &&
      outcome.optionId === "allow"
    )
      return "allow";
  } catch {
    // A disconnected client or unsupported permission method cannot authorize a call.
  }
  return "deny";
}

async function prompt(
  agent: ThebeAgent,
  client: acp.AgentContext,
  sessionId: string,
  text: string,
  controller: AbortController
): Promise<acp.PromptResponse> {
  const { signal } = controller;
  let sentText = false;
  let interrupted = false;
  let failure: string | undefined;
  const tools = new Set<string>();
  let flushed = Promise.resolve();
  function update(update: acp.SessionUpdate) {
    // The SDK serializes writes. Keep the last write as the flush barrier.
    flushed = client
      .notify("session/update", { sessionId, update })
      .catch(() => controller.abort());
  }
  function message(text: string) {
    if (!text) return;
    sentText = true;
    update({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text },
    });
  }
  function tool(call: acp.ToolCall) {
    const known = tools.has(call.toolCallId);
    tools.add(call.toolCallId);
    if (known) update({ sessionUpdate: "tool_call_update", ...call });
    else update({ sessionUpdate: "tool_call", ...call });
  }

  const unsubscribe = agent.subscribeLog(sessionId, (event) => {
    switch (event.type) {
      case "text_delta":
        message(event.text);
        break;
      case "tool_start":
      case "tool_update":
        tool({
          title: event.toolName,
          toolCallId: event.toolCallId,
          status: "in_progress",
          rawInput: event.args,
        });
        break;
      case "tool_end":
        tool({
          title: event.toolName,
          toolCallId: event.toolCallId,
          status: event.isError ? "failed" : "completed",
          content: [
            { type: "content", content: { type: "text", text: event.text } },
          ],
        });
        break;
      case "interrupted":
        interrupted = true;
        break;
      case "error":
        failure = event.message;
        break;
    }
  });
  try {
    const result = await agent.prompt(text, {
      thebeSessionId: sessionId,
      signal,
      listingCards: false,
      onPermissionPending(permission, toolCallId) {
        tool({ title: permission.toolName, toolCallId, status: "pending" });
        void requestPermission(client, permission, toolCallId, signal)
          .then((response) =>
            agent.resolvePermission(sessionId, permission.id, { response })
          )
          .catch(() => {}); // Core may already have cancelled or expired the request.
      },
    });
    if (failure) throw new Error(failure);
    if (!sentText && !signal.aborted && !interrupted) message(result.text);
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      (error.code === "ttfb_timeout" || error.code === "idle_timeout")
    )
      interrupted = true;
    if (!signal.aborted && !interrupted)
      throw acp.RequestError.internalError(
        undefined,
        redactErrorMessage(error)
      );
  } finally {
    unsubscribe();
    await flushed;
  }
  return {
    stopReason: signal.aborted || interrupted ? "cancelled" : "end_turn",
  };
}

/** A connection must explicitly create or restore each session it uses. */
export function connectAcp(
  agent: ThebeAgent,
  version: string,
  stream: acp.Stream
): acp.AgentConnection {
  const sessions = acpSessions(agent);
  const active = new Map<string, AbortController>();
  return acp
    .agent({ name: "thebe" })
    .onRequest("initialize", () => {
      sessions.initialize();
      return {
        protocolVersion: acp.PROTOCOL_VERSION,
        agentInfo: { name: "thebe", version },
        agentCapabilities: {
          loadSession: true,
          sessionCapabilities: { resume: {} },
          promptCapabilities: {},
        },
        authMethods: [],
      };
    })
    .onRequest("session/new", ({ params }) => sessions.create(params))
    .onRequest("session/load", (ctx) => sessions.restore(ctx, true))
    .onRequest("session/resume", (ctx) => sessions.restore(ctx, false))
    .onRequest("session/prompt", async ({ params, client, signal }) => {
      const { sessionId } = params;
      sessions.requireReady(sessionId);
      if (active.has(sessionId))
        throw acp.RequestError.invalidRequest(undefined, "Session is busy");
      const text = promptText(params.prompt);
      if (signal.aborted) return { stopReason: "cancelled" };
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.addEventListener("abort", cancel, { once: true });
      active.set(sessionId, controller);
      try {
        return await prompt(agent, client, sessionId, text, controller);
      } finally {
        signal.removeEventListener("abort", cancel);
        active.delete(sessionId);
        controller.abort();
      }
    })
    .onNotification("session/cancel", ({ params }) => {
      active.get(params.sessionId)?.abort();
    })
    .connect(stream);
}

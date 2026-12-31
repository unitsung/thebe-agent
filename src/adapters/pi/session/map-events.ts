import type {
  NormalizedEvent,
  RuntimeMessage,
  ThinkingLevel,
} from "../../../agent/runtime/interface.ts";
import {
  redactToolOutput,
  redactStructured,
  summarizeArgs,
} from "../../../agent/security/redaction.ts";
import { episodeDisplay } from "./episode-title.ts";
import { describeProviderFailure } from "../../../agent/provider-failure.ts";

export function publicModelError(message: string) {
  const failure = describeProviderFailure(message);
  return failure?.code === "model_not_found"
    ? failure.message
    : redactToolOutput(message);
}

type AgentSessionEvent = {
  type: string;
  assistantMessageEvent?: { type?: string; delta?: string };
  toolName?: string;
  toolCallId?: string;
  parentToolCallId?: string;
  args?: unknown;
  isError?: boolean;
  result?: unknown;
  partialResult?: unknown;
  reason?: string;
  aborted?: boolean;
  errorMessage?: string;
  level?: string;
};

export function mapPiEvent(
  event: AgentSessionEvent,
  fromWire: (name: string) => string = (name) => name
): NormalizedEvent | undefined {
  switch (event.type) {
    case "message_update": {
      const inner = event.assistantMessageEvent as {
        type?: string;
        delta?: string;
      };
      if (inner.type === "text_delta" && inner.delta) {
        return { type: "text_delta", text: inner.delta };
      }
      if (inner.type === "thinking_delta" && inner.delta) {
        return { type: "thinking_delta", text: inner.delta };
      }
      return undefined;
    }
    case "tool_execution_start":
      return {
        type: "tool_start",
        toolName: fromWire(event.toolName ?? ""),
        toolCallId: event.toolCallId ?? "",
        parentToolCallId: event.parentToolCallId,
        args: redactedArgs(event.args),
      };
    case "tool_execution_update":
      return {
        type: "tool_update",
        toolName: fromWire(event.toolName ?? ""),
        toolCallId: event.toolCallId ?? "",
        parentToolCallId: event.parentToolCallId,
        // A fragment may contain only the tail of a shell or MCP credential.
        args: redactedArgs(event.args),
      };
    case "tool_execution_end":
      return {
        type: "tool_end",
        toolName: fromWire(event.toolName ?? ""),
        toolCallId: event.toolCallId ?? "",
        parentToolCallId: event.parentToolCallId,
        isError: Boolean(event.isError),
        text: redactToolOutput(toolText(event.result)),
        args: redactedArgs(event.args),
        details: redactStructured(resultDetails(event.result)),
      };
    case "thinking_level_changed":
      if (
        event.level === "off" ||
        event.level === "minimal" ||
        event.level === "low" ||
        event.level === "medium" ||
        event.level === "high" ||
        event.level === "xhigh" ||
        event.level === "max"
      ) {
        return {
          type: "thinking_level_changed",
          level: event.level as ThinkingLevel,
        };
      }
      return undefined;
    case "turn_end":
      return { type: "turn_end" };
    case "agent_settled":
      return { type: "session_end", text: "" };
    case "compaction_start":
      return { type: "compaction_start", reason: event.reason };
    case "compaction_end": {
      const result = event.result as
        | { tokensBefore?: number; estimatedTokensAfter?: number }
        | undefined;
      return {
        type: "compaction_end",
        aborted: event.aborted,
        reason: event.reason,
        tokensBefore: result?.tokensBefore,
        estimatedTokensAfter: result?.estimatedTokensAfter,
        errorMessage:
          event.errorMessage && redactToolOutput(event.errorMessage),
      };
    }
    case "queue_update": {
      const queued = event as unknown as {
        steering?: unknown;
        followUp?: unknown;
      };
      const steering = Array.isArray(queued.steering)
        ? queued.steering.length
        : 0;
      const followUp = Array.isArray(queued.followUp)
        ? queued.followUp.length
        : 0;
      return { type: "queue_update", steering, followUp };
    }
    default:
      return undefined;
  }
}

export function mapPiMessages(
  messages: unknown[],
  fromWire: (name: string) => string = (name) => name
): RuntimeMessage[] {
  const out: RuntimeMessage[] = [];
  let display: ReturnType<typeof episodeDisplay>;
  let index = 0;

  const toolCallArgs = new Map<string, unknown>();
  for (const raw of messages) {
    const m = raw as { role?: string; content?: unknown };
    if (m?.role === "assistant" && Array.isArray(m.content)) {
      for (const block of m.content) {
        if (block && typeof block === "object") {
          const b = block as {
            type?: string;
            id?: string;
            arguments?: unknown;
          };
          if (b.type === "toolCall" && b.id) {
            toolCallArgs.set(b.id, b.arguments);
          }
        }
      }
    }
  }

  for (const raw of messages) {
    const message = raw as {
      id?: string;
      role?: string;
      content?: unknown;
      toolName?: string;
      toolCallId?: string;
      isError?: boolean;
      errorMessage?: string;
      stopReason?: string;
      args?: unknown;
      details?: unknown;
    };
    const id = typeof message.id === "string" ? message.id : `pi-${index}`;
    index += 1;
    if (message.role === "user") {
      const text = contentToText(message.content);
      display = episodeDisplay(text);
      out.push({
        id,
        role: "user",
        text,
        attachments: contentAttachments(message.content),
      });
      continue;
    }
    if (message.role === "assistant") {
      const text = contentToText(message.content);
      out.push({
        id,
        role: "assistant",
        text:
          message.stopReason === "error"
            ? publicModelError(text || message.errorMessage || "")
            : (display?.render(text) ?? text) ||
              redactToolOutput(message.errorMessage ?? ""),
        thinking: contentThinking(message.content),
        ...(message.stopReason === "error" ? { isError: true } : {}),
        attachments: contentAttachments(message.content),
      });
      continue;
    }
    if (message.role === "toolResult" || message.role === "tool") {
      const args = message.toolCallId
        ? (toolCallArgs.get(message.toolCallId) ?? message.args)
        : message.args;
      const text = redactToolOutput(contentToText(message.content));
      if (message.toolName === "codemode" && !message.isError)
        display?.observe(args, text);
      out.push({
        id,
        role: "tool",
        text,
        toolName: message.toolName
          ? fromWire(message.toolName)
          : message.toolName,
        toolCallId: message.toolCallId,
        isError: message.isError,
        args: redactedArgs(args),
        details: redactStructured(message.details),
      });
    }
  }
  return out;
}

function contentThinking(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  const parts: string[] = [];
  for (const block of content) {
    if (block && typeof block === "object") {
      const b = block as { type?: string; thinking?: string };
      if (
        b.type === "thinking" &&
        typeof b.thinking === "string" &&
        b.thinking.trim()
      ) {
        parts.push(b.thinking.trim());
      }
    }
  }
  return parts.length > 0 ? parts.join("\n") : undefined;
}

function contentAttachments(
  content: unknown
): Array<{ mediaType?: string }> | undefined {
  if (!Array.isArray(content)) {
    return undefined;
  }
  const found: Array<{ mediaType?: string }> = [];
  for (const block of content) {
    if (!block || typeof block !== "object") {
      continue;
    }
    const row = block as {
      type?: unknown;
      mediaType?: unknown;
      mimeType?: unknown;
      image_url?: unknown;
      source?: unknown;
    };
    const mediaType =
      typeof row.mediaType === "string"
        ? row.mediaType
        : typeof row.mimeType === "string"
          ? row.mimeType
          : typeof row.source === "object" && row.source !== null
            ? (row.source as { mediaType?: unknown }).mediaType
            : undefined;
    if (
      (typeof row.type === "string" &&
        row.type.toLowerCase().includes("image")) ||
      row.image_url !== undefined ||
      (typeof mediaType === "string" && mediaType.startsWith("image/"))
    ) {
      found.push(typeof mediaType === "string" ? { mediaType } : {});
    }
  }
  return found.length > 0 ? found : undefined;
}

function redactedArgs(args: unknown): unknown {
  if (args == null) {
    return undefined;
  }
  try {
    return JSON.parse(summarizeArgs(args, 8_000));
  } catch {
    return undefined;
  }
}

function resultDetails(value: unknown): unknown {
  if (value && typeof value === "object" && "details" in value) {
    return (value as { details?: unknown }).details;
  }
  return undefined;
}

function toolText(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (value && typeof value === "object") {
    const record = value as {
      content?: unknown;
      result?: unknown;
      text?: unknown;
    };
    if (typeof record.text === "string") {
      return record.text;
    }
    if (record.content !== undefined) {
      return contentToText(record.content);
    }
    if (record.result !== undefined) {
      return toolText(record.result);
    }
    try {
      return JSON.stringify(value);
    } catch {
      return "";
    }
  }
  return value == null ? "" : String(value);
}

function contentToText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return content == null ? "" : toolText(content);
  }
  return content
    .map((block) => {
      if (typeof block === "string") {
        return block;
      }
      if (block && typeof block === "object" && "text" in block) {
        const text = (block as { text?: unknown }).text;
        return typeof text === "string" ? text : "";
      }
      return "";
    })
    .join("");
}

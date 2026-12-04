import type { CustomToolDefinition } from "../../../agent/runtime/interface.ts";
import { mapPiMessages } from "./map-events.ts";
import type { PiSdk } from "../sdk/load-pi.ts";

// --- tool-names.ts ---

/**
 * Core's tools are named by service and action (`container_restart`), and everything inside Core (approval,
 * audit, policy, the Mandate's service) relies on that. Model providers accept only letters, digits,
 * underscores and hyphens in a tool name, and reject the rest with a 400, so the model is shown a safe name
 * and the Pi boundary translates both ways. Nothing else in Core sees the safe name.
 */
const UNSAFE = /[^a-zA-Z0-9_-]/g;
const MAX_LENGTH = 64;

export type ToolNameMap = {
  /** The name the model sees. A name that is already safe is unchanged. */
  toWire(name: string): string;
  /** The name Core uses. A name that was never translated is unchanged. */
  fromWire(name: string): string;
};

function safe(name: string): string {
  return name.replace(UNSAFE, "_").slice(0, MAX_LENGTH);
}

/** A map for one session's custom tools. Two names that would collide get a numbered suffix, in order. */
export function createToolNameMap(names: readonly string[]): ToolNameMap {
  const wireOf = new Map<string, string>();
  const nameOf = new Map<string, string>();
  for (const name of names) {
    const base = safe(name);
    let candidate = base;
    let n = 2;
    while (nameOf.has(candidate) && nameOf.get(candidate) !== name) {
      candidate = `${base.slice(0, MAX_LENGTH - 4)}_${n++}`;
    }
    wireOf.set(name, candidate);
    nameOf.set(candidate, name);
  }
  return {
    toWire: (name) => wireOf.get(name) ?? safe(name),
    fromWire: (name) => nameOf.get(name) ?? name,
  };
}

// --- pi-tools.ts ---

/** `wireName` is what the model sees; Core's own name for the tool stays what it was. */
export function toPiTool(
  sdk: PiSdk,
  tool: CustomToolDefinition,
  wireName: string = tool.name
) {
  return sdk.defineTool({
    name: wireName,
    label: tool.label,
    description: tool.description,
    parameters: tool.parameters as never,
    executionMode: "sequential",
    exposure: tool.exposure ?? "deferred",
    execute: async (
      toolCallId: string,
      params: unknown,
      signal?: AbortSignal
    ) => {
      const result = await tool.execute(toolCallId, params, signal);
      return {
        content: result.content,
        details: result.details ?? {},
        isError: result.isError,
      };
    },
  });
}

export function lastAssistantText(session: PiSession): string {
  const mapped = mapPiMessages(session.messages);
  for (let i = mapped.length - 1; i >= 0; i--) {
    const message = mapped[i];
    if (message?.role === "assistant") {
      return message.text;
    }
  }
  return "";
}

// --- pi-session.ts ---

export type PiSession = {
  sessionId: string;
  prompt: (
    text: string,
    options?: {
      images?: Array<{ type: "image"; mimeType: string; data: string }>;
      streamingBehavior?: "steer" | "followUp";
    }
  ) => Promise<void>;
  steer: (text: string) => Promise<void>;
  followUp: (text: string) => Promise<void>;
  abort: () => Promise<void>;
  subscribe: (listener: (event: unknown) => void) => () => void;
  compact: (customInstructions?: string) => Promise<unknown>;
  dispose: () => void;
  messages: unknown[];
  model?: { provider: string; id: string; input?: string[] };
  setModel: (model: unknown) => Promise<void>;
  setThinkingLevel: (level: string) => void;
  thinkingLevel?: string;
  getAvailableThinkingLevels?: () => string[];
  supportsThinking?: () => boolean;
  navigateTree: (targetId: string) => Promise<unknown>;
  getUserMessagesForForking: () => Array<{ entryId: string; text: string }>;
  getActiveToolNames?: () => string[];
  reload?: () => Promise<void>;
  setAutoCompactionEnabled?: (enabled: boolean) => void;
  autoCompactionEnabled?: boolean;
  isStreaming?: boolean;
  sessionManager: {
    getSessionFile?: () => string | undefined;
    getLeafId: () => string | null;
    createBranchedSession: (leaf: string) => string | undefined;
    getEntries: () => Array<{
      type: string;
      id?: string;
      timestamp?: number;
      message?: unknown;
    }>;
    getBranch?: () => Array<{ type: string; timestamp?: number }>;
    appendMessage?: (message: unknown) => void;
  };
  state?: unknown;
};

import type {
  ContainerDetail,
  ContainerInfoProvider,
  ContainerSummary,
  HostStatusSummary,
} from "../capabilities/containers.ts";
import { redactEnv, redactLogs } from "../security/redaction.ts";

// --- tool-args.ts ---

/** Reading a tool call's arguments and shaping its result: the same few rules for every tool. */

export type TextToolResult = {
  content: [{ type: "text"; text: string }];
  details: Record<string, never>;
};

export function textResult(result: unknown): TextToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(result ?? null) }],
    details: {},
  };
}

export function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function optionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function requiredString(value: unknown, name: string): string {
  const parsed = optionalString(value);
  if (!parsed) throw new Error(`${name} is required`);
  return parsed;
}

export function integerOptional(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.trunc(value)
    : undefined;
}

// --- tool-layer.ts ---

export function createToolLayer(provider: ContainerInfoProvider) {
  return {
    async invoke(
      name: string,
      args: { id?: string; tail?: number } = {}
    ): Promise<
      ContainerSummary[] | ContainerDetail | HostStatusSummary | string
    > {
      if (name === "container_list") {
        return provider.listContainers();
      }
      if (name === "container_inspect") {
        const detail = await provider.inspectContainer(args.id ?? "");
        return {
          ...detail,
          config: {
            ...detail.config,
            env: detail.config.env ? redactEnv(detail.config.env) : undefined,
          },
        };
      }
      if (name === "container_logs") {
        const raw = await provider.getContainerLogs(args.id ?? "", args.tail);
        return redactLogs(raw, args.tail);
      }
      if (name === "container_status_summary") {
        return provider.getStatusSummary();
      }
      throw new Error(`unknown tool: ${name}`);
    },
  };
}

// --- model-output-limit.ts ---

// Hard cap on what one tool result may add to the model's context.
// Applies to the model-facing text only; capability and MCP callers keep the full result.

/** Size `limitModelOutput` bounds to when it is called without a limit. */
export const MODEL_RESULT_CHAR_LIMIT = 12_000;

const STRING_LIMIT = 600;

/** Bound `text` to about `limit` characters, keeping JSON valid and saying what was left out. */
export function limitModelOutput(
  text: string,
  limit = MODEL_RESULT_CHAR_LIMIT
): string {
  if (text.length <= limit) return text;
  const json = parseJson(text);
  if (typeof json === "string")
    return JSON.stringify(limitPlainText(json, limit));
  if (json !== undefined && typeof json === "object" && json !== null) {
    return (
      boundJson(json, limit) ??
      JSON.stringify({
        truncated: true,
        note: "Result omitted. Narrow the request or page it",
      })
    );
  }
  return limitPlainText(text, limit);
}

function parseJson(text: string): unknown {
  const trimmed = text.trimStart();
  if (
    !trimmed.startsWith("{") &&
    !trimmed.startsWith("[") &&
    !trimmed.startsWith('"')
  )
    return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Halve every array until the document fits; later items are dropped, never cut mid-item. */
function boundJson(value: object, limit: number): string | undefined {
  for (let keep = 64; keep >= 1; keep = Math.floor(keep / 2)) {
    const out = JSON.stringify(shrink(value, keep));
    if (out.length <= limit) return out;
    if (keep === 1) break;
  }
  return undefined;
}

function shrink(value: unknown, keep: number): unknown {
  if (typeof value === "string") {
    return value.length > STRING_LIMIT
      ? `${value.slice(0, STRING_LIMIT)}… [${value.length - STRING_LIMIT} chars omitted]`
      : value;
  }
  if (Array.isArray(value)) {
    const head = value.slice(0, keep).map((item) => shrink(item, keep));
    return value.length > keep
      ? [
          ...head,
          `… ${value.length - keep} more items omitted; narrow the request or page it`,
        ]
      : head;
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        shrink(item, keep),
      ])
    );
  }
  return value;
}

/** Logs and prose: the end is the part that matters, so keep the tail. */
function limitPlainText(text: string, limit: number): string {
  const kept = text.slice(-limit);
  const lineStart = kept.indexOf("\n");
  const tail =
    lineStart > 0 && lineStart < kept.length / 4
      ? kept.slice(lineStart + 1)
      : kept;
  return `[… ${text.length - tail.length} earlier chars omitted; ask for a narrower range]\n${tail}`;
}

// --- research-budget.ts ---

/**
 * Caps web research per answer. Every result is resent on each later turn, so a model that keeps
 * "verifying" grows the input quadratically. A run has no turn boundary here, so lookups are
 * counted inside a short window: a new question a few minutes later starts fresh.
 */
export const RESEARCH_LIMITS = {
  webSearch: 8,
  musicResearch: 6,
  total: 12,
  windowMs: 3 * 60_000,
} as const;

export type ResearchBudget = {
  /** Returns a note for the model when the lookup must be skipped, or undefined to run it. */
  admit(
    tool: "web_search" | "music_research",
    query: string
  ): string | undefined;
};

export function createResearchBudget(
  now: () => number = Date.now
): ResearchBudget {
  const calls: Array<{ tool: string; key: string; at: number }> = [];
  return {
    admit(tool, query) {
      const at = now();
      while (calls.length && at - calls[0]!.at > RESEARCH_LIMITS.windowMs)
        calls.shift();
      const normalized = query
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean)
        .join(" ");
      const key = `${tool}|${normalized}`;
      if (normalized && calls.some((call) => call.key === key)) {
        return "This exact query was already searched in this answer; its result is above. Do not repeat it.";
      }
      const used = calls.filter((call) => call.tool === tool).length;
      const limit =
        tool === "web_search"
          ? RESEARCH_LIMITS.webSearch
          : RESEARCH_LIMITS.musicResearch;
      if (used >= limit || calls.length >= RESEARCH_LIMITS.total) {
        return `Search budget for this answer is used up (${RESEARCH_LIMITS.total} lookups). Answer now from the evidence already gathered and the library data, and state clearly what could not be verified.`;
      }
      calls.push({ tool, key, at });
      return undefined;
    },
  };
}

export function skippedResearch(note: string) {
  return {
    content: [
      { type: "text" as const, text: JSON.stringify({ results: [], note }) },
    ],
    details: {},
  };
}

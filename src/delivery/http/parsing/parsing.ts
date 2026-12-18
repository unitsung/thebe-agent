import { describeProviderFailure } from "../../../agent/provider-failure.ts";
import {
  isPromptContext,
  type PromptContext,
} from "../../../agent/conversations/prompt-context.ts";
import { redactToolOutput } from "../../../agent/security/redaction.ts";
import { json, asObject, readJson } from "../http-helpers.ts";
import type {
  PromptFile,
  PromptMode,
  RuntimeModelRef,
  ThinkingLevel,
} from "../../../agent/index.ts";
import {
  estimatedDecodedBytes,
  isSupportedPromptFile,
  MAX_PROMPT_FILES,
  MAX_PROMPT_FILE_BYTES,
  MAX_INLINE_FILE_BYTES,
} from "../../../agent/runtime/index.ts";

// --- errors.ts ---

export const INVALID_BODY = "invalid_body";

export function invalidBody(error: string): Response {
  return json({ ok: false, error, code: INVALID_BODY }, 400);
}

export type DecodedSegment =
  | { ok: true; value: string }
  | { ok: false; response: Response };

export function decodeSegment(
  raw: string | undefined,
  label = "path segment"
): DecodedSegment {
  try {
    return { ok: true, value: decodeURIComponent(raw ?? "") };
  } catch {
    return { ok: false, response: invalidBody(`invalid ${label} encoding`) };
  }
}

export function restartRequired(error: string): Response {
  return json({ ok: false, error, code: "restart_required" }, 409);
}

export function notFound(error: string): Response {
  return json({ ok: false, error }, 404);
}

export function promptBodyError(result: {
  error: string;
  status?: number;
}): Response {
  return json({ error: result.error }, result.status ?? 400);
}

export function oauthCallbackInput(
  body: Record<string, unknown>
): string | undefined {
  for (const key of ["url", "redirectUrl", "redirect_uri", "input"] as const) {
    const value = body[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!code) return undefined;
  const state = typeof body.state === "string" ? body.state.trim() : "";
  return state ? `${code}#${state}` : code;
}

export function agentError(error: unknown): Response {
  const message = redactToolOutput(
    error instanceof Error ? error.message : String(error)
  );
  const extra =
    error instanceof Error
      ? (error as Error & { status?: unknown; code?: unknown })
      : undefined;
  const body: Record<string, unknown> = { ok: false, error: message };
  if (typeof extra?.code === "string") body.code = extra.code;
  if (
    typeof extra?.status === "number" &&
    Number.isInteger(extra.status) &&
    extra.status >= 400 &&
    extra.status < 600
  ) {
    return json(body, extra.status);
  }
  // A failed provider call is the provider's fault, not Core's: say so instead of answering 500 with its raw JSON.
  const upstream = describeProviderFailure(message);
  if (upstream)
    return json(
      { ok: false, error: upstream.message, code: upstream.code },
      upstream.status
    );
  // No status attached means an unexpected failure: it is a 500, not a guess from the wording.
  return json(body, 500);
}

// --- prompt.ts ---

export function parseMode(value: unknown): PromptMode | undefined {
  if (value === "steer" || value === "followUp" || value === "prompt")
    return value;
  return undefined;
}

export type ParsedPromptBody =
  | {
      ok: true;
      text: string;
      mode: PromptMode;
      context?: PromptContext;
      files: PromptFile[];
      sessionId?: string;
      stream?: boolean;
      model?: RuntimeModelRef;
      thinking?: ThinkingLevel;
    }
  | { ok: false; error: string; status?: number };

export async function readPromptBody(
  request: Request,
  options: { runtimeSelection?: boolean; allowContext?: boolean } = {}
): Promise<ParsedPromptBody> {
  const body = await readJson(request);
  const text = typeof body.text === "string" ? body.text : "";
  const mode = body.mode === undefined ? "prompt" : parseMode(body.mode);
  const { context } = body;
  if (
    context !== undefined &&
    (!options.allowContext || mode !== "prompt" || !isPromptContext(context))
  )
    return { ok: false, error: "Invalid prompt context." };
  if (!mode)
    return {
      ok: false,
      error: "invalid mode; want prompt, steer, or followUp",
    };
  const filesResult = parsePromptFiles(body.files);
  if (!filesResult.ok) return filesResult;
  if (!text.trim() && filesResult.files.length === 0)
    return { ok: false, error: "text or files required" };
  let model: RuntimeModelRef | undefined;
  let thinking: ThinkingLevel | undefined;
  if (options.runtimeSelection) {
    if (body.model !== undefined) {
      const row = asObject(body.model);
      const providerId =
        typeof row.providerId === "string" ? row.providerId : "";
      const modelId = typeof row.modelId === "string" ? row.modelId : "";
      if (!providerId || !modelId) {
        return {
          ok: false,
          error: "model.providerId and model.modelId required",
        };
      }
      model = { providerId, modelId };
    }
    if (body.thinking !== undefined) {
      thinking = parseThinkingLevel(body.thinking);
      if (!thinking) {
        return {
          ok: false,
          error:
            "invalid thinking level; want off, minimal, low, medium, high, xhigh, or max",
        };
      }
    }
  }
  const sessionId =
    typeof body.sessionId === "string"
      ? body.sessionId
      : typeof body.thebeSessionId === "string"
        ? body.thebeSessionId
        : undefined;
  return {
    ok: true,
    text,
    mode,
    files: filesResult.files,
    context,
    sessionId,
    stream: body.stream === true,
    model,
    thinking,
  };
}

function parsePromptFiles(
  value: unknown
):
  | { ok: true; files: PromptFile[] }
  | { ok: false; error: string; status?: number } {
  if (value === undefined) return { ok: true, files: [] };
  if (!Array.isArray(value))
    return { ok: false, error: "files must be an array" };
  if (value.length > MAX_PROMPT_FILES) {
    return {
      ok: false,
      error: `too many files; maximum is ${MAX_PROMPT_FILES}`,
    };
  }
  const files: PromptFile[] = [];
  for (const item of value) {
    const row = asObject(item);
    const mediaType = typeof row.mediaType === "string" ? row.mediaType : "";
    if (!mediaType) return { ok: false, error: "each file needs mediaType" };
    if (!isSupportedPromptFile(mediaType))
      return { ok: false, error: `unsupported media type: ${mediaType}` };
    const mode =
      row.mode === "reference" || row.mode === "lines" || row.mode === "inline"
        ? row.mode
        : "inline";
    const filename =
      typeof row.filename === "string" ? row.filename : undefined;
    const path = typeof row.path === "string" ? row.path : undefined;
    const data = typeof row.data === "string" ? row.data : undefined;
    const lineRange =
      row.lineRange && typeof row.lineRange === "object"
        ? {
            start:
              Number((row.lineRange as Record<string, unknown>).start) || 1,
            end: Number((row.lineRange as Record<string, unknown>).end) || 1,
          }
        : undefined;
    if (mode === "reference") {
      if (!path && !filename)
        return { ok: false, error: "reference mode requires path or filename" };
      files.push({ mode: "reference", mediaType, path, filename });
      continue;
    }
    if (mode === "lines") {
      if (!path && !filename && !data)
        return {
          ok: false,
          error: "lines mode requires path, filename, or data",
        };
      files.push({ mode: "lines", mediaType, path, filename, lineRange, data });
      continue;
    }
    if (!data) return { ok: false, error: "inline mode requires data" };
    const decodedBytes = estimatedDecodedBytes(data);
    if (decodedBytes > MAX_PROMPT_FILE_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `file too large; maximum is ${MAX_PROMPT_FILE_BYTES} bytes decoded`,
      };
    }
    files.push(
      decodedBytes > MAX_INLINE_FILE_BYTES && (path || filename)
        ? { mode: "reference", mediaType, path, filename }
        : { mode: "inline", mediaType, data, filename, path }
    );
  }
  return { ok: true, files };
}

// --- query.ts ---

const THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const satisfies readonly ThinkingLevel[];

export function asMember<T extends string>(
  value: unknown,
  allowed: readonly T[]
): T | undefined {
  return typeof value === "string" &&
    (allowed as readonly string[]).includes(value)
    ? (value as T)
    : undefined;
}

export function parseThinkingLevel(value: unknown): ThinkingLevel | undefined {
  return asMember(value, THINKING_LEVELS);
}

const MAX_MESSAGE_LIMIT = 500;
const DEFAULT_MESSAGE_LIMIT = 200;

export function parseLimit(
  value: string | null
): { ok: true; limit: number } | { ok: false; error: string } {
  if (value === null) return { ok: true, limit: DEFAULT_MESSAGE_LIMIT };
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0)
    return { ok: false, error: "limit must be a positive integer" };
  return { ok: true, limit: Math.min(parsed, MAX_MESSAGE_LIMIT) };
}

export function parseLogCursor(
  request: Request,
  url: URL
): { ok: true; after: number } | { ok: false; error: string } {
  const raw =
    url.searchParams.get("after") ?? request.headers.get("last-event-id");
  if (raw === null || raw === "") return { ok: true, after: 0 };
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0)
    return { ok: false, error: "after must be a non-negative integer" };
  return { ok: true, after: parsed };
}

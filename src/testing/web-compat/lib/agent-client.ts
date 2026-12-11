import { translate } from "../i18n/index.ts";

const readTimeout = 12_000;
const mainSessionPath = "/v1/main-session";
const maxServerMessageLength = 240;
const maxToolOutputLength = 2000;

export type ThinkingLevel =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export interface ModelRef {
  providerId: string;
  modelId: string;
}

export interface ModelInfo extends ModelRef {
  displayName?: string;
  supportsThinking?: boolean;
  available?: boolean;
}

export interface SourcesSettingsView {
  sources: {
    containerHealth: boolean;
    downloadCompleted: boolean;
    intervalMs: number;
  };
  evalMaxPerHour: number;
  envOverridden: boolean;
}

export interface BackgroundBudgetView {
  day: string;
  dailyTokens: number;
  thresholds: number[];
  paused: boolean;
  pausedNotice?: string;
  resetsAt?: string;
  usage: {
    counted: number;
    remaining: number;
    percentUsed: number;
  };
  suggestion?: {
    id: string;
    day: string;
    message?: string;
    recommendedDailyTokens?: number;
  };
}

/** Normalize `/v1/usage/summary` or `/v1/usage/budget` payloads into `BackgroundBudgetView`. */
export function normalizeBackgroundBudget(raw: unknown): BackgroundBudgetView {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const budget = (
    obj.budget && typeof obj.budget === "object" ? obj.budget : obj
  ) as Record<string, unknown>;
  const usage = (
    obj.usage && typeof obj.usage === "object" ? obj.usage : {}
  ) as Record<string, unknown>;

  const day = typeof obj.day === "string" ? obj.day : "";
  const dailyTokens =
    typeof budget.dailyTokens === "number" &&
    Number.isFinite(budget.dailyTokens)
      ? budget.dailyTokens
      : 0;
  const counted =
    typeof usage.counted === "number" && Number.isFinite(usage.counted)
      ? usage.counted
      : 0;
  const remaining =
    typeof usage.remaining === "number" && Number.isFinite(usage.remaining)
      ? usage.remaining
      : typeof budget.remainingTokens === "number" &&
          Number.isFinite(budget.remainingTokens)
        ? budget.remainingTokens
        : Math.max(0, dailyTokens - counted);
  const percentUsed =
    typeof usage.percentUsed === "number" && Number.isFinite(usage.percentUsed)
      ? usage.percentUsed
      : dailyTokens > 0
        ? Math.min(100, Math.round((counted / dailyTokens) * 100))
        : 100;

  const thresholds = Array.isArray(budget.thresholds)
    ? budget.thresholds.filter((n): n is number => typeof n === "number")
    : [];
  const pausedNotice =
    typeof budget.pausedNotice === "string"
      ? budget.pausedNotice
      : typeof obj.pausedNotice === "string"
        ? obj.pausedNotice
        : undefined;
  const resetsAt =
    typeof budget.resetsAt === "string"
      ? budget.resetsAt
      : typeof obj.resetsAt === "string"
        ? obj.resetsAt
        : undefined;

  let suggestion: BackgroundBudgetView["suggestion"];
  if (obj.suggestion && typeof obj.suggestion === "object") {
    const sug = obj.suggestion as Record<string, unknown>;
    if (typeof sug.id === "string") {
      const recommendedDailyTokens =
        typeof sug.recommendedDailyTokens === "number"
          ? sug.recommendedDailyTokens
          : typeof sug.dailyTokens === "number"
            ? sug.dailyTokens
            : undefined;
      suggestion = {
        id: sug.id,
        day:
          typeof sug.day === "string"
            ? sug.day
            : typeof sug.createdAt === "string"
              ? sug.createdAt
              : day,
        ...(typeof sug.message === "string" ? { message: sug.message } : {}),
        ...(recommendedDailyTokens !== undefined
          ? { recommendedDailyTokens }
          : {}),
      };
    }
  }

  return {
    day,
    dailyTokens,
    thresholds,
    paused: Boolean(budget.paused),
    ...(pausedNotice !== undefined ? { pausedNotice } : {}),
    ...(resetsAt !== undefined ? { resetsAt } : {}),
    usage: {
      counted,
      remaining,
      percentUsed,
    },
    ...(suggestion ? { suggestion } : {}),
  };
}

export interface RuntimeAttachment {
  mediaType?: string;
  name?: string;
  previewUrl?: string;
}

export interface RuntimeMessage {
  id?: string;
  role: "user" | "assistant" | "tool" | string;
  text?: string;
  thinking?: string;
  toolName?: string;
  toolCallId?: string;
  isError?: boolean;
  attachments?: RuntimeAttachment[];
}

export interface ToolStep {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  output?: string;
}

export type ChatMessage =
  | {
      id: string;
      role: "user";
      text: string;
      attachments?: RuntimeAttachment[];
    }
  | {
      id: string;
      role: "assistant";
      text: string;
      thinking?: string;
      tools?: ToolStep[];
    };

export type ChatTarget =
  | { kind: "main" }
  | { kind: "new" }
  | { kind: "session"; id: string };

export interface SessionSummary {
  thebeSessionId: string;
  runtimeId?: string;
  title?: string;
  createdAt?: string;
  updatedAt?: string;
  lastActiveAt?: string;
  parentThebeSessionId?: string;
  status?: "idle" | "running" | "awaiting_permission";
  streaming?: boolean;
}

export interface SessionHistory {
  sessionId: string | null;
  initialized: boolean;
  messages: ChatMessage[];
}

export type AuditResult = "ok" | "error" | "denied";

export interface AuditQuery {
  limit?: number;
  cursor?: string;
  sessionId?: string;
  method?: string;
  identity?: string;
  result?: AuditResult;
}

/** Builds the audit list query from the filters that are set. */
export function auditQueryString(query: AuditQuery = {}): string {
  const params = new URLSearchParams();
  if (query.limit) params.set("limit", String(query.limit));
  if (query.cursor) params.set("cursor", query.cursor);
  if (query.sessionId?.trim()) params.set("sessionId", query.sessionId.trim());
  if (query.method?.trim()) params.set("method", query.method.trim());
  if (query.identity?.trim()) params.set("identity", query.identity.trim());
  if (query.result) params.set("result", query.result);
  const value = params.toString();
  return value ? `?${value}` : "";
}

export interface PendingPermissionItem {
  id: string;
  sessionId: string;
  toolName: string;
  title?: string;
  reason?: string;
  argsSummary?: string;
  requestedAt?: string;
  rememberScopes?: string[];
  risk?: "high" | "standard";
}

export interface PromptFileInput {
  mode?: "inline" | "reference" | "lines";
  mediaType: string;
  data?: string;
  filename?: string;
  path?: string;
}

export interface SendMessageOptions {
  mode?: "prompt" | "steer" | "followUp";
  model?: ModelRef;
  thinking?: ThinkingLevel;
  files?: PromptFileInput[];
}

export type TicketReplyInput =
  | { permissionId: string; permissionDecision: "allow" | "deny" }
  | { placementId: string; placementDecision: "allow" | "deny" }
  | { attentionId: string; answer: string }
  | { attentionId: string; decision: "accept" | "reject"; answer?: string };

export interface SseParser {
  push(chunk: string): void;
  flush(): void;
}

export type SseHandler = (
  event: Record<string, unknown>,
  eventId?: number
) => void;

type RequestOptions = {
  method?: string;
  body?: unknown;
  timeout?: number | null;
  signal?: AbortSignal;
};

function normalizeServerMessage(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  return trimmed.length > maxServerMessageLength
    ? trimmed.slice(0, maxServerMessageLength)
    : trimmed;
}

export function trimToolOutput(
  value: unknown,
  maxLength = maxToolOutputLength
): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxLength - 1))}…`;
}

export function normalizeTranscript(
  rawMessages: readonly RuntimeMessage[]
): ChatMessage[] {
  if (!Array.isArray(rawMessages)) return [];
  const result: ChatMessage[] = [];
  let pendingTools: ToolStep[] = [];
  let pendingThinking: string[] = [];
  let pendingId = "";

  function upsertTool(list: ToolStep[], entry: ToolStep) {
    const idx = list.findIndex((item) => item.id === entry.id);
    if (idx === -1) {
      list.push(entry);
    } else {
      list[idx] = { ...list[idx]!, ...entry };
    }
  }

  function flushPending() {
    if (pendingTools.length === 0 && pendingThinking.length === 0) return;
    const last = result.at(-1);
    if (last && last.role === "assistant") {
      if (pendingThinking.length > 0) {
        const joined = pendingThinking.join("\n\n");
        last.thinking = last.thinking
          ? `${last.thinking}\n\n${joined}`
          : joined;
      }
      if (pendingTools.length > 0) {
        const merged = last.tools ? [...last.tools] : [];
        for (const tool of pendingTools) upsertTool(merged, tool);
        last.tools = merged;
      }
    } else {
      const item: Extract<ChatMessage, { role: "assistant" }> = {
        id: pendingId || `assistant-${result.length}`,
        role: "assistant",
        text: "",
      };
      if (pendingThinking.length > 0) {
        item.thinking = pendingThinking.join("\n\n");
      }
      if (pendingTools.length > 0) {
        item.tools = pendingTools;
      }
      result.push(item);
    }
    pendingTools = [];
    pendingThinking = [];
    pendingId = "";
  }

  for (let i = 0; i < rawMessages.length; i += 1) {
    const message = rawMessages[i];
    if (!message || typeof message !== "object") continue;

    if (message.role === "user") {
      flushPending();
      const text = typeof message.text === "string" ? message.text : "";
      const attachments = Array.isArray(message.attachments)
        ? message.attachments.filter(
            (item: RuntimeAttachment) => item && typeof item === "object"
          )
        : [];
      if (text.trim() || attachments.length > 0) {
        result.push({
          id:
            typeof message.id === "string" && message.id
              ? message.id
              : `user-${i}`,
          role: "user",
          text,
          ...(attachments.length > 0 ? { attachments } : {}),
        });
      }
      continue;
    }

    if (message.role === "tool") {
      const toolId =
        (typeof message.toolCallId === "string" && message.toolCallId) ||
        (typeof message.id === "string" && message.id) ||
        `tool-${i}`;
      const name =
        (typeof message.toolName === "string" && message.toolName.trim()) ||
        "tool";
      const output = trimToolOutput(message.text);
      const entry: ToolStep = {
        id: toolId,
        name,
        status: message.isError ? "error" : "done",
        ...(output ? { output } : {}),
      };
      upsertTool(pendingTools, entry);
      if (!pendingId) pendingId = `assistant-tool-${toolId}`;
      continue;
    }

    if (message.role === "assistant") {
      const text = typeof message.text === "string" ? message.text : "";
      const hasText = text.trim().length > 0;
      const thinking =
        typeof message.thinking === "string" ? message.thinking.trim() : "";

      if (!hasText) {
        if (thinking) {
          pendingThinking.push(thinking);
          if (!pendingId && typeof message.id === "string" && message.id) {
            pendingId = message.id;
          }
        }
        continue;
      }

      const allThinking = [...pendingThinking, ...(thinking ? [thinking] : [])];
      const item: Extract<ChatMessage, { role: "assistant" }> = {
        id:
          typeof message.id === "string" && message.id
            ? message.id
            : `assistant-${i}`,
        role: "assistant",
        text,
      };
      if (allThinking.length > 0) {
        item.thinking = allThinking.join("\n\n");
      }
      if (pendingTools.length > 0) {
        item.tools = pendingTools;
      }
      pendingTools = [];
      pendingThinking = [];
      pendingId = "";
      result.push(item);
    }
  }

  flushPending();
  return result;
}

export class AgentResponseError extends Error {
  status: number;
  serverMessage: string;
  code: string;

  constructor(
    status: number,
    {
      serverMessage = "",
      code = "",
    }: { serverMessage?: unknown; code?: unknown } = {}
  ) {
    const normalized = normalizeServerMessage(serverMessage);
    super(
      normalized
        ? `Agent returned ${status}: ${normalized}`
        : `Agent returned ${status}`
    );
    this.name = "AgentResponseError";
    this.status = status;
    this.serverMessage = normalized;
    this.code = typeof code === "string" ? code : "";
  }
}

export function connectionError(cause: unknown): string {
  const error = cause as { status?: number; name?: string } | null | undefined;
  switch (error?.status) {
    case 401:
      return translate("Core token 无效，请检查后重试。");
    case 403:
      return translate(
        "此 token 无权访问网页端，请使用 Core 的完整访问 token。"
      );
    case 503:
      return translate("Agent 暂时不可用，稍后再试。");
    default:
      if (error?.name === "TimeoutError")
        return translate("连接超时，请重试。");
      if (cause instanceof AgentResponseError) {
        return cause.serverMessage
          ? translate("Agent 返回错误 {status}：{message}", {
              status: cause.status,
              message: cause.serverMessage,
            })
          : translate("Agent 返回错误 {status}。", { status: cause.status });
      }
      return translate("无法连接 Agent，请检查网络后重试。");
  }
}

export type SettingsSectionState =
  | "ready"
  | "unavailable"
  | "forbidden"
  | "error";

/** Maps a failed settings request to the state a settings section renders. */
export function settingsSectionState(error: unknown): SettingsSectionState {
  if (!error) return "ready";
  const { status, code, serverMessage } = error as {
    status?: number;
    code?: string;
    serverMessage?: string;
  };
  if (status === 401 || status === 403) return "forbidden";
  if (
    status === 503 &&
    (code === "im_unavailable" ||
      /unavailable/i.test(String(serverMessage ?? "")))
  ) {
    return "unavailable";
  }
  return "error";
}

export function sendError(error: unknown): string {
  if (error instanceof AgentResponseError) {
    if (error.status < 500 || error.status === 503 || error.serverMessage) {
      return connectionError(error);
    }
  }
  return translate("无法确认消息是否发出。请先刷新历史，再决定是否重发。");
}

export function createSseParser(onEvent: SseHandler): SseParser {
  let buffer = "";
  let eventType = "";
  let eventId: number | undefined;
  let dataLines: string[] = [];

  function dispatch() {
    if (dataLines.length === 0) {
      eventType = "";
      eventId = undefined;
      return;
    }
    const raw = dataLines.join("\n");
    const fallbackType = eventType;
    const id = eventId;
    dataLines = [];
    eventType = "";
    eventId = undefined;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return;
      if (!("type" in parsed) && fallbackType) {
        onEvent({ type: fallbackType, ...parsed }, id);
      } else {
        onEvent(parsed, id);
      }
    } catch {
      // Ignore malformed JSON payloads in SSE frames.
    }
  }

  function processLine(rawLine: string) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line === "") {
      dispatch();
      return;
    }
    if (line.startsWith(":")) {
      return;
    }
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") {
      eventType = value;
    } else if (field === "id" && /^\d+$/.test(value)) {
      const id = Number(value);
      if (Number.isSafeInteger(id)) eventId = id;
    } else if (field === "data") {
      dataLines.push(value);
    }
  }

  return {
    push(chunk: string) {
      if (!chunk) return;
      buffer += chunk;
      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        processLine(line);
        newlineIndex = buffer.indexOf("\n");
      }
    },
    flush() {
      if (buffer.length > 0) {
        processLine(buffer);
        buffer = "";
      }
      dispatch();
    },
  };
}

export function createAgentClient(token: string) {
  const lifetime = new AbortController();
  let mainSessionId = "thebe-main";

  async function request(
    path: string,
    options: RequestOptions = {}
  ): Promise<any> {
    const { method = "GET", body, timeout = readTimeout, signal } = options;
    const signals: AbortSignal[] = [lifetime.signal];
    if (timeout !== null) signals.push(AbortSignal.timeout(timeout));
    if (signal) signals.push(signal);
    const response = await fetch(path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        Accept: "application/json",
        "X-Thebe-Token": token,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      mode: "same-origin",
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.any(signals),
    });
    if (!response.ok) {
      let serverMessage = "";
      let code = "";
      try {
        const payload = (await response.json()) as {
          error?: unknown;
          code?: unknown;
        } | null;
        if (payload && typeof payload === "object") {
          if (typeof payload.error === "string") serverMessage = payload.error;
          if (typeof payload.code === "string") code = payload.code;
        }
      } catch {
        // Non-JSON or empty error body.
      }
      throw new AgentResponseError(response.status, { serverMessage, code });
    }
    return response.json();
  }

  async function loadSessionMessages(
    sessionId: string,
    signal?: AbortSignal
  ): Promise<ChatMessage[]> {
    const path = `/v1/session/${encodeURIComponent(sessionId)}/message`;
    const raw: RuntimeMessage[] = [];
    const query = new URLSearchParams({ limit: "200" });
    for (;;) {
      const page = await request(`${path}?${query}`, { signal });
      if (Array.isArray(page?.messages)) {
        raw.push(...page.messages);
      }
      if (!page?.hasMore) return normalizeTranscript(raw);
      const cursor = page.messages.at(-1)?.id;
      if (!cursor || cursor === query.get("after")) {
        throw new Error("Message cursor did not advance");
      }
      query.set("after", String(cursor));
    }
  }

  async function sessionHistory(
    target: ChatTarget | null | undefined,
    signal?: AbortSignal
  ): Promise<SessionHistory> {
    if (!target || target.kind === "new") {
      return { sessionId: null, initialized: false, messages: [] };
    }
    if (target.kind === "main") {
      const session = await request(mainSessionPath, { signal });
      if (typeof session?.id === "string" && session.id) {
        mainSessionId = session.id;
      }
      if (!session?.initialized) {
        return { sessionId: mainSessionId, initialized: false, messages: [] };
      }
      const messages = await loadSessionMessages(mainSessionId, signal);
      return { sessionId: mainSessionId, initialized: true, messages };
    }
    const messages = await loadSessionMessages(target.id, signal);
    return { sessionId: target.id, initialized: true, messages };
  }

  async function history(signal?: AbortSignal): Promise<ChatMessage[]> {
    const result = await sessionHistory({ kind: "main" }, signal);
    return result.messages;
  }

  async function listSessions(signal?: AbortSignal): Promise<SessionSummary[]> {
    const data = await request("/v1/session", { signal });
    if (!Array.isArray(data?.sessions)) return [];
    return data.sessions.filter(Boolean);
  }

  async function forkSession(
    sessionId: string,
    entryId?: string
  ): Promise<SessionSummary> {
    return request(`/v1/session/${encodeURIComponent(sessionId)}/fork`, {
      method: "POST",
      body: { mode: "new_session", ...(entryId ? { messageId: entryId } : {}) },
    });
  }

  async function createSession(
    { title, model }: { title?: string; model?: ModelRef } = {},
    signal?: AbortSignal
  ): Promise<SessionSummary> {
    const body: Record<string, unknown> = {};
    if (typeof title === "string" && title.trim()) {
      body.title = title.trim();
    }
    if (model && model.providerId && model.modelId) {
      body.model = {
        providerId: model.providerId,
        modelId: model.modelId,
      };
    }
    return request("/v1/session", { method: "POST", body, signal });
  }

  async function renameSession(
    sessionId: string,
    title: string
  ): Promise<SessionSummary> {
    return request(`/v1/session/${encodeURIComponent(sessionId)}`, {
      method: "PATCH",
      body: { title },
    });
  }

  async function deleteSession(sessionId: string): Promise<{ ok: boolean }> {
    return request(`/v1/session/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    });
  }

  async function sendMessage(
    target: ChatTarget | null | undefined,
    text: string,
    options: SendMessageOptions = {}
  ): Promise<{
    text?: string;
    tools?: unknown;
    thebeSessionId?: string;
  }> {
    const files =
      Array.isArray(options.files) && options.files.length > 0
        ? options.files
        : undefined;
    if (!target || target.kind === "main") {
      const body: Record<string, unknown> = { text, mode: options.mode };
      if (files) body.files = files;
      if (options.model && options.model.providerId && options.model.modelId) {
        body.model = {
          providerId: options.model.providerId,
          modelId: options.model.modelId,
        };
      }
      if (typeof options.thinking === "string" && options.thinking) {
        body.thinking = options.thinking;
      }
      return request(`${mainSessionPath}/messages`, {
        method: "POST",
        body,
        timeout: null,
      });
    }
    const body: Record<string, unknown> = { text, mode: options.mode };
    if (files) body.files = files;
    const sessionId = (target as { id: string }).id;
    return request(`/v1/session/${encodeURIComponent(sessionId)}/prompt`, {
      method: "POST",
      body,
      timeout: null,
    });
  }

  async function interruptSession(
    target: ChatTarget | null | undefined
  ): Promise<{ ok: boolean }> {
    if (!target || target.kind === "main") {
      return request(`${mainSessionPath}/interrupt`, { method: "POST" });
    }
    const sessionId = (target as { id: string }).id;
    return request(`/v1/session/${encodeURIComponent(sessionId)}/interrupt`, {
      method: "POST",
    });
  }

  async function logCursorFor(
    sessionId: string,
    signal?: AbortSignal
  ): Promise<number> {
    try {
      const data = await request(
        `/v1/session/${encodeURIComponent(sessionId)}/log`,
        { signal }
      );
      return typeof data?.next === "number" ? data.next : 0;
    } catch {
      return 0;
    }
  }

  async function logCursor(signal?: AbortSignal): Promise<number> {
    return logCursorFor(mainSessionId, signal);
  }

  async function streamSessionLogFor(
    sessionId: string,
    after: number,
    onEvent: SseHandler,
    signal?: AbortSignal
  ): Promise<void> {
    let cursor =
      typeof after === "number" && Number.isFinite(after) && after >= 0
        ? Math.floor(after)
        : 0;
    const combined = signal
      ? AbortSignal.any([signal, lifetime.signal])
      : lifetime.signal;
    let backoff = 300;
    while (!combined.aborted) {
      const path = `/v1/session/${encodeURIComponent(sessionId)}/log?follow=true&after=${cursor}`;
      await stream(
        path,
        (event, id) => {
          if (id !== undefined) {
            if (id < cursor) return;
            cursor = id + 1;
          }
          backoff = 300;
          onEvent(event);
        },
        combined
      );
      if (!signal || combined.aborted) return;
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          combined.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, backoff);
        combined.addEventListener("abort", done, { once: true });
      });
      backoff = Math.min(4000, backoff * 2);
    }
  }

  async function stream(
    path: string,
    onEvent: SseHandler,
    signal?: AbortSignal
  ): Promise<void> {
    const signals = [lifetime.signal];
    if (signal) signals.push(signal);
    const combined = AbortSignal.any(signals);
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    try {
      const response = await fetch(path, {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          "X-Thebe-Token": token,
        },
        mode: "same-origin",
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        signal: combined,
      });
      if (!response.ok || !response.body) return;
      reader = response.body.getReader();
      const decoder = new TextDecoder();
      const parser = createSseParser(onEvent);
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) parser.push(decoder.decode(value, { stream: true }));
      }
      const tail = decoder.decode();
      if (tail) parser.push(tail);
      parser.flush();
    } catch {
      // Best-effort live stream: never propagate aborts or stream closure.
    } finally {
      if (reader) {
        try {
          await reader.cancel();
        } catch {
          // Stream already closed.
        }
      }
    }
  }

  async function streamSessionLog(
    after: number,
    onEvent: SseHandler,
    signal?: AbortSignal
  ): Promise<void> {
    return streamSessionLogFor(mainSessionId, after, onEvent, signal);
  }

  /**
   * Follows a Ticket's execution log from `after` until the Ticket completes.
   * The cursor advances from the SSE ids, so a reconnect never repeats events.
   */
  async function streamTicketLog(
    ticketId: string,
    after: number,
    onEvent: SseHandler,
    signal?: AbortSignal
  ): Promise<void> {
    let cursor =
      typeof after === "number" && Number.isFinite(after) && after >= 0
        ? Math.floor(after)
        : 0;
    const combined = signal
      ? AbortSignal.any([signal, lifetime.signal])
      : lifetime.signal;
    let backoff = 300;
    while (!combined.aborted) {
      let finished = false;
      await stream(
        `/v1/tickets/${encodeURIComponent(ticketId)}/log?follow=true&after=${cursor}`,
        (event, id) => {
          if (id !== undefined) {
            if (id < cursor) return;
            cursor = id + 1;
          }
          backoff = 300;
          if (event.type === "ticket_completed") finished = true;
          onEvent(event);
        },
        combined
      );
      if (finished || combined.aborted) return;
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          combined.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, backoff);
        combined.addEventListener("abort", done, { once: true });
      });
      backoff = Math.min(4000, backoff * 2);
    }
  }

  async function listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    try {
      const data = await request("/v1/model", { signal });
      return Array.isArray(data?.models) ? data.models : [];
    } catch {
      return [];
    }
  }

  async function setSessionModel(
    sessionId: string,
    model: ModelRef
  ): Promise<{ ok: boolean }> {
    return request(`/v1/session/${encodeURIComponent(sessionId)}/model`, {
      method: "POST",
      body: {
        model: {
          providerId: model.providerId,
          modelId: model.modelId,
        },
      },
    });
  }

  async function setSessionThinking(
    sessionId: string,
    level: ThinkingLevel
  ): Promise<{
    ok: boolean;
    thinking?: { level: ThinkingLevel; availableLevels?: ThinkingLevel[] };
  }> {
    return request(`/v1/session/${encodeURIComponent(sessionId)}/thinking`, {
      method: "POST",
      body: { level },
    });
  }

  async function listPermissions(
    signal?: AbortSignal
  ): Promise<PendingPermissionItem[]> {
    try {
      const data = await request("/v1/permissions", { signal });
      return Array.isArray(data?.permissions) ? data.permissions : [];
    } catch {
      return [];
    }
  }

  async function resolvePermission(
    permissionId: string,
    {
      response,
      remember = false,
    }: { response: "allow" | "deny"; remember?: boolean }
  ): Promise<{ ok: boolean }> {
    return request(
      `/v1/permissions/${encodeURIComponent(permissionId)}/resolve`,
      {
        method: "POST",
        body: { response, remember: Boolean(remember) },
      }
    );
  }

  const enc = encodeURIComponent;
  const put = (path: string, body: unknown) =>
    request(path, { method: "PUT", body });
  const patch = (path: string, body: unknown) =>
    request(path, { method: "PATCH", body });
  const post = (path: string, body: unknown) =>
    request(path, { method: "POST", body });
  const del = (path: string) => request(path, { method: "DELETE" });
  const sessionPath = (id: string) => `/v1/session/${enc(id)}`;
  const workerPath = (id: string) => `/v1/subagents/${enc(id)}`;
  const providerPath = (id: string) => `/v1/provider/${enc(id)}`;

  return {
    close: () => lifetime.abort(),
    getNotificationSettings: () => request("/v1/notifications/settings"),
    putNotificationSettings: (settings: unknown) =>
      put("/v1/notifications/settings", { settings }),
    listNotificationChannels: () => request("/v1/notifications/channels"),
    getNotificationConfig: () => request("/v1/notifications/config"),
    putNotificationConfig: (config: unknown) =>
      put("/v1/notifications/config", { config }),
    getNotificationStatus: () => request("/v1/notifications/status"),
    getNotificationHistory: () => request("/v1/notifications/history"),
    getApprovalHistory: () => request("/v1/notifications/approvals"),
    listPendingNotificationPermissions: () => request("/v1/permissions"),
    listActivityApprovals: () =>
      request("/v1/activity?source=approval&group=needs_approval&limit=100"),
    getActivity: (id: string) => request(`/v1/activity/${enc(id)}`),
    denyActivity: (id: string) => post(`/v1/activity/${enc(id)}/deny`, {}),
    approveActivity: (item: Record<string, any>) =>
      post("/v1/action", {
        actionId: item.actionId,
        resource: item.resource,
        diagnosisRunId: item.diagnosisRunId,
        idempotencyKey: item.idempotencyKey,
        approval: { approved: true, client: "web" },
      }),
    testNotificationTarget: (targetId: string) =>
      post("/v1/notifications/test", { targetId }),
    getQuietHours: () => request("/v1/push/quiet-hours"),
    putQuietHours: (quietHours: unknown) =>
      put("/v1/push/quiet-hours", { quietHours: quietHours ?? null }),
    listDevices: () => request("/v1/devices"),
    deleteDevice: (id: string) => del(`/v1/devices/${enc(id)}`),
    getPushIdentity: () => request("/v1/push/identity"),
    listManagedPushDevices: () => request("/v1/push/devices"),
    createPushInvitation: () => post("/v1/push/invitations", {}),
    updatePushDevice: (
      id: string,
      values: { alias?: string; ticketAlerts?: boolean }
    ) => patch(`/v1/push/devices/${enc(id)}`, values),
    revokePushDevice: (id: string) => del(`/v1/push/devices/${enc(id)}`),
    testPushDevice: (id: string) =>
      post(`/v1/push/devices/${enc(id)}/test`, {}),
    listImPlatforms: () => request("/v1/im/platforms"),
    listImChannels: () => request("/v1/im/channels"),
    addImChannel: (input: {
      platform: string;
      label: string;
      credentials: Record<string, string>;
    }) => post("/v1/im/channels", input),
    removeImChannel: (id: string) => del(`/v1/im/channels/${enc(id)}`),
    testImChannel: (id: string) => post(`/v1/im/channels/${enc(id)}/test`, {}),
    beginImLogin: (input: { platform: string; label: string }) =>
      post("/v1/im/logins", input),
    pollImLogin: (id: string) => request(`/v1/im/logins/${enc(id)}`),
    submitImLoginCode: (id: string, code: string) =>
      post(`/v1/im/logins/${enc(id)}/code`, { code }),
    cancelImLogin: (id: string) => del(`/v1/im/logins/${enc(id)}`),
    listImConversations: () => request("/v1/im/conversations"),
    bindIm: (input: unknown) => post("/v1/im/bind", input),
    unbindIm: (id: string) => del(`/v1/im/bind/${enc(id)}`),
    getUsageSummary: () => request("/v1/usage/summary"),
    putUsageBudget: (dailyTokens: number) =>
      put("/v1/usage/budget", { dailyTokens }),
    getAgentSettings: () => request("/v1/settings/agent"),
    patchAgentSettings: (input: Record<string, unknown>) =>
      patch("/v1/settings/agent", input),
    getIntegrationsSettings: () => request("/v1/settings/integrations"),
    putIntegrationsSettings: (input: Record<string, unknown>) =>
      put("/v1/settings/integrations", input),
    testIntegration: (service: string) =>
      post("/v1/settings/integrations/test", { service }),
    getSecuritySettings: () => request("/v1/settings/security"),
    getRuntime: () => request("/v1/runtime"),
    setRuntime: (runtime: string | null) => patch("/v1/runtime", { runtime }),
    getPermissionSettings: () => request("/v1/settings/permissions"),
    patchPermissionSettings: (mode: string) =>
      patch("/v1/settings/permissions", { mode }),
    getSourcesSettings: () =>
      request("/v1/settings/sources") as Promise<SourcesSettingsView>,
    putSourcesSettings: (input: {
      sources?: Partial<SourcesSettingsView["sources"]>;
      evalMaxPerHour?: number;
    }) =>
      put("/v1/settings/sources", input) as Promise<
        SourcesSettingsView & { restartRequired?: boolean }
      >,
    getBackgroundBudget: async () =>
      normalizeBackgroundBudget(await request("/v1/usage/summary")),
    setBackgroundBudget: async (input: {
      dailyTokens?: number;
      thresholds?: number[];
    }) => normalizeBackgroundBudget(await put("/v1/usage/budget", input)),
    listTickets: () => request("/v1/tickets?view=execution"),
    getTicket: (id: string, signal?: AbortSignal) =>
      request(`/v1/tickets/${enc(id)}/execution`, { signal }),
    streamTicketLog: (
      id: string,
      after: number,
      onEvent: SseHandler,
      signal?: AbortSignal
    ) => streamTicketLog(id, after, onEvent, signal),
    getArtifactContent: (id: string) =>
      request(`/v1/artifacts/${enc(id)}/content`),
    createTicket: (input: {
      task: string;
      title?: string;
      idempotencyKey?: string;
      criteria?: string[];
      maxIterations?: number;
      observe?: boolean;
      allowAsk?: boolean;
      reviewBeforeDone?: boolean;
      threads?: string[];
    }) => post("/v1/tickets", input),
    replyTicket: (id: string, input: TicketReplyInput) =>
      post(`/v1/tickets/${enc(id)}/reply`, input),
    controlTicket: (id: string, action: string) =>
      post(`/v1/tickets/${enc(id)}/${enc(action)}`, {}),
    noteTicket: (id: string, note: string) =>
      post(`/v1/tickets/${enc(id)}/note`, { note }),
    getPolicy: () => request("/v1/policy"),
    setPolicy: (input: {
      rules?: unknown;
      acceptMode?: unknown;
      model?: unknown;
    }) => put("/v1/policy", input),
    listDecisions: (limit = 50, signal?: AbortSignal) =>
      request(`/v1/decisions?limit=${limit}`, { signal }),
    acceptDecision: (id: string) => post(`/v1/decisions/${enc(id)}/accept`, {}),
    attachDecision: (id: string, input: { ticketId: string; note?: string }) =>
      post(`/v1/decisions/${enc(id)}/attach`, input),
    dismissDecision: (id: string, reason?: string) =>
      post(`/v1/decisions/${enc(id)}/dismiss`, reason ? { reason } : {}),
    listSubagents: (signal?: AbortSignal) =>
      request("/v1/subagents", { signal }),
    listSubagentProfiles: (signal?: AbortSignal) =>
      request("/v1/subagents/profiles", { signal }),
    listExpertLibrary: (
      params: {
        source?: "market" | "library";
        locale?: "zh" | "en";
        scene?: string;
        q?: string;
      } = {}
    ) => {
      const qs = new URLSearchParams();
      if (params.source) qs.set("source", params.source);
      if (params.locale) qs.set("locale", params.locale);
      if (params.scene) qs.set("scene", params.scene);
      if (params.q) qs.set("q", params.q);
      const suffix = qs.toString();
      return request(`/v1/subagents/library${suffix ? `?${suffix}` : ""}`, {
        timeout: 15_000,
      });
    },
    getExpertLibraryDetail: (params: {
      source?: "market" | "library";
      id: string;
      locale?: "zh" | "en";
    }) => {
      const qs = new URLSearchParams();
      if (params.source) qs.set("source", params.source);
      qs.set("id", params.id);
      if (params.locale) qs.set("locale", params.locale);
      return request(`/v1/subagents/library/detail?${qs.toString()}`, {
        timeout: 15_000,
      });
    },
    installExpertFromLibrary: (input: {
      source?: "market" | "library";
      id: string;
      locale?: "zh" | "en";
    }) => post("/v1/subagents/library/install", input),
    saveSubagentProfile: (input: {
      name: string;
      description: string;
      systemPrompt: string;
      tools?: string[];
      maxTurns?: number;
      allowWrites?: boolean;
    }) => post("/v1/subagents/profiles", input),
    deleteSubagentProfile: (name: string) =>
      del(`/v1/subagents/profiles/${enc(name)}`),
    listPersonas: () => request("/v1/subagents/personas"),
    getSubagent: (id: string, signal?: AbortSignal) =>
      request(workerPath(id), { signal }),
    startSubagent: (input: {
      parentSessionId: string;
      profileName: string;
      task: string;
    }) => post("/v1/subagents", input),
    cancelSubagent: (id: string) => post(`${workerPath(id)}/cancel`, {}),
    streamSubagent: (id: string, onEvent: SseHandler, signal?: AbortSignal) =>
      stream(`${workerPath(id)}/log`, onEvent, signal),
    getRunningSessions: (signal?: AbortSignal) =>
      request("/v1/agent/running", { signal }),
    quiesceSystem: () => post("/v1/system/quiesce", {}),
    unquiesceSystem: () => post("/v1/system/unquiesce", {}),
    reapIdleSessions: () => post("/v1/system/reap", {}),
    restartSystem: () => post("/v1/system/restart", {}),
    getSession: (id: string, signal?: AbortSignal) =>
      request(sessionPath(id), { signal }),
    getSessionContext: (id: string, signal?: AbortSignal) =>
      request(`${sessionPath(id)}/context`, { signal }),
    getSessionForkPoints: (id: string, signal?: AbortSignal) =>
      request(`${sessionPath(id)}/fork-points`, { signal }),
    getSessionPermission: (id: string, signal?: AbortSignal) =>
      request(`${sessionPath(id)}/permissions`, { signal }),
    setSessionPermission: (
      id: string,
      mode: "plan" | "manual" | "acceptEdits" | "bypassPermissions" | null
    ) => put(`${sessionPath(id)}/permissions`, { mode }),
    changeSessionHistory: (
      id: string,
      operation: "compact" | "revert" | "unrevert"
    ) => post(`${sessionPath(id)}/${enc(operation)}`, {}),
    exportSession: (id: string) => request(`${sessionPath(id)}/export`),
    listProviders: () => request("/v1/provider?all=true"),
    authorizeProvider: (id: string) =>
      post(`${providerPath(id)}/oauth/authorize`, {}),
    submitProviderCallback: (id: string, code: string) =>
      post(`${providerPath(id)}/oauth/callback`, { code }),
    saveProviderApiKey: (id: string, apiKey: string) =>
      put(`/v1/auth/${enc(id)}`, { apiKey }),
    logoutProvider: (id: string) => del(`/v1/auth/${enc(id)}`),
    getProviderConfig: (id: string) => request(`${providerPath(id)}/config`),
    putProviderConfig: (id: string, config: unknown) =>
      put(`${providerPath(id)}/config`, config),
    deleteProviderConfig: (id: string) => del(`${providerPath(id)}/config`),
    listSkills: () => request("/v1/skills"),
    getSkillContent: (name: string) =>
      request(`/v1/skills/${enc(name)}/content`),
    setSkillEnabled: (name: string, enabled: boolean) =>
      patch(`/v1/skills/${enc(name)}`, { enabled }),
    updateSkillContent: (name: string, content: string) =>
      put(`/v1/skills/${enc(name)}/content`, { content }),
    importSkill: (content: string) => post("/v1/skills", { content }),
    searchSkillDirectory: (query: string, limit = 20) =>
      request(`/v1/skills/directory?q=${enc(query)}&limit=${limit}`),
    installRemoteSkill: (input: {
      source: string;
      path?: string;
      name?: string;
    }) => post("/v1/skills/directory/install", input),
    listSchedules: () => request("/v1/schedules"),
    createSchedule: (input: unknown) => post("/v1/schedules", input),
    updateSchedule: (id: string, input: unknown) =>
      request(`/v1/schedules/${enc(id)}`, { method: "PUT", body: input }),
    setScheduleEnabled: (id: string, enabled: boolean) =>
      patch(`/v1/schedules/${enc(id)}`, { enabled }),
    deleteSchedule: (id: string) => del(`/v1/schedules/${enc(id)}`),
    runSchedule: (id: string) => post(`/v1/schedules/${enc(id)}/run`, {}),
    getMemory: () => request("/v1/memory"),
    editMemory: (target: unknown, operations: unknown) =>
      post("/v1/memory/operations", { target, operations }),
    issuePairingCode: () => post("/v1/oauth/pairing-code", {}),
    listOAuthConnections: () => request("/v1/oauth/connections"),
    revokeOAuthConnection: (id: string) =>
      del(`/v1/oauth/connections/${enc(id)}`),
    listMcpServers: () => request("/v1/extensions/mcp/servers"),
    listMcpTools: () => request("/v1/extensions/mcp/tools"),
    addMcpServer: (input: Record<string, unknown>) =>
      post("/v1/extensions/mcp/servers", input),
    setMcpServerEnabled: (name: string, enabled: boolean) =>
      patch(`/v1/extensions/mcp/servers/${enc(name)}`, { enabled }),
    removeMcpServer: (name: string) =>
      del(`/v1/extensions/mcp/servers/${enc(name)}`),
    listMachineServices: () => request("/v1/machines/services"),
    assignMachineService: (id: string, machine: string) =>
      patch(`/v1/machines/services/${enc(id)}`, { machine }),
    checkMachineService: (id: string) =>
      request(`/v1/machines/services/${enc(id)}/check`, {
        method: "POST",
        timeout: 25_000,
      }),
    getStorageSettings: () => request("/v1/settings/storage"),
    putStorageSettings: (input: { backends: unknown[]; revision: string }) =>
      put("/v1/settings/storage", input),
    listDownloads: (
      params: {
        filter?: string;
        engine?: string;
        category?: string;
        limit?: number;
      } = {}
    ) => {
      const qs = new URLSearchParams();
      if (params.filter && params.filter !== "all")
        qs.set("filter", params.filter);
      if (params.engine && params.engine !== "all")
        qs.set("engine", params.engine);
      if (params.category?.trim()) qs.set("category", params.category.trim());
      if (params.limit) qs.set("limit", String(params.limit));
      const suffix = qs.toString();
      return request(`/v1/downloads${suffix ? `?${suffix}` : ""}`);
    },
    addDownload: (input: {
      urls: string[];
      engine?: string;
      savePath?: string;
      category?: string;
      paused?: boolean;
      tool?: string;
    }) => post("/v1/downloads", input),
    pauseDownload: (hash: string) =>
      post(`/v1/downloads/${enc(hash)}/pause`, {}),
    resumeDownload: (hash: string) =>
      post(`/v1/downloads/${enc(hash)}/resume`, {}),
    removeDownload: (hash: string, deleteFiles = false) =>
      del(
        `/v1/downloads/${enc(hash)}?deleteFiles=${deleteFiles ? "true" : "false"}`
      ),
    searchResources: (params: {
      q: string;
      source?: string;
      category?: string;
      plugin?: string;
      kind?: string;
      limit?: number;
    }) => {
      const qs = new URLSearchParams({ q: params.q });
      if (params.source) qs.set("source", params.source);
      if (params.category) qs.set("category", params.category);
      if (params.plugin) qs.set("plugin", params.plugin);
      if (params.kind) qs.set("kind", params.kind);
      if (params.limit) qs.set("limit", String(params.limit));
      return request(`/v1/resources/search?${qs.toString()}`, {
        timeout: 60_000,
      });
    },
    listSqMusicPlugins: () => request("/v1/resources/sqmusic/plugins"),
    downloadSqMusic: (input: {
      plugin: string;
      id: string;
      query: string;
      quality?: string;
      kind?: "song" | "album";
    }) => post("/v1/resources/sqmusic/download", input),
    getPersonalStatus: () => request("/v1/personal/status"),
    searchCloudSaver: (q: string, lastMessageId?: string) => {
      const qs = new URLSearchParams({ q });
      if (lastMessageId) qs.set("lastMessageId", lastMessageId);
      return request(`/v1/personal/cloudsaver/search?${qs.toString()}`, {
        timeout: 60_000,
      });
    },
    getCloudSaverDouban: (
      params: {
        type?: string;
        category?: string;
        api?: string;
        limit?: number;
      } = {}
    ) => {
      const qs = new URLSearchParams();
      if (params.type) qs.set("type", params.type);
      if (params.category) qs.set("category", params.category);
      if (params.api) qs.set("api", params.api);
      if (params.limit) qs.set("limit", String(params.limit));
      const suffix = qs.toString();
      return request(
        `/v1/personal/cloudsaver/douban${suffix ? `?${suffix}` : ""}`
      );
    },
    getCloudSaverFolders: (cloudType: "115" | "quark", parentCid = "0") =>
      request(
        `/v1/personal/cloudsaver/folders?cloudType=${enc(cloudType)}&parentCid=${enc(parentCid)}`
      ),
    getCloudSaverShareInfo: (input: {
      cloudType: "115" | "quark";
      shareCode: string;
      receiveCode?: string;
    }) => post("/v1/personal/cloudsaver/share-info", input),
    saveCloudSaverShare: (input: {
      cloudType: "115" | "quark";
      shareCode: string;
      receiveCode: string;
      folderId: string;
      files: unknown[];
    }) => post("/v1/personal/cloudsaver/save", input),
    getAutoBangumiOverview: () => request("/v1/personal/autobangumi/overview"),
    searchAutoBangumi: (q: string, site = "mikan") =>
      request(`/v1/personal/autobangumi/search?q=${enc(q)}&site=${enc(site)}`, {
        timeout: 30_000,
      }),
    addAutoBangumiRss: (input: {
      url: string;
      name?: string;
      parser?: string;
    }) => post("/v1/personal/autobangumi/rss", input),
    toggleAutoBangumi: (id: number, archived: boolean) =>
      post(`/v1/personal/autobangumi/bangumi/${id}/toggle`, { archived }),
    refreshAutoBangumi: () => post("/v1/personal/autobangumi/refresh", {}),
    getQMediaSyncOverview: () => request("/v1/personal/qmediasync/overview"),
    triggerQMediaSync: (pathId: number) =>
      post("/v1/personal/qmediasync/sync", { pathId }),
    getQuarkAutoSaveTasks: () => request("/v1/personal/quark-autosave/tasks"),
    addQuarkAutoSaveTask: (input: {
      taskname: string;
      shareurl: string;
      savepath: string;
      pattern?: string;
      replace?: string;
    }) => post("/v1/personal/quark-autosave/tasks", input),
    runQuarkAutoSave: () =>
      request("/v1/personal/quark-autosave/run", {
        method: "POST",
        body: {},
        timeout: 60_000,
      }),
    searchArr: (service: "radarr" | "sonarr" | "seerr", q: string) =>
      request(`/v1/personal/arr/search?service=${enc(service)}&q=${enc(q)}`),
    getArrOptions: (service: "radarr" | "sonarr") =>
      request(`/v1/personal/arr/options?service=${enc(service)}`),
    submitArrRequest: (input: {
      service: "radarr" | "sonarr" | "seerr";
      mediaType: "movie" | "tv";
      item: unknown;
      rootFolderPath?: string;
      qualityProfileId?: number;
    }) => post("/v1/personal/arr/request", input),
    listCapabilities: () => request("/v1/capabilities"),
    getPlugins: () => request("/v1/plugins"),
    getPluginRepoMeta: (input: { repo?: string; npm?: string }) => {
      const qs = new URLSearchParams();
      if (input.repo) qs.set("repo", input.repo);
      if (input.npm) qs.set("npm", input.npm);
      return request(`/v1/plugins/repo-meta?${qs.toString()}`, {
        timeout: 15_000,
      });
    },
    searchCommunityPlugins: (q = "") =>
      request(`/v1/plugins/search?q=${enc(q)}`, { timeout: 15_000 }),
    setBuiltinPlugin: (id: string, enabled: boolean) =>
      patch(`/v1/plugins/builtin/${enc(id)}`, { enabled }),
    setCodemodeMode: (mode: "on" | "only") =>
      patch("/v1/plugins/codemode-mode", { mode }),
    toggleDshBundle: (packageName: string, enabled: boolean) =>
      post("/v1/plugins/dsh/toggle", { packageName, enabled }),
    installCommunityPlugin: (
      source: string,
      scope: "user" | "project" = "user"
    ) =>
      request("/v1/plugins/install", {
        method: "POST",
        body: { source, scope },
        timeout: 120_000,
      }),
    removeCommunityPlugin: (
      source: string,
      scope: "user" | "project" = "user"
    ) =>
      request("/v1/plugins/packages", {
        method: "DELETE",
        body: { source, scope },
      }),
    updateCommunityPlugins: (source?: string) =>
      request("/v1/plugins/update", {
        method: "POST",
        body: source ? { source } : {},
        timeout: 120_000,
      }),
    listFileBackends: () => request("/v1/files/backends"),
    listFiles: (
      input: {
        backend?: string;
        path?: string;
        refresh?: boolean;
      } = {}
    ) => {
      const q = new URLSearchParams();
      if (input.backend) q.set("backend", input.backend);
      if (input.path) q.set("path", input.path);
      if (input.refresh) q.set("refresh", "1");
      const suffix = q.toString();
      return request(`/v1/files/list${suffix ? `?${suffix}` : ""}`);
    },
    readFileText: (path: string, backend = "outputs") =>
      request(`/v1/files/read?backend=${enc(backend)}&path=${enc(path)}`),
    downloadFile: async (path: string, backend = "outputs") => {
      const headers: Record<string, string> = {};
      if (token) headers["x-thebe-token"] = token;
      const res = await fetch(
        `/v1/files/download?backend=${enc(backend)}&path=${enc(path)}`,
        { headers }
      );
      if (!res.ok) {
        throw new Error(`Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const doc = (
        globalThis as unknown as {
          document?: {
            createElement: (tag: string) => {
              href: string;
              download: string;
              click: () => void;
              remove: () => void;
            };
            body?: { appendChild: (el: unknown) => void };
          };
        }
      ).document;
      if (!doc?.body) return;
      const url = URL.createObjectURL(blob);
      const a = doc.createElement("a");
      a.href = url;
      a.download = path.split("/").pop() || "download";
      doc.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    },
    mkdirFiles: (path: string, backend = "outputs") =>
      post("/v1/files/mkdir", { backend, path }),
    removeFiles: (
      dir: string,
      names: string[],
      backend = "outputs",
      recursive = true
    ) =>
      request("/v1/files", {
        method: "DELETE",
        body: { backend, dir, names, recursive },
      }),
    runSessionBash: (sessionId: string, command: string, timeoutMs = 30_000) =>
      request(`/v1/session/${enc(sessionId)}/bash`, {
        method: "POST",
        body: { command, timeoutMs },
        timeout: Math.max(40_000, timeoutMs + 5_000),
      }),
    getHomelabOverview: () => request("/v1/homelab/overview"),
    listHomelabContainers: () => request("/v1/homelab/containers"),
    getHomelabContainerStats: (id: string) =>
      request(`/v1/homelab/containers/${enc(id)}/stats`),
    getHomelabContainerLogs: (id: string, tail = 100) =>
      request(`/v1/homelab/containers/${enc(id)}/logs?tail=${tail}`),
    runHomelabContainerAction: (
      id: string,
      action: "start" | "stop" | "restart"
    ) => post(`/v1/homelab/containers/${enc(id)}/action`, { action }),
    pruneHomelabImages: (danglingOnly = true) =>
      post("/v1/homelab/containers/prune-images", { danglingOnly }),
    runPortainerStackAction: (idOrName: string, action: "start" | "stop") =>
      post(`/v1/homelab/portainer/stacks/${enc(idOrName)}/action`, { action }),
    pauseHomelabDns: (service: "pihole" | "adguard", durationSeconds = 300) =>
      post(`/v1/homelab/dns/${enc(service)}/pause`, { durationSeconds }),
    invokeCapability: (
      id: string,
      input: {
        arguments?: Record<string, unknown>;
        mode?: "direct" | "background";
        resource?: Record<string, unknown>;
      }
    ) =>
      post(
        `/v1/capabilities/${id.split("/").map(enc).join("/")}/invoke`,
        input
      ),
    listCapabilityRuns: () => request("/v1/capabilities/runs"),
    getCapabilityRun: (runId: string) =>
      request(`/v1/capabilities/runs/${enc(runId)}`),
    /** A diagnosis may wait on the provider and then a model, so it needs its own deadline. */
    diagnoseContainer: (
      id: string,
      input: { name?: string; provider?: string; question?: string } = {}
    ) =>
      request("/v1/diagnosis", {
        method: "POST",
        body: {
          resource: {
            kind: "container",
            id,
            ...(input.name ? { name: input.name } : {}),
            provider: input.provider ?? "unknown",
          },
          ...(input.question?.trim()
            ? { question: input.question.trim() }
            : {}),
        },
        timeout: 90_000,
      }),
    getDiagnosis: (runId: string) => request(`/v1/diagnosis/${enc(runId)}`),
    /** A recommendation becomes a real write only after the person confirms it in the Web UI. */
    runApprovedAction: (input: {
      actionId: string;
      resource: unknown;
      diagnosisRunId?: string;
      idempotencyKey?: string;
    }) =>
      post("/v1/action", {
        ...input,
        approval: { approved: true, client: "web" },
      }),
    health: () => request("/v1/health"),
    systemStatus: () => request("/v1/system/status"),
    listAudit: (query: AuditQuery = {}, signal?: AbortSignal) =>
      request(`/v1/audit${auditQueryString(query)}`, { signal }),
    getAudit: (id: string) => request(`/v1/audit/${enc(id)}`),
    isolation: () => request("/v1/system/isolation"),
    telemetry: (signal?: AbortSignal) =>
      request("/v1/system/telemetry", { timeout: 5_000, signal }),
    listActivity: (limit = 30, signal?: AbortSignal) =>
      request(`/v1/activity?limit=${limit}`, { signal }),
    history,
    sessionHistory,
    listSessions,
    createSession,
    renameSession,
    forkSession,
    deleteSession,
    sendMessage,
    interruptSession,
    logCursor,
    logCursorFor,
    streamSessionLog,
    streamSessionLogFor,
    listModels,
    setSessionModel,
    setSessionThinking,
    listPermissions,
    resolvePermission,
    send: (text: string, options?: SendMessageOptions) =>
      sendMessage({ kind: "main" }, text, options),
    interrupt: () => interruptSession({ kind: "main" }),
  };
}

export type AgentClient = ReturnType<typeof createAgentClient>;

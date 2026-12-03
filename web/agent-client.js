const readTimeout = 12_000;
const mainSessionPath = "/v1/main-session";
const maxServerMessageLength = 240;

function normalizeServerMessage(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  return trimmed.length > maxServerMessageLength
    ? trimmed.slice(0, maxServerMessageLength)
    : trimmed;
}

export class AgentResponseError extends Error {
  constructor(status, { serverMessage = "", code = "" } = {}) {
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

export function connectionError(error) {
  switch (error?.status) {
    case 401:
      return "Core token 无效，请检查后重试。";
    case 403:
      return "此 token 无权访问网页端，请使用 Core 的完整访问 token。";
    case 503:
      return "Agent 暂时不可用，稍后再试。";
    default:
      if (error?.name === "TimeoutError") return "连接超时，请重试。";
      if (error instanceof AgentResponseError) {
        return error.serverMessage
          ? `Agent 返回错误 ${error.status}：${error.serverMessage}`
          : `Agent 返回错误 ${error.status}。`;
      }
      return "无法连接 Agent，请检查网络后重试。";
  }
}

export function sendError(error) {
  if (error instanceof AgentResponseError) {
    if (error.status < 500 || error.status === 503 || error.serverMessage) {
      return connectionError(error);
    }
  }
  return "无法确认消息是否发出。请先刷新历史，再决定是否重发。";
}

export function createSseParser(onEvent) {
  let buffer = "";
  let eventType = "";
  let dataLines = [];

  function dispatch() {
    if (dataLines.length === 0) {
      eventType = "";
      return;
    }
    const raw = dataLines.join("\n");
    const fallbackType = eventType;
    dataLines = [];
    eventType = "";
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return;
      if (!("type" in parsed) && fallbackType) {
        onEvent({ type: fallbackType, ...parsed });
      } else {
        onEvent(parsed);
      }
    } catch {
      // Ignore malformed JSON payloads in SSE frames.
    }
  }

  function processLine(rawLine) {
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
    } else if (field === "data") {
      dataLines.push(value);
    }
  }

  return {
    push(chunk) {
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

export function createAgentClient(token) {
  const lifetime = new AbortController();
  let mainSessionId = "thebe-main";

  async function request(path, options = {}) {
    const { method = "GET", body, timeout = readTimeout, signal } = options;
    const signals = [lifetime.signal];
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
        const payload = await response.json();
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

  async function history(signal) {
    const session = await request(mainSessionPath, { signal });
    if (typeof session?.id === "string" && session.id) {
      mainSessionId = session.id;
    }
    if (!session.initialized) return [];
    const path = `/v1/session/${encodeURIComponent(session.id)}/message`;
    const messages = [];
    const query = new URLSearchParams({ limit: "200" });
    for (;;) {
      const page = await request(`${path}?${query}`, { signal });
      for (const message of page.messages) {
        if (
          (message.role === "user" || message.role === "assistant") &&
          message.text?.trim()
        ) {
          messages.push({
            id: message.id,
            role: message.role,
            text: message.text,
          });
        }
      }
      if (!page.hasMore) return messages;
      const cursor = page.messages.at(-1)?.id;
      if (!cursor || cursor === query.get("after"))
        throw new Error("Message cursor did not advance");
      query.set("after", cursor);
    }
  }

  async function logCursor(signal) {
    try {
      const data = await request(
        `/v1/session/${encodeURIComponent(mainSessionId)}/log`,
        { signal }
      );
      return typeof data?.next === "number" ? data.next : 0;
    } catch {
      return 0;
    }
  }

  async function streamSessionLog(after, onEvent, signal) {
    const signals = [lifetime.signal];
    if (signal) signals.push(signal);
    const combined = AbortSignal.any(signals);
    const cursor =
      typeof after === "number" && Number.isFinite(after) && after >= 0
        ? Math.floor(after)
        : 0;
    const path = `/v1/session/${encodeURIComponent(mainSessionId)}/log?follow=true&after=${cursor}`;
    let reader = null;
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

  return {
    close: () => lifetime.abort(),
    health: () => request("/v1/health"),
    systemStatus: () => request("/v1/system/status"),
    isolation: () => request("/v1/system/isolation"),
    history,
    logCursor,
    streamSessionLog,
    send: (text) =>
      request(`${mainSessionPath}/messages`, {
        method: "POST",
        body: { text },
        timeout: null,
      }),
    interrupt: () =>
      request(`${mainSessionPath}/interrupt`, { method: "POST" }),
  };
}

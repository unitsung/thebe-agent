import { translate } from "../i18n/index.js";

const readTimeout = 12_000;
const mainSessionPath = "/v1/main-session";
const maxServerMessageLength = 240;
const maxToolOutputLength = 2000;

function normalizeServerMessage(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  return trimmed.length > maxServerMessageLength
    ? trimmed.slice(0, maxServerMessageLength)
    : trimmed;
}

export function trimToolOutput(value, maxLength = maxToolOutputLength) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxLength - 1))}…`;
}

export function normalizeTranscript(rawMessages) {
  if (!Array.isArray(rawMessages)) return [];
  const result = [];
  let pendingTools = [];
  let pendingThinking = [];
  let pendingId = "";

  function upsertTool(list, entry) {
    const idx = list.findIndex((item) => item.id === entry.id);
    if (idx === -1) {
      list.push(entry);
    } else {
      list[idx] = { ...list[idx], ...entry };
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
      const item = {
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
        ? message.attachments.filter((item) => item && typeof item === "object")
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
      const entry = {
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
      const item = {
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
      if (error instanceof AgentResponseError) {
        return error.serverMessage
          ? translate("Agent 返回错误 {status}：{message}", {
              status: error.status,
              message: error.serverMessage,
            })
          : translate("Agent 返回错误 {status}。", { status: error.status });
      }
      return translate("无法连接 Agent，请检查网络后重试。");
  }
}

/** Maps a failed settings request to the state a settings section renders. */
export function settingsSectionState(error) {
  if (!error) return "ready";
  const status = error.status;
  if (status === 401 || status === 403) return "forbidden";
  if (
    status === 503 &&
    (error.code === "im_unavailable" ||
      /unavailable/i.test(String(error.serverMessage ?? "")))
  ) {
    return "unavailable";
  }
  return "error";
}

export function sendError(error) {
  if (error instanceof AgentResponseError) {
    if (error.status < 500 || error.status === 503 || error.serverMessage) {
      return connectionError(error);
    }
  }
  return translate("无法确认消息是否发出。请先刷新历史，再决定是否重发。");
}

export function createSseParser(onEvent) {
  let buffer = "";
  let eventType = "";
  let eventId;
  let dataLines = [];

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
    } else if (field === "id" && /^\d+$/.test(value)) {
      const id = Number(value);
      if (Number.isSafeInteger(id)) eventId = id;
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

  async function loadSessionMessages(sessionId, signal) {
    const path = `/v1/session/${encodeURIComponent(sessionId)}/message`;
    const raw = [];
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
      query.set("after", cursor);
    }
  }

  async function sessionHistory(target, signal) {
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

  async function history(signal) {
    const result = await sessionHistory({ kind: "main" }, signal);
    return result.messages;
  }

  async function listSessions(signal) {
    const data = await request("/v1/session", { signal });
    if (!Array.isArray(data?.sessions)) return [];
    return data.sessions.filter(Boolean);
  }

  async function forkSession(sessionId, entryId) {
    return request(`/v1/session/${encodeURIComponent(sessionId)}/fork`, {
      method: "POST",
      body: { mode: "new_session", ...(entryId ? { messageId: entryId } : {}) },
    });
  }

  async function createSession({ title, model } = {}, signal) {
    const body = {};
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

  async function renameSession(sessionId, title) {
    return request(`/v1/session/${encodeURIComponent(sessionId)}`, {
      method: "PATCH",
      body: { title },
    });
  }

  async function deleteSession(sessionId) {
    return request(`/v1/session/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    });
  }

  async function sendMessage(target, text, options = {}) {
    const files =
      Array.isArray(options.files) && options.files.length > 0
        ? options.files
        : undefined;
    if (!target || target.kind === "main") {
      const body = { text, mode: options.mode };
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
    const body = { text, mode: options.mode };
    if (files) body.files = files;
    return request(`/v1/session/${encodeURIComponent(target.id)}/prompt`, {
      method: "POST",
      body,
      timeout: null,
    });
  }

  async function interruptSession(target) {
    if (!target || target.kind === "main") {
      return request(`${mainSessionPath}/interrupt`, { method: "POST" });
    }
    return request(`/v1/session/${encodeURIComponent(target.id)}/interrupt`, {
      method: "POST",
    });
  }

  async function logCursorFor(sessionId, signal) {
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

  async function logCursor(signal) {
    return logCursorFor(mainSessionId, signal);
  }

  async function streamSessionLogFor(sessionId, after, onEvent, signal) {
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
      await new Promise((resolve) => {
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

  async function stream(path, onEvent, signal) {
    const signals = [lifetime.signal];
    if (signal) signals.push(signal);
    const combined = AbortSignal.any(signals);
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

  async function streamSessionLog(after, onEvent, signal) {
    return streamSessionLogFor(mainSessionId, after, onEvent, signal);
  }

  async function listModels(signal) {
    try {
      const data = await request("/v1/model", { signal });
      return Array.isArray(data?.models) ? data.models : [];
    } catch {
      return [];
    }
  }

  async function setSessionModel(sessionId, model) {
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

  async function setSessionThinking(sessionId, level) {
    return request(`/v1/session/${encodeURIComponent(sessionId)}/thinking`, {
      method: "POST",
      body: { level },
    });
  }

  async function listPermissions(signal) {
    try {
      const data = await request("/v1/permissions", { signal });
      return Array.isArray(data?.permissions) ? data.permissions : [];
    } catch {
      return [];
    }
  }

  async function resolvePermission(
    permissionId,
    { response, remember = false }
  ) {
    return request(
      `/v1/permissions/${encodeURIComponent(permissionId)}/resolve`,
      {
        method: "POST",
        body: { response, remember: Boolean(remember) },
      }
    );
  }

  const enc = encodeURIComponent;
  const put = (path, body) => request(path, { method: "PUT", body });
  const patch = (path, body) => request(path, { method: "PATCH", body });
  const post = (path, body) => request(path, { method: "POST", body });
  const del = (path) => request(path, { method: "DELETE" });
  const sessionPath = (id) => `/v1/session/${enc(id)}`;
  const workerPath = (id) => `/v1/subagents/${enc(id)}`;
  const providerPath = (id) => `/v1/provider/${enc(id)}`;

  return {
    close: () => lifetime.abort(),
    getNotificationSettings: () => request("/v1/notifications/settings"),
    putNotificationSettings: (settings) =>
      put("/v1/notifications/settings", { settings }),
    listNotificationChannels: () => request("/v1/notifications/channels"),
    getNotificationConfig: () => request("/v1/notifications/config"),
    putNotificationConfig: (config) =>
      put("/v1/notifications/config", { config }),
    getNotificationStatus: () => request("/v1/notifications/status"),
    getNotificationHistory: () => request("/v1/notifications/history"),
    getApprovalHistory: () => request("/v1/notifications/approvals"),
    listPendingNotificationPermissions: () => request("/v1/permissions"),
    listActivityApprovals: () =>
      request("/v1/activity?source=approval&group=needs_approval&limit=100"),
    getActivity: (id) => request(`/v1/activity/${enc(id)}`),
    denyActivity: (id) => post(`/v1/activity/${enc(id)}/deny`, {}),
    approveActivity: (item) =>
      post("/v1/action", {
        actionId: item.actionId,
        resource: item.resource,
        diagnosisRunId: item.diagnosisRunId,
        idempotencyKey: item.idempotencyKey,
        approval: { approved: true, client: "web" },
      }),
    testNotificationTarget: (targetId) =>
      post("/v1/notifications/test", { targetId }),
    getQuietHours: () => request("/v1/push/quiet-hours"),
    putQuietHours: (quietHours) =>
      put("/v1/push/quiet-hours", { quietHours: quietHours ?? null }),
    listDevices: () => request("/v1/devices"),
    deleteDevice: (id) => del(`/v1/devices/${enc(id)}`),
    getPushIdentity: () => request("/v1/push/identity"),
    listManagedPushDevices: () => request("/v1/push/devices"),
    createPushInvitation: () => post("/v1/push/invitations", {}),
    updatePushDevice: (id, values) =>
      patch(`/v1/push/devices/${enc(id)}`, values),
    revokePushDevice: (id) => del(`/v1/push/devices/${enc(id)}`),
    testPushDevice: (id) => post(`/v1/push/devices/${enc(id)}/test`, {}),
    listImPlatforms: () => request("/v1/im/platforms"),
    listImChannels: () => request("/v1/im/channels"),
    addImChannel: (input) => post("/v1/im/channels", input),
    removeImChannel: (id) => del(`/v1/im/channels/${enc(id)}`),
    testImChannel: (id) => post(`/v1/im/channels/${enc(id)}/test`, {}),
    beginImLogin: (input) => post("/v1/im/logins", input),
    pollImLogin: (id) => request(`/v1/im/logins/${enc(id)}`),
    submitImLoginCode: (id, code) =>
      post(`/v1/im/logins/${enc(id)}/code`, { code }),
    cancelImLogin: (id) => del(`/v1/im/logins/${enc(id)}`),
    listImConversations: () => request("/v1/im/conversations"),
    bindIm: (input) => post("/v1/im/bind", input),
    unbindIm: (id) => del(`/v1/im/bind/${enc(id)}`),
    getUsageSummary: () => request("/v1/usage/summary"),
    putUsageBudget: (dailyTokens) => put("/v1/usage/budget", { dailyTokens }),
    getAgentSettings: () => request("/v1/settings/agent"),
    patchAgentSettings: (input) => patch("/v1/settings/agent", input),
    getRuntime: () => request("/v1/runtime"),
    setRuntime: (runtime) => patch("/v1/runtime", { runtime }),
    getPermissionSettings: () => request("/v1/settings/permissions"),
    patchPermissionSettings: (mode) =>
      patch("/v1/settings/permissions", { mode }),
    listTickets: () => request("/v1/tickets?view=execution"),
    getTicket: (id, signal) =>
      request(`/v1/tickets/${enc(id)}/execution`, { signal }),
    createTicket: (input) => post("/v1/tickets", input),
    replyTicket: (id, input) => post(`/v1/tickets/${enc(id)}/reply`, input),
    controlTicket: (id, action) =>
      post(`/v1/tickets/${enc(id)}/${enc(action)}`, {}),
    noteTicket: (id, note) => post(`/v1/tickets/${enc(id)}/note`, { note }),
    listSubagents: (signal) => request("/v1/subagents", { signal }),
    listSubagentProfiles: (signal) =>
      request("/v1/subagents/profiles", { signal }),
    getSubagent: (id, signal) => request(workerPath(id), { signal }),
    startSubagent: (input) => post("/v1/subagents", input),
    cancelSubagent: (id) => post(`${workerPath(id)}/cancel`, {}),
    streamSubagent: (id, onEvent, signal) =>
      stream(`${workerPath(id)}/log`, onEvent, signal),
    getSession: (id, signal) => request(sessionPath(id), { signal }),
    getSessionContext: (id, signal) =>
      request(`${sessionPath(id)}/context`, { signal }),
    getSessionForkPoints: (id, signal) =>
      request(`${sessionPath(id)}/fork-points`, { signal }),
    getSessionPermission: (id, signal) =>
      request(`${sessionPath(id)}/permissions`, { signal }),
    setSessionPermission: (id, mode) =>
      put(`${sessionPath(id)}/permissions`, { mode }),
    changeSessionHistory: (id, operation) =>
      post(`${sessionPath(id)}/${enc(operation)}`, {}),
    exportSession: (id) => request(`${sessionPath(id)}/export`),
    listProviders: () => request("/v1/provider?all=true"),
    authorizeProvider: (id) => post(`${providerPath(id)}/oauth/authorize`, {}),
    submitProviderCallback: (id, code) =>
      post(`${providerPath(id)}/oauth/callback`, { code }),
    saveProviderApiKey: (id, apiKey) => put(`/v1/auth/${enc(id)}`, { apiKey }),
    logoutProvider: (id) => del(`/v1/auth/${enc(id)}`),
    getProviderConfig: (id) => request(`${providerPath(id)}/config`),
    putProviderConfig: (id, config) =>
      put(`${providerPath(id)}/config`, config),
    deleteProviderConfig: (id) => del(`${providerPath(id)}/config`),
    listSkills: () => request("/v1/skills"),
    getSkillContent: (name) => request(`/v1/skills/${enc(name)}/content`),
    setSkillEnabled: (name, enabled) =>
      patch(`/v1/skills/${enc(name)}`, { enabled }),
    updateSkillContent: (name, content) =>
      put(`/v1/skills/${enc(name)}/content`, { content }),
    importSkill: (content) => post("/v1/skills", { content }),
    listSchedules: () => request("/v1/schedules"),
    createSchedule: (input) => post("/v1/schedules", input),
    updateSchedule: (id, input) =>
      request(`/v1/schedules/${enc(id)}`, { method: "PUT", body: input }),
    setScheduleEnabled: (id, enabled) =>
      patch(`/v1/schedules/${enc(id)}`, { enabled }),
    deleteSchedule: (id) => del(`/v1/schedules/${enc(id)}`),
    runSchedule: (id) => post(`/v1/schedules/${enc(id)}/run`, {}),
    getMemory: () => request("/v1/memory"),
    editMemory: (target, operations) =>
      post("/v1/memory/operations", { target, operations }),
    issuePairingCode: () => post("/v1/oauth/pairing-code", {}),
    listOAuthConnections: () => request("/v1/oauth/connections"),
    revokeOAuthConnection: (id) => del(`/v1/oauth/connections/${enc(id)}`),
    listMcpServers: () => request("/v1/extensions/mcp/servers"),
    listMcpTools: () => request("/v1/extensions/mcp/tools"),
    addMcpServer: (input) => post("/v1/extensions/mcp/servers", input),
    setMcpServerEnabled: (name, enabled) =>
      patch(`/v1/extensions/mcp/servers/${enc(name)}`, { enabled }),
    removeMcpServer: (name) => del(`/v1/extensions/mcp/servers/${enc(name)}`),
    listMachineServices: () => request("/v1/machines/services"),
    assignMachineService: (id, machine) =>
      patch(`/v1/machines/services/${enc(id)}`, { machine }),
    checkMachineService: (id) =>
      request(`/v1/machines/services/${enc(id)}/check`, {
        method: "POST",
        timeout: 25_000,
      }),
    getStorageSettings: () => request("/v1/settings/storage"),
    putStorageSettings: (input) => put("/v1/settings/storage", input),
    health: () => request("/v1/health"),
    systemStatus: () => request("/v1/system/status"),
    isolation: () => request("/v1/system/isolation"),
    telemetry: (signal) =>
      request("/v1/system/telemetry", { timeout: 5_000, signal }),
    listActivity: (limit = 30, signal) =>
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
    send: (text, options) => sendMessage({ kind: "main" }, text, options),
    interrupt: () => interruptSession({ kind: "main" }),
  };
}

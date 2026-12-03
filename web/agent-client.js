const readTimeout = 12_000;
const mainSessionPath = "/v1/main-session";

class AgentResponseError extends Error {
  constructor(status) {
    super(`Agent returned ${status}`);
    this.status = status;
  }
}

export function connectionError(error) {
  switch (error.status) {
    case 401:
      return "Core token 无效，请检查后重试。";
    case 403:
      return "此 token 无权访问网页端，请使用 Core 的完整访问 token。";
    case 503:
      return "Agent 暂时不可用，稍后再试。";
    default:
      if (error.name === "TimeoutError") return "连接超时，请重试。";
      if (error instanceof AgentResponseError)
        return `Agent 返回错误 ${error.status}。`;
      return "无法连接 Agent，请检查网络后重试。";
  }
}

export function sendError(error) {
  if (error instanceof AgentResponseError && error.status < 500)
    return connectionError(error);
  return "无法确认消息是否发出。请先刷新历史，再决定是否重发。";
}

export function createAgentClient(token) {
  const lifetime = new AbortController();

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
    if (!response.ok) throw new AgentResponseError(response.status);
    return response.json();
  }

  async function history(signal) {
    const session = await request(mainSessionPath, { signal });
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

  return {
    close: () => lifetime.abort(),
    health: () => request("/v1/health"),
    systemStatus: () => request("/v1/system/status"),
    isolation: () => request("/v1/system/isolation"),
    history,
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

import { AdminApiError, apiOrigin } from "../../../shared/api.ts";
import type { AdminApi, Json } from "../../../shared/types.ts";
import type { Entry } from "../Thread.tsx";
import type { RuntimeModel } from "../../../../../src/agent/runtime/interface.ts";
import { residentTurns } from "../../../../../src/agent/conversation/main-session/resident-transcript.ts";
import { modelKey } from "../../models/model-settings.ts";

export const mainId = "thebe-main";
export const previewId = "preview";

export function sessionLabels(rows: ChatRow[], mainTitle: string) {
  const counts = new Map<string, number>([[mainTitle, 1]]);
  for (const { id, title } of rows)
    if (id !== mainId && title) counts.set(title, (counts.get(title) ?? 0) + 1);
  return new Map(
    rows.map(({ id, title }) => [
      id,
      id === mainId
        ? mainTitle
        : (counts.get(title) ?? 0) > 1
          ? title + " · " + id.slice(-8)
          : title,
    ])
  );
}
export const messagesPath = "/v1/main-session/messages";
export const isChat = (id: string) => /^thebe-chat-[a-f0-9]{32}$/.test(id);

export function chatModel(
  models: RuntimeModel[] | undefined,
  selection: string,
  allowDefault: boolean
) {
  if (!selection && !allowDefault) return;
  return models?.find(
    (model) =>
      model.available !== false && (!selection || modelKey(model) === selection)
  );
}

export function createChatId() {
  return (
    "thebe-chat-" +
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, "0")
    ).join("")
  );
}

export function sessionPath(id: string) {
  if (id !== mainId && !isChat(id)) throw new Error("Invalid conversation");
  return "/v1/session/" + id;
}

export async function chatCapabilities(token: string, signal: AbortSignal) {
  const response = await fetch(apiOrigin() + "/v1/main-session", {
    headers: { "X-Thebe-Token": token },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  if (!response.ok) throw new Error("Unavailable");
  const data = await response.json();
  const threads =
    data?.id === mainId && response.headers.get("X-Thebe-Chat-Threads") === "1";
  return {
    threads,
    turns: data?.chatTurns === true,
    management:
      threads && response.headers.get("X-Thebe-Chat-Management") === "1",
  };
}

export async function supportsChats(token: string, signal: AbortSignal) {
  return (await chatCapabilities(token, signal)).threads;
}

export type ChatRow = {
  id: string;
  title: string;
  busy: boolean;
  updated: string;
  pinned: boolean;
  archived: boolean;
};
function record(value: unknown): value is Json {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function busy(row: Json) {
  return (
    row.streaming === true ||
    row.status === "running" ||
    row.status === "awaiting_permission"
  );
}

export function chatRows(sessions: unknown): ChatRow[] {
  if (!Array.isArray(sessions)) throw new Error("Unavailable");
  const rows = new Map<string, ChatRow>();
  for (const row of sessions) {
    if (!record(row) || typeof row.thebeSessionId !== "string") continue;
    const id = row.thebeSessionId;
    if (id !== mainId && !isChat(id)) continue;
    const updated =
      typeof row.lastActiveAt === "string" ? row.lastActiveAt : "";
    const previous = rows.get(id);
    if (previous && previous.updated >= updated) continue;
    rows.set(id, {
      id,
      title: typeof row.title === "string" ? row.title.trim() : "",
      busy: busy(row),
      pinned: row.pinned === true,
      archived: row.archived === true,
      updated,
    });
  }
  return [...rows.values()].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) || b.updated.localeCompare(a.updated)
  );
}

export async function inspectChat(api: AdminApi, id: string, local: boolean) {
  let row: unknown;
  if (id === mainId) {
    const result = await api("/v1/main-session");
    if (result.id === mainId && result.initialized === false)
      return { busy: false, empty: true };
    row = result.session;
  } else {
    try {
      row = await api(sessionPath(id));
    } catch (error) {
      if (local && error instanceof AdminApiError && error.status === 404)
        return { busy: false, empty: true };
      throw error;
    }
  }
  if (
    !record(row) ||
    row.thebeSessionId !== id ||
    typeof row.streaming !== "boolean"
  )
    throw new Error("Incompatible response");
  const model =
    record(row.model) &&
    typeof row.model.providerId === "string" &&
    typeof row.model.modelId === "string"
      ? { providerId: row.model.providerId, modelId: row.model.modelId }
      : undefined;
  return { busy: busy(row), empty: false, model };
}

// Older servers silently ignore the conversation parameter. Recheck before each POST.
export async function sendPath(
  api: AdminApi,
  token: string,
  id: string,
  local: boolean,
  signal: AbortSignal
) {
  if (id !== mainId && (!isChat(id) || !(await supportsChats(token, signal))))
    throw new Error("Incompatible response");
  const state = await inspectChat(api, id, local);
  if (state.busy) throw new Error("Session busy");
  signal.throwIfAborted();
  return id === mainId ? messagesPath : messagesPath + "?conversation=" + id;
}

export type Page = { messages: Entry[]; before?: string };
function visibleMessages(rows: unknown, resident = residentTurns()): Entry[] {
  if (!Array.isArray(rows)) throw new Error("Unavailable");
  return rows.flatMap((row) => {
    if (
      !record(row) ||
      (row.role !== "user" && row.role !== "assistant") ||
      typeof row.id !== "string" ||
      typeof row.text !== "string"
    )
      return [];
    const message: Entry = { id: row.id, role: row.role, text: row.text };
    if (typeof row.background === "boolean") message.background = row.background;
    if (resident(message)) message.background = true;
    return row.text.trim() ? [message] : [];
  });
}

export async function historyPage(
  api: AdminApi,
  id: string,
  query = "",
  before?: string
): Promise<Page> {
  if (id === mainId) {
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (before) params.set("before", before);
    const data = await api(messagesPath + (params.size ? "?" + params : ""));
    return {
      messages: visibleMessages(data.messages),
      before: typeof data.before === "string" ? data.before : undefined,
    };
  }
  // The generic transcript endpoint pages forward, including private tool records.
  const path = sessionPath(id) + "/message?limit=500";
  // A fork can contain resident turns copied from the main conversation.
  const resident = residentTurns();
  const matches: Entry[] = [];
  const cursors = new Set<string>();
  let after = "";
  for (;;) {
    const data = await api(
      path + (after ? "&after=" + encodeURIComponent(after) : "")
    );
    const visible = visibleMessages(data.messages, resident);
    matches.push(
      ...visible.filter((m) =>
        m.text.toLowerCase().includes(query.toLowerCase())
      )
    );
    if (!data.hasMore) break;
    const last = Array.isArray(data.messages) && data.messages.at(-1);
    if (
      !last ||
      typeof last.id !== "string" ||
      !last.id ||
      cursors.has(last.id)
    )
      throw new Error("Incompatible response");
    after = last.id;
    cursors.add(after);
  }
  const end = before
    ? matches.findIndex((m) => m.id === before)
    : matches.length;
  if (end < 0) throw new Error("History changed. Refresh and try again.");
  const messages = matches.slice(Math.max(0, end - 50), end);
  return { messages, before: end > 50 ? messages[0]?.id : undefined };
}

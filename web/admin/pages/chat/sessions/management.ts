import type { AdminApi } from "../../../shared/types.ts";
import {
  chatCapabilities,
  inspectChat,
  isChat,
  mainId,
  sessionPath,
} from "./core.ts";
import type { chatMemory } from "./memory.ts";

export type SessionBook = ReturnType<typeof chatMemory>;
export type ChatAction =
  | { kind: "title"; value: string }
  | { kind: "pinned" | "archived"; value: boolean }
  | { kind: "delete" | "discard" | "fork" };

export function validTitle(text: string) {
  const value = text.trim();
  return (
    !!value &&
    !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value) &&
    Array.from(value).length <= 80
  );
}

export async function manageChat(
  api: AdminApi,
  token: string,
  book: SessionBook,
  id: string,
  action: ChatAction,
  signal: AbortSignal
) {
  const { kind } = action;
  if (!isChat(id) && !(id === mainId && kind === "fork"))
    throw new Error("Invalid conversation");
  if (kind === "title" && !validTitle(action.value))
    throw new Error("Invalid title");
  const chat = book.forId(id);
  if (chat.turn || chat.managing) throw new Error("Session busy");
  if ((kind === "discard") !== !!chat.local || (chat.local && chat.uncertain))
    throw new Error("Incompatible response");
  signal.throwIfAborted();
  chat.managing = true;
  book.update();
  try {
    if (kind !== "discard") {
      if (!(await chatCapabilities(token, signal)).management)
        throw new Error("Incompatible response");
      const current = await inspectChat(api, id, false);
      if (current.empty) throw new Error("Unavailable");
      if (current.busy || chat.turn) throw new Error("Session busy");
      signal.throwIfAborted();
      const path = sessionPath(id);
      if (kind === "fork") {
        const reply = await api(path + "/fork", "POST", { mode: "chat" });
        const child = reply.thebeSessionId;
        if (
          typeof child !== "string" ||
          !isChat(child) ||
          child === id ||
          reply.parentThebeSessionId !== id ||
          book.chats.has(child)
        )
          throw new Error("Incompatible response");
        return child;
      }
      if ("value" in action) {
        const value =
          typeof action.value === "string" ? action.value.trim() : action.value;
        const reply = await api(path, "PATCH", { [kind]: value });
        if (reply.thebeSessionId !== id || reply[kind] !== value)
          throw new Error("Incompatible response");
        return;
      }
      if (kind !== "delete") throw new Error("Invalid action");
      const reply = await api(path, "DELETE");
      if (reply.ok !== true) throw new Error("Incompatible response");
    }
    book.chats.delete(id);
    if (book.selected === id) book.selected = mainId;
  } finally {
    chat.managing = false;
    book.reloadList();
  }
}

import { createChatId, mainId } from "./core.ts";
import type { Draft } from "../chat-input.ts";
import type { Entry } from "../Thread.tsx";
import type { Progress } from "../stream.ts";

export type Turn = {
  requestId: string;
  controller: AbortController;
  messages: Entry[];
  progress: Progress;
  posted: boolean;
  stopping: boolean;
};
export type ChatState = {
  draft: Draft;
  local?: boolean;
  model?: string;
  failed?: Draft;
  uncertain?: boolean;
  noText?: boolean;
  latencyMs?: number;
  managing?: boolean;
  turn?: Turn;
};

// Adapted from Web Next's target-keyed drafts. The shell owns one scope per
// login so navigating away retains files without saving them to browser storage.
const scopes = new WeakMap<object, ChatMemory>();
export function chatMemory(scope: object) {
  let book = scopes.get(scope);
  if (!book) {
    book = new ChatMemory();
    scopes.set(scope, book);
  }
  return book;
}

class ChatMemory {
  selected = mainId;
  query = "";
  listRevision = 0;
  readonly chats = new Map<string, ChatState>();
  private revision = 0;
  private listeners = new Set<() => void>();
  snapshot = () => this.revision;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  update() {
    this.revision++;
    for (const listener of this.listeners) listener();
  }
  reloadList = () => {
    this.listRevision++;
    this.update();
  };
  forId(id: string) {
    let state = this.chats.get(id);
    if (!state) {
      state = { draft: { text: "" } };
      this.chats.set(id, state);
    }
    return state;
  }
  create() {
    const id = createChatId();
    this.forId(id).local = true;
    this.query = "";
    return id;
  }
}

import { maskModelPayload } from "../../../../../src/agent/security/model-privacy.ts";
import type { Entry } from "../Thread.tsx";
import { splitSuggestions } from "../suggestions.ts";
import { replyText } from "./markdown.ts";

export type ClearPoint = Pick<Entry, "id" | "role" | "text">;

// This map lives only as long as the login's per-conversation state.
export const clearPoints = new WeakMap<object, ClearPoint>();

export function messagesAfterClear(messages: Entry[], point?: ClearPoint) {
  if (!point) return messages;
  let index = messages.findIndex(
    (m) => m.id === point.id && m.role === point.role && m.text === point.text
  );
  // An immediate POST reply gets its durable id only when history reloads.
  if (index < 0 && point.id.startsWith("web-")) {
    index = messages.findLastIndex(
      (m) => m.role === point.role && m.text === point.text
    );
  }
  return messages.slice(index + 1);
}

export function regeneratePrompt(messages: Entry[]) {
  const previous = messages.at(-2);
  const reply = messages.at(-1);
  if (
    reply?.role !== "assistant" ||
    previous?.role !== "user" ||
    reply.background ||
    previous.background
  )
    return;
  const prompt = previous.draftText ?? previous.text;
  return prompt.trim() ? prompt : undefined;
}

export async function conversationMarkdown(messages: Entry[], zh: boolean) {
  const sections: string[] = [];
  for (const { role, text, draftText, background } of messages) {
    if (background) continue;
    const visible = replyText(
      splitSuggestions(draftText ?? text).visible,
      "export"
    );
    if (!visible.trim()) continue;
    const masked = await maskModelPayload(visible);
    if (typeof masked !== "string") throw new Error("Unavailable");
    const content = masked.replace(/[\p{Bidi_Control}]/gu, "");
    // A longer fence keeps nested Markdown, HTML and remote resources inert.
    let width = 3;
    for (const match of content.matchAll(/`+/g))
      width = Math.max(width, match[0].length + 1);
    const fence = "`".repeat(width);
    const author =
      role === "user" ? (zh ? "我" : "User") : zh ? "助手" : "Assistant";
    sections.push(`## ${author}\n\n${fence}text\n${content}\n${fence}`);
  }
  if (!sections.length) throw new Error("No messages found.");
  return sections.join("\n\n---\n\n");
}

// Web Next's local Markdown download, scoped to the current visible rows.
export async function downloadConversation(messages: Entry[], zh: boolean) {
  const markdown = await conversationMarkdown(messages, zh);
  const url = URL.createObjectURL(
    new Blob([markdown], { type: "text/markdown;charset=utf-8" })
  );
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = "thebe-chat.md";
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

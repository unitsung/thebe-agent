import { expect, it, vi } from "vitest";
import { buildResidentBatchPrompt } from "../../src/agent/conversation/main-session/resident.ts";
import { historyPage, mainId } from "../admin/pages/chat/sessions/core.ts";
import {
  conversationMarkdown,
  regeneratePrompt,
} from "../admin/pages/chat/render/message-actions.ts";

const batch = buildResidentBatchPrompt([], { recovery: true });
const instruction = { id: "batch", role: "user", text: batch };
const reply = { id: "reply", role: "assistant", text: "Backups complete" };

it("keeps the server's background label on a reply-only search match", async () => {
  const match = { ...reply, background: true };
  const api = vi.fn().mockResolvedValue({ messages: [match] });
  const page = await historyPage(api, mainId, "Backups");
  expect(page.messages).toEqual([match]);
});

it("recognizes copied turns across fork pages before local search and resets on real input", async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce({ messages: [instruction], hasMore: true })
    .mockResolvedValueOnce({
      messages: [
        reply,
        { id: "p", role: "user", text: "Backups ready?" },
        { ...reply, id: "next" },
      ],
    });
  const page = await historyPage(
    api,
    "thebe-chat-" + "c".repeat(32),
    "Backups"
  );
  expect(page.messages).toEqual([
    { ...reply, background: true },
    { id: "p", role: "user", text: "Backups ready?" },
    { ...reply, id: "next" },
  ]);
});

it("retains quoted and abbreviated messages while excluding complete legacy batches from export and retry", async () => {
  const actual = [
    { id: "a", role: "user", text: batch.split("\n")[0] },
    { id: "b", role: "assistant", text: "Describe the issue." },
    { id: "c", role: "user", text: "> " + batch },
  ];
  const page = await historyPage(
    vi.fn().mockResolvedValue({ messages: [...actual, instruction, reply] }),
    mainId
  );
  expect(page.messages).toEqual([
    ...actual,
    { ...instruction, background: true },
    { ...reply, background: true },
  ]);
  expect(regeneratePrompt(page.messages)).toBeUndefined();
  expect(await conversationMarkdown(page.messages, false)).toEqual(
    await conversationMarkdown(page.messages.slice(0, 3), false)
  );
});

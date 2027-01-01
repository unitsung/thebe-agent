import { expect, it } from "vitest";
import { chatModel, chatRows } from "../admin/pages/chat/sessions/core.ts";
import { modelKey } from "../admin/pages/models/model-settings.ts";

it("shows a single row for duplicate session ids, keeping the most recent status", () => {
  const thebeSessionId = "thebe-chat-" + "1".repeat(32);
  const newer = {
    thebeSessionId,
    title: "Updated",
    lastActiveAt: "2026-05-02",
    streaming: true,
  };
  const older = {
    thebeSessionId,
    title: "Original",
    lastActiveAt: "2026-05-01",
  };
  for (const rows of [
    [newer, older],
    [older, newer],
  ]) {
    expect(chatRows(rows)).toEqual([
      {
        id: thebeSessionId,
        title: "Updated",
        busy: true,
        updated: "2026-05-02",
      },
    ]);
  }
});

it("keeps existing chats off a fallback provider until a model is explicitly selected", () => {
  const alternative = { providerId: "other", modelId: "same-id" };
  const original = { providerId: "original", modelId: "same-id" };
  const key = modelKey(original);
  expect(chatModel([alternative], key, false)).toBeUndefined();
  expect(
    chatModel([alternative, { ...original, available: false }], key, false)
  ).toBeUndefined();
  expect(chatModel([alternative], "", false)).toBeUndefined();
  expect(chatModel([alternative, original], key, false)).toEqual(original);
  expect(chatModel([alternative], "", true)).toEqual(alternative);
});

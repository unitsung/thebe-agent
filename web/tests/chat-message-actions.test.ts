import { expect, it, vi } from "vitest";
import type { Entry } from "../admin/pages/chat/Thread.tsx";
import {
  conversationMarkdown,
  downloadConversation,
  messagesAfterClear,
  regeneratePrompt,
} from "../admin/pages/chat/render/message-actions.ts";

const messages: Entry[] = [
  { id: "web-1-user", role: "user", text: "Check storage" },
  { id: "web-1", role: "assistant", text: "All good." },
];

it("clears a local view, preserves new turns and restores the original transcript", () => {
  const point = messages.at(-1);
  expect(messagesAfterClear(messages, point)).toEqual([]);
  const next = { id: "2", role: "user", text: "Next" } as const;
  const page = [...messages.map((m) => ({ ...m, id: "server-" + m.id })), next];
  expect(messagesAfterClear(page, point)).toEqual([next]);
  expect(messagesAfterClear(page)).toEqual(page);
  expect(messages).toHaveLength(2);
});

it("offers only the immediately preceding user prompt for review", () => {
  expect(regeneratePrompt(messages)).toBe("Check storage");
  expect(regeneratePrompt(messages.slice(1))).toBeUndefined();
  expect(regeneratePrompt([...messages, messages[1]!])).toBeUndefined();
  expect(regeneratePrompt([messages[0]!])).toBeUndefined();
  const attached = {
    ...messages[0]!,
    text: "Inspect\n📎 secret.txt",
    draftText: "Inspect",
  };
  expect(regeneratePrompt([attached, messages[1]!])).toBe("Inspect");
  expect(
    regeneratePrompt([{ ...attached, draftText: "" }, messages[1]!])
  ).toBeUndefined();
});

it("exports only visible transcript text without credentials, control data or active markup", async () => {
  const card = JSON.stringify({
    provider: "emby",
    kind: "episode",
    item_id: "778899",
    episode: { series: "Show", season: 1, number: 2 },
    token: "SECRET",
  });
  const rows: Entry[] = [
    ...messages,
    {
      id: "3",
      role: "user",
      text: "Check server\nAuthorization: Bearer PRIVATE",
    },
    {
      id: "4",
      role: "assistant",
      text: [
        "[Result](https://example.test/SENSITIVE)",
        "![Remote](https://example.test/IMAGE)",
        "<img src='HIDDEN'>",
        "",
        "```thebe:library",
        card,
        "```",
        "```thebe:suggest",
        '["INVISIBLE"]',
        "```",
        "```js",
        "const x = 7;",
        "```",
      ].join("\n"),
      steps: [{ id: "hidden-id", name: "private-tool", status: "completed" }],
    },
  ];
  const result = await conversationMarkdown(
    messagesAfterClear(rows, messages.at(-1)),
    false
  );
  expect(result).toContain("## User");
  expect(result).toContain("## Assistant");
  expect(result).toContain("Show · S01E02 · Emby");
  expect(result).toContain("Result");
  expect(result).toContain("````text");
  expect(result).not.toMatch(
    /PRIVATE|778899|INVISIBLE|SECRET|HIDDEN|SENSITIVE|IMAGE|hidden-id|private-tool|All good|Check storage/
  );
});

it("downloads a local Markdown file without fetching history or embedding attachment labels", async () => {
  const fetch = vi.fn();
  const link = { href: "", download: "", click: vi.fn() };
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:local");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("window", {
    setTimeout(callback: () => void) {
      callback();
    },
  });
  vi.stubGlobal("document", { createElement: () => link });
  try {
    await downloadConversation(
      [
        {
          ...messages[0]!,
          text: "Check storage\n📎 private.txt",
          draftText: "Check storage",
        },
      ],
      true
    );
    expect(link.download).toBe("thebe-chat.md");
    expect(link.click).toHaveBeenCalledOnce();
    expect(link.href).toBe("blob:local");
    expect(fetch).not.toHaveBeenCalled();
    const file = create.mock.calls[0]![0];
    if (!(file instanceof Blob)) throw new Error("Expected a file");
    const body = await file.text();
    expect(body).toContain("## 我");
    expect(body).not.toContain("private.txt");
    expect(revoke).toHaveBeenCalledWith("blob:local");
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

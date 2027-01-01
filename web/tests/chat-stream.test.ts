import { it, expect, vi } from "vitest";
import {
  followMainSession,
  readProgress,
  type Progress,
} from "../admin/pages/chat/stream.ts";

async function collect(events: unknown[]) {
  const bytes = new TextEncoder().encode(
    ": heartbeat\n\ndata: broken\n\n" +
      events.map((e) => "data: " + JSON.stringify(e) + "\r\n\r\n").join("")
  );
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 2)
        controller.enqueue(bytes.slice(i, i + 2));
      controller.close();
    },
  });
  const results: Progress[] = [];
  await readProgress(stream, (value) => results.push(value));
  return results;
}
it("tracks concurrent calls by id without recording arguments or output", async () => {
  const events = await collect([
    {
      type: "tool_start",
      toolName: "inspect",
      toolCallId: "a",
      args: { token: "private" },
    },
    { type: "tool_start", toolName: "inspect", toolCallId: "b" },
    { type: "permission_requested", toolCallId: "a" },
    { type: "tool_end", toolCallId: "b", isError: true, text: "private" },
    { type: "text_delta", text: "Hi" },
    { type: "tool_end", toolCallId: "a", isError: false, details: "private" },
  ]);
  expect(events[4]).toMatchObject({ tool: "inspect", waiting: true });
  expect(events.at(-1)).toEqual({
    text: "Hi",
    steps: [
      {
        id: "a",
        name: "inspect",
        status: "completed",
        durationMs: expect.any(Number),
      },
      {
        id: "b",
        name: "inspect",
        status: "failed",
        durationMs: expect.any(Number),
      },
    ],
  });
  expect(JSON.stringify(events)).not.toContain("private");
});
it("follows only the selected session from its current cursor", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ next: 7 }))
    .mockResolvedValueOnce(new Response(null));
  vi.stubGlobal("fetch", fetch);
  try {
    await followMainSession(
      "token",
      new AbortController().signal,
      vi.fn(),
      "a/b"
    );
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "/v1/session/a%2Fb/log?after=" + Number.MAX_SAFE_INTEGER,
      "/v1/session/a%2Fb/log?follow=true&after=7",
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});
it("ignores background tool and reply events racing a personal turn", async () => {
  expect(
    await collect([
      { type: "text_delta", text: "Internal", background: true },
      { type: "tool_start", toolName: "check", background: true },
      { type: "session_end", background: true },
      { type: "text_delta", text: "Personal" },
      { type: "session_end" },
    ])
  ).toEqual([{ text: "Personal" }]);
});
it("joins split UTF-8 deltas and stops before a later turn", async () => {
  expect(
    await collect([
      { type: "text_delta", text: "磁" },
      { type: "text_delta", text: "盘" },
      { type: "session_end" },
      { type: "text_delta", text: "unrelated" },
    ])
  ).toEqual([{ text: "磁" }, { text: "磁盘" }]);
});
it("shows tool and approval progress without exposing arguments, results or reasoning", async () => {
  expect(
    await collect([
      { type: "thinking_delta", text: "private" },
      { type: "tool_start", toolName: "inspect", args: { secret: "private" } },
      { type: "permission_requested" },
      { type: "tool_end", text: "private" },
    ])
  ).toEqual([
    { text: "", tool: "inspect" },
    { text: "", tool: "inspect", waiting: true },
    { text: "" },
  ]);
});

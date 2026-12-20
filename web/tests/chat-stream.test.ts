import { it, expect } from "vitest";
import { readProgress, type Progress } from "../admin/pages/chat/stream.ts";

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

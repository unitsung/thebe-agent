import { describe, expect, it } from "vitest";
import {
  mapPiEvent,
  mapPiMessages,
} from "../../../../src/adapters/pi/session/map-events.ts";

describe("mapPiEvent", () => {
  it.each(["start", "update", "end"])(
    "keeps a nested tool's parent on %s",
    (phase) => {
      const call = {
        toolCallId: "child",
        parentToolCallId: "script",
        toolName: "catalog",
      };
      expect(
        mapPiEvent({ type: `tool_execution_${phase}`, ...call })
      ).toMatchObject({
        ...call,
        type: `tool_${phase}`,
      });
    }
  );

  it("ends the session only after retries and continuations settle", () => {
    expect(mapPiEvent({ type: "agent_end" })).toBeUndefined();
    expect(mapPiEvent({ type: "agent_settled" })).toEqual({
      type: "session_end",
      text: "",
    });
  });

  it("keeps fenced tool JSON parseable after masking header lines", () => {
    const event = mapPiEvent({
      type: "tool_execution_end",
      toolName: "logs",
      result: {
        text: '<tool_output tool="logs">\n{"note":"Cookie: a=x; b=tail","count":2}\n</tool_output>',
      },
    });
    expect(event).toMatchObject({
      text: '<tool_output tool="logs">\n{"note":"Cookie: ***REDACTED***","count":2}\n</tool_output>',
    });
  });
  it("withholds split credentials in progress and masks final tool output, details and history", () => {
    const call = { toolName: "bash", toolCallId: "shell" };
    const progress = mapPiEvent({
      ...call,
      type: "tool_execution_update",
      partialResult: { text: "splitTail" },
    });
    const result = {
      content: "password=hidden finalTail",
      details: { apiToken: ["detailsTail"], bypass: true },
    };
    const event = mapPiEvent({ ...call, type: "tool_execution_end", result });
    const messages = mapPiMessages([
      { ...call, ...result, role: "toolResult" },
    ]);
    expect(progress).toMatchObject({ ...call, type: "tool_update" });
    expect(JSON.stringify([progress, event, messages])).not.toContain("Tail");
    for (const row of [event, messages[0]])
      expect(row).toMatchObject({
        text: "password=***REDACTED***",
        details: { apiToken: "***REDACTED***", bypass: true },
      });
  });
  it("normalizes tool and turn events without Pi names", async () => {
    const started = mapPiEvent({
      type: "tool_execution_start",
      toolName: "bash",
      toolCallId: "call_1",
    });
    expect(started).toMatchObject({
      type: "tool_start",
      toolName: "bash",
      toolCallId: "call_1",
    });
    expect(mapPiEvent({ type: "turn_end" })).toEqual({ type: "turn_end" });
    expect(
      JSON.stringify([
        started,
        mapPiEvent({ type: "turn_end" }),
        mapPiEvent({ type: "agent_end" }),
      ])
    ).not.toContain("message_update");
  });

  it("preserves thinking deltas and effective level changes", () => {
    expect(
      mapPiEvent({
        type: "message_update",
        assistantMessageEvent: {
          type: "thinking_delta",
          delta: "inspect the repository",
        },
      })
    ).toEqual({ type: "thinking_delta", text: "inspect the repository" });
    expect(
      mapPiEvent({ type: "thinking_level_changed", level: "high" })
    ).toEqual({ type: "thinking_level_changed", level: "high" });
  });

  it("maps compaction_end with token estimates", async () => {
    expect(
      mapPiEvent({
        type: "compaction_start",
        reason: "threshold",
      })
    ).toEqual({ type: "compaction_start", reason: "threshold" });
    expect(
      mapPiEvent({
        type: "compaction_end",
        reason: "threshold",
        aborted: false,
        result: { tokensBefore: 90000, estimatedTokensAfter: 21000 },
      } as unknown as { type: string })
    ).toEqual({
      type: "compaction_end",
      aborted: false,
      reason: "threshold",
      tokensBefore: 90000,
      estimatedTokensAfter: 21000,
      errorMessage: undefined,
    });
  });

  it("maps queue arrays to counts", async () => {
    const event = mapPiEvent({
      type: "queue_update",
      steering: ["a"],
      followUp: ["b", "c"],
    } as unknown as { type: string });
    expect(event).toEqual({
      type: "queue_update",
      steering: 1,
      followUp: 2,
    });
  });
});

describe("mapPiMessages", () => {
  it("masks service sign-in codes in tool events and Session history", () => {
    const call = { toolName: "app_service_add", toolCallId: "add" };
    const args = {
      type: "proxmox",
      url: "https://nas.test",
      mfa_code: "123456",
    };
    const event = mapPiEvent({ ...call, type: "tool_execution_start", args });
    const messages = mapPiMessages([
      {
        role: "assistant",
        content: [{ type: "toolCall", id: call.toolCallId, arguments: args }],
      },
      { ...call, role: "toolResult", content: "added" },
    ]);
    const masked = { ...call, args: { ...args, mfa_code: "***REDACTED***" } };
    expect([event, messages[1]]).toMatchObject([masked, masked]);
  });

  it("preserves the SDK image MIME type without exposing its base64 data", () => {
    const messages = mapPiMessages([
      {
        role: "user",
        content: [
          { type: "image", mimeType: "image/png", data: "private-image-bytes" },
        ],
      },
    ]);
    expect(messages[0]?.attachments).toEqual([{ mediaType: "image/png" }]);
    expect(JSON.stringify(messages)).not.toContain("private-image-bytes");
  });
  it("keeps stable ids and surfaces image attachments", async () => {
    const messages = mapPiMessages([
      { id: "m1", role: "user", content: "hello" },
      {
        id: "m2",
        role: "assistant",
        content: [
          { type: "text", text: "seen" },
          {
            type: "image",
            source: { type: "base64", mediaType: "image/png", data: "aa" },
          },
        ],
      },
      {
        id: "m3",
        role: "toolResult",
        content: "ok",
        toolName: "bash",
        toolCallId: "call_1",
      },
    ]);
    expect(messages.map((message) => message.id)).toEqual(["m1", "m2", "m3"]);
    expect(messages[1]?.attachments).toEqual([{ mediaType: "image/png" }]);
    expect(messages[0]?.attachments).toBeUndefined();
    expect(messages[2]).toMatchObject({ role: "tool", toolName: "bash" });
  });
});

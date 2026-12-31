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
  it("keeps a rejected model's private route suggestions out of session history", () => {
    const [message] = mapPiMessages([
      {
        role: "assistant",
        stopReason: "error",
        errorMessage:
          'magpie API error (404): {"message":"magpie knows no model old. Try private-route."}',
        content: [],
      },
    ]);
    expect(message?.isError).toBe(true);
    expect(message?.text).toContain("Refresh");
    expect(message?.text).not.toContain("private-route");
  });
  it("restores a verified quoted series in the local episode card only for the matching turn", () => {
    const title = "汤摇庄的幽奈同学";
    const alias = "series_" + "a".repeat(10);
    const args = {
      code: `return await tools.media_check({intent:"library", query:"${alias}",season:1,episode:1})`,
    };
    const card = JSON.stringify({
      provider: "emby",
      kind: "episode",
      episode: { series: title, season: 1, number: 1 },
    });
    const answer = { role: "assistant", content: card.replace(title, alias) };
    const request = {
      role: "user",
      content: "只查《" + title + "》第一季第1集",
    };
    const tool = {
      role: "toolResult",
      toolName: "codemode",
      toolCallId: "lookup",
      content: card,
    };
    const call = {
      role: "assistant",
      content: [{ type: "toolCall", id: "lookup", arguments: args }],
    };
    const messages = mapPiMessages([
      request,
      call,
      tool,
      answer,
      request,
      answer,
    ]);
    expect(messages[3]?.text).toBe(card);
    expect(messages[5]?.text).toBe(answer.content);
    const empty = {
      ...tool,
      content:
        '{"status":"empty","checked":["emby_search"],"results":{"emby":[]}}',
    };
    const reply = { role: "assistant", content: "没有查到《" + alias + "》" };
    expect(mapPiMessages([request, call, empty, reply]).at(-1)?.text).toBe(
      "没有查到《" + title + "》"
    );
    const fence = {
      ...answer,
      content: "```thebe:library\n" + answer.content + "\n```",
    };
    expect(mapPiMessages([request, call, empty, fence]).at(-1)?.text).toBe(
      fence.content
    );
    expect(
      mapPiMessages([request, call, { ...tool, isError: true }, answer]).at(-1)
        ?.text
    ).toBe(answer.content);
    expect(
      mapPiMessages([
        { ...request, content: request.content + "和《万神殿》" },
        call,
        tool,
        answer,
      ]).at(-1)?.text
    ).toBe(answer.content);
  });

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

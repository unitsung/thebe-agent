import { describe, expect, it } from "vitest";
import {
  parsePendingPermissions,
  parseSseLogEvent,
  safeParseJson,
  SessionSummarySchema,
} from "./schemas.ts";

describe("web schemas", () => {
  it("parses valid JSON with schema and rejects malformed payloads", () => {
    const valid = safeParseJson(
      JSON.stringify({ thebeSessionId: "s-1", status: "running" }),
      SessionSummarySchema
    );
    expect(valid).toEqual({ thebeSessionId: "s-1", status: "running" });

    expect(safeParseJson("{bad", SessionSummarySchema)).toBeNull();
    expect(
      safeParseJson(JSON.stringify({ status: "running" }), SessionSummarySchema)
    ).toBeNull();
  });

  it("filters malformed pending permission items while keeping valid ones", () => {
    const items = parsePendingPermissions([
      {
        id: "perm-1",
        sessionId: "sess-1",
        toolName: "bash",
        argsSummary: "ls -la",
        risk: "high",
      },
      { id: "missing-session-id", toolName: "bash" },
      "not-an-object",
      { id: "perm-2", sessionId: "sess-2", toolName: "write" },
    ]);
    expect(items).toEqual([
      {
        id: "perm-1",
        sessionId: "sess-1",
        toolName: "bash",
        argsSummary: "ls -la",
        risk: "high",
      },
      {
        id: "perm-2",
        sessionId: "sess-2",
        toolName: "write",
      },
    ]);
    expect(parsePendingPermissions(null)).toEqual([]);
  });

  it("validates SSE log events and preserves extra fields", () => {
    const event = parseSseLogEvent({
      type: "tool_update",
      toolCallId: "tc-1",
      toolName: "bash",
      output: { exitCode: 0 },
      customMeta: 42,
    });
    expect(event).toEqual({
      type: "tool_update",
      toolCallId: "tc-1",
      toolName: "bash",
      output: { exitCode: 0 },
      customMeta: 42,
    });

    expect(parseSseLogEvent({ text: "missing type" })).toBeNull();
    expect(parseSseLogEvent("not-an-object")).toBeNull();
  });
});

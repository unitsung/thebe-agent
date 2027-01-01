import { describe, expect, it } from "vitest";
import { mcpWritesAllowed } from "../../../src/agent/security/session-policies.ts";

describe("mcpWritesAllowed", () => {
  it("requires explicit enablement and preserves configured approval modes", () => {
    expect(mcpWritesAllowed({})).toBe(false);
    for (const value of [
      "on",
      "true",
      "yes",
      "allow",
      "1",
      "approval",
      "ask",
      " REVIEW ",
    ]) {
      expect(mcpWritesAllowed({ THEBE_MCP_WRITES: value })).toBe(true);
    }
  });

  it.each(["", "anything-else", "off", "OFF", " deny ", "false", "0", "no"])(
    "is off for %j",
    (value) => {
      expect(mcpWritesAllowed({ THEBE_MCP_WRITES: value })).toBe(false);
    }
  );
});

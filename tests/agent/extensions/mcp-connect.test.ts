import { describe, expect, it } from "vitest";
import { connectionTarget } from "../../../src/agent/extensions/mcp-connect.ts";

describe("MCP connection approval boundary", () => {
  const target = { name: "jellyfin", url: "http://jellyfin-mcp:8080/mcp" };
  it("binds approval to the canonical MCP address", () => {
    expect(
      connectionTarget({ ...target, url: "http://JELLYFIN-MCP:8080/mcp" })
    ).toEqual(target);
  });
  it("keeps executable configuration and grants out of the model's request", () => {
    for (const extra of [
      { command: "node" },
      { env: {} },
      { headers: {} },
      { readTools: ["jellyfin_search"] },
      { permission: "read" },
    ])
      expect(connectionTarget({ ...target, ...extra })).toBeUndefined();
  });
  it("rejects credentials, traversal, query parameters and fragments", () => {
    for (const url of [
      "http://user@jellyfin-mcp:8080/mcp",
      target.url + "/../mcp",
      target.url + "?token=",
      target.url + "#",
    ])
      expect(connectionTarget({ ...target, url })).toBeUndefined();
  });
});

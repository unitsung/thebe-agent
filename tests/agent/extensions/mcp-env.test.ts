import { expect, it, vi } from "vitest";
import { mcpServerEnv } from "../../../src/agent/extensions/mcp-env.ts";

it("passes only basic host variables and explicit MCP server overrides", () => {
  vi.stubEnv("THEBE_TOKEN", "host-secret");
  vi.stubEnv("HOME", "/host");
  vi.stubEnv("LANG", "en_US.UTF-8");
  try {
    const env = mcpServerEnv({ HOME: "/server", API_KEY: "server-key" });
    expect(env).toMatchObject({
      HOME: "/server",
      LANG: "en_US.UTF-8",
      API_KEY: "server-key",
    });
    expect(env).not.toHaveProperty("THEBE_TOKEN");
  } finally {
    vi.unstubAllEnvs();
  }
});

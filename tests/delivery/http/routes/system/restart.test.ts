import { describe, expect, it, vi } from "vitest";
import type { ContainerInfoProvider } from "../../../../../src/agent/capabilities/containers.ts";
import { createThebeApp } from "../../../../../src/app/create.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";

function stubContainerProvider(): ContainerInfoProvider {
  return {
    listContainers: async () => [],
    inspectContainer: async () => {
      throw new Error("unused");
    },
    getContainerLogs: async () => "",
    getStatusSummary: async () => ({
      totalContainers: 0,
      runningContainers: 0,
      pausedContainers: 0,
      exitedContainers: 0,
      lastUpdated: 1,
    }),
  };
}

describe("System Restart HTTP", () => {
  it("returns 501 when restart hook is not wired", async () => {
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: stubContainerProvider(),
    });
    const res = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/system/restart", {
        method: "POST",
      })
    );
    expect(res.status).toBe(501);
  });

  it("returns 202 and invokes onRestart hook", async () => {
    const onRestart = vi.fn();
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: stubContainerProvider(),
      onRestart,
      restartMode: "respawn",
    });
    const res = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/system/restart", {
        method: "POST",
      })
    );
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({
      ok: true,
      status: "restarting",
      mode: "respawn",
    });
    await new Promise((r) => setTimeout(r, 220));
    expect(onRestart).toHaveBeenCalledTimes(1);
  });

  it("forbids scoped tokens from triggering Core restart", async () => {
    const onRestart = vi.fn();
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: stubContainerProvider(),
      token: {
        verify: (token) =>
          token === "scoped-tok"
            ? { name: "mcp-client", scopes: ["mcp:read"] }
            : undefined,
      },
      onRestart,
    });
    const res = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/system/restart", {
        method: "POST",
        headers: { "x-thebe-token": "scoped-tok" },
      })
    );
    expect(res.status).toBe(403);
    expect(onRestart).not.toHaveBeenCalled();
  });
});

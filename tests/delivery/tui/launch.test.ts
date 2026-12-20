import { describe, expect, it, vi } from "vitest";
import type { ContainerInfoProvider } from "../../../src/agent/capabilities/containers.ts";
import { createThebeAgent } from "../../../src/agent/index.ts";
import { createFakeRuntime } from "../../support/runtime/index.ts";
import { launchThebeTuiSession } from "../../../src/delivery/tui/launch.ts";
import type { ThebeTuiOptions } from "../../../src/delivery/tui/types.ts";

const provider: ContainerInfoProvider = {
  async listContainers() {
    return [];
  },
  async inspectContainer() {
    throw new Error("unused");
  },
  async getContainerLogs() {
    throw new Error("unused");
  },
  async getStatusSummary() {
    return {
      totalContainers: 0,
      runningContainers: 0,
      pausedContainers: 0,
      exitedContainers: 0,
      lastUpdated: 0,
    };
  },
};

describe("launchThebeTuiSession", () => {
  it("applies user config runtime settings and forwards full TUI options", async () => {
    const fake = createFakeRuntime();
    const agent = createThebeAgent({ runtime: fake.runtime, provider });
    const meta = await agent.createSession({ title: "launch-check" });

    let captured: ThebeTuiOptions | undefined;
    const disposeSandboxVms = async () => {};
    let revokedId: string | undefined;
    const autoCompactSpy = vi.spyOn(agent, "setAutoCompactionEnabled");

    await launchThebeTuiSession({
      agent,
      sessionId: meta.thebeSessionId,
      title: "launch-check",
      model: { providerId: "fake", modelId: "fake-2" },
      version: "9.9.9",
      workspacePath: "/tmp/ws",
      userConfig: {
        tuiMode: "fullscreen",
        theme: "light",
        autoCompact: false,
        autoSummary: false,
        autoSummaryDelayMs: 120_000,
      },
      oauth: {
        issuer: "https://issuer.test",
        resource: "https://resource.test",
        issuePairingCode: () => ({
          code: "123456",
          expiresAt: "2026-01-01T00:00:00Z",
        }),
        listConnections: async () => [],
        revokeConnection: async (id) => {
          revokedId = id;
          return true;
        },
      },
      disposeSandboxVms,
      startTui: (opts) => {
        captured = opts;
      },
    });

    expect(captured).toBeDefined();
    expect(captured?.version).toBe("9.9.9");
    expect(captured?.theme).toBe("light");
    expect(captured?.tuiMode).toBe("fullscreen");
    expect(captured?.cwd).toBe("/tmp/ws");
    expect(captured?.model).toBe("fake/fake-2");
    expect(captured?.disposeSandboxVms).toBe(disposeSandboxVms);

    const pairing = await captured?.issueOAuthPairingCode?.();
    expect(pairing).toEqual({
      code: "123456",
      expiresAt: "2026-01-01T00:00:00Z",
      issuer: "https://issuer.test",
      resource: "https://resource.test",
    });
    expect(await captured?.oauthConnectors?.list()).toEqual([]);
    expect(await captured?.oauthConnectors?.revoke("conn-1")).toBe(true);
    expect(revokedId).toBe("conn-1");

    expect(autoCompactSpy).toHaveBeenCalledWith(meta.thebeSessionId, false);
    expect(agent.autoSummaryEnabled()).toBe(false);
    expect(agent.autoSummaryDelayMs()).toBe(120_000);
  });
});

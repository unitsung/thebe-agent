import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ContainerInfoProvider } from "../../agent/capabilities/containers.ts";
import { createThebeApp } from "../../app/create.ts";
import { createFakeRuntime } from "../../testing/runtime/index.ts";
import { createThebeHttpContext } from "./context.ts";
import { handleIntegrationsRoutes } from "./routes/integrations.ts";

function provider(): ContainerInfoProvider {
  return {
    listContainers: async () => [],
    inspectContainer: async () => {
      throw new Error("unused");
    },
    getContainerLogs: async () => "unused",
    getStatusSummary: async () => ({
      totalContainers: 0,
      runningContainers: 0,
      pausedContainers: 0,
      exitedContainers: 0,
      lastUpdated: 1,
    }),
  };
}

async function withConfigDir(
  run: (dir: string, configPath: string) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "thebe-http-integrations-"));
  const previous = process.env.THEBE_CONFIG_DIR;
  process.env.THEBE_CONFIG_DIR = dir;
  try {
    await run(dir, join(dir, "config.json"));
  } finally {
    if (previous === undefined) delete process.env.THEBE_CONFIG_DIR;
    else process.env.THEBE_CONFIG_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
}

describe("Integrations & Security HTTP routes", () => {
  it("reads, saves, tests integrations and enforces quiesce", async () => {
    await withConfigDir(async (_dir, configPath) => {
      const app = createThebeApp({
        runtime: createFakeRuntime().runtime,
        provider: provider(),
      });

      const initialRes = await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/settings/integrations")
      );
      expect(initialRes.status).toBe(200);
      const initial = (await initialRes.json()) as {
        revision: string;
        source: string;
      };
      expect(initial.source).toBe("none");

      const putRes = await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/settings/integrations", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            revision: initial.revision,
            services: {
              prowlarr: {
                baseUrl: "http://127.0.0.1:9696",
                apiKey: "secret-key",
              },
            },
          }),
        })
      );
      expect(putRes.status).toBe(200);
      const saved = (await putRes.json()) as {
        services: { prowlarr?: { baseUrl: string; hasApiKey: boolean } };
      };
      expect(saved.services.prowlarr).toEqual({
        baseUrl: "http://127.0.0.1:9696",
        hasApiKey: true,
      });

      // Probe via handleIntegrationsRoutes with mocked fetchImpl
      const probeCtx = createThebeHttpContext(
        new Request("http://127.0.0.1:8787/v1/settings/integrations/test", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ service: "prowlarr" }),
        }),
        { version: "test", agent: app.agent }
      );
      const probeRes = await handleIntegrationsRoutes(probeCtx, {
        configPath,
        env: {},
        fetchImpl: async (url, init) => {
          expect(String(url)).toBe(
            "http://127.0.0.1:9696/api/v1/system/status"
          );
          expect(
            (init?.headers as Record<string, string> | undefined)?.["X-Api-Key"]
          ).toBe("secret-key");
          return new Response(JSON.stringify({ version: "1.0" }), {
            status: 200,
          });
        },
      });
      expect(probeRes?.status).toBe(200);
      expect(await probeRes?.json()).toMatchObject({
        ok: true,
        status: "online",
      });

      // Quiesce blocks PUT
      await app.agent.quiesce();
      const blockedRes = await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/settings/integrations", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            services: { netease: { baseUrl: "http://127.0.0.1:3000" } },
          }),
        })
      );
      expect(blockedRes.status).toBe(503);
    });
  });

  it("exposes host security & isolation posture via GET /v1/settings/security", async () => {
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: provider(),
      allowedHosts: ["127.0.0.1", "core.local"],
      token: "secret-token",
    });

    const res = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/settings/security", {
        headers: { "x-thebe-token": "secret-token" },
      })
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      remoteBashAllowed: boolean;
      mcpWritesAllowed: boolean;
      allowedHosts: string[];
      tokenConfigured: boolean;
      isolation: { commandGuard: boolean };
    };
    expect(body.tokenConfigured).toBe(true);
    expect(body.allowedHosts).toContain("core.local");
    expect(typeof body.remoteBashAllowed).toBe("boolean");
    expect(typeof body.mcpWritesAllowed).toBe("boolean");
    expect(typeof body.isolation.commandGuard).toBe("boolean");
  });
});

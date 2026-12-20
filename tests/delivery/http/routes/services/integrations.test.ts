import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ContainerInfoProvider } from "../../../../../src/agent/capabilities/containers.ts";
import { createThebeApp } from "../../../../../src/app/create.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";
import { createThebeHttpContext } from "../../../../../src/delivery/http/context.ts";
import { handleIntegrationsRoutes } from "../../../../../src/delivery/http/routes/services/integrations.ts";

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

async function probeSavedIntegration(
  configPath: string,
  fetchImpl: typeof fetch,
  service = "cloudsaver"
): Promise<Record<string, unknown>> {
  const ctx = createThebeHttpContext(
    new Request("http://127.0.0.1:8787/v1/settings/integrations/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ service }),
    }),
    { version: "test" }
  );
  const res = await handleIntegrationsRoutes(ctx, {
    configPath,
    env: {},
    fetchImpl,
  });
  expect(res?.status).toBe(200);
  return (await res?.json()) as Record<string, unknown>;
}

function configWith(integrations: Record<string, unknown>): string {
  return JSON.stringify({ integrations });
}

describe("Integration response validation", () => {
  it.each([
    [{}, false, "error"],
    [{ error: { message: 42 } }, false, "error"],
    [{ result: { version: "1.37.0" } }, true, "online"],
  ] as const)(
    "checks the aria2 version response %j",
    async (payload, ok, status) => {
      await withConfigDir(async (_dir, configPath) => {
        await writeFile(
          configPath,
          configWith({ aria2: { baseUrl: "https://aria.example" } })
        );
        const result = await probeSavedIntegration(
          configPath,
          async () => Response.json(payload),
          "aria2"
        );
        expect(result).toMatchObject({
          ok,
          status,
          detail: expect.any(String),
        });
      });
    }
  );

  it("rejects a malformed CloudSaver token without probing with it", async () => {
    await withConfigDir(async (_dir, configPath) => {
      await writeFile(
        configPath,
        configWith({
          cloudsaver: {
            baseUrl: "https://cloud.example",
            username: "user",
            password: "secret",
          },
        })
      );
      const calls: string[] = [];
      const result = await probeSavedIntegration(configPath, async (url) => {
        calls.push(String(url));
        return Response.json({ success: true, data: { token: 42 } });
      });
      expect(result).toMatchObject({
        ok: false,
        status: "error",
        detail: expect.any(String),
      });
      expect(calls).toEqual(["https://cloud.example/api/user/login"]);
    });
  });
});

describe("CloudSaver integration probe", () => {
  it("logs in with saved credentials before probing, instead of sending no token", async () => {
    await withConfigDir(async (_dir, configPath) => {
      await writeFile(
        configPath,
        configWith({
          cloudsaver: {
            baseUrl: "http://192.168.5.6:8008",
            username: "admin",
            password: "secret",
          },
        })
      );
      const calls: string[] = [];
      const result = await probeSavedIntegration(
        configPath,
        async (url, init) => {
          const target = String(url);
          calls.push(`${init?.method ?? "GET"} ${target}`);
          if (target.endsWith("/api/user/login")) {
            expect(init?.method).toBe("POST");
            expect(JSON.parse(String(init?.body))).toEqual({
              username: "admin",
              password: "secret",
            });
            return new Response(
              JSON.stringify({ success: true, data: { token: "fresh-jwt" } }),
              { status: 200 }
            );
          }
          expect(
            (init?.headers as Record<string, string> | undefined)?.Authorization
          ).toBe("Bearer fresh-jwt");
          return new Response(JSON.stringify({ success: true, data: [] }), {
            status: 200,
          });
        }
      );
      expect(calls).toHaveLength(2);
      expect(calls[0]).toContain("/api/user/login");
      expect(result).toMatchObject({ ok: true, status: "online" });
    });
  });

  it("re-logs in once when the saved token expired", async () => {
    await withConfigDir(async (_dir, configPath) => {
      await writeFile(
        configPath,
        configWith({
          cloudsaver: {
            baseUrl: "http://192.168.5.6:8008",
            username: "admin",
            password: "secret",
            token: "stale-jwt",
          },
        })
      );
      let logins = 0;
      const result = await probeSavedIntegration(
        configPath,
        async (url, init) => {
          const target = String(url);
          if (target.endsWith("/api/user/login")) {
            logins += 1;
            return new Response(
              JSON.stringify({ success: true, data: { token: "renewed-jwt" } }),
              { status: 200 }
            );
          }
          const auth = (init?.headers as Record<string, string> | undefined)
            ?.Authorization;
          if (auth === "Bearer stale-jwt") {
            return new Response(
              JSON.stringify({ success: false, message: "invalid token" }),
              { status: 401 }
            );
          }
          expect(auth).toBe("Bearer renewed-jwt");
          return new Response(JSON.stringify({ success: true, data: [] }), {
            status: 200,
          });
        }
      );
      expect(logins).toBe(1);
      expect(result).toMatchObject({ ok: true, status: "online" });
    });
  });

  it("reports unauthorized when CloudSaver rejects the saved credentials", async () => {
    await withConfigDir(async (_dir, configPath) => {
      await writeFile(
        configPath,
        configWith({
          cloudsaver: {
            baseUrl: "http://192.168.5.6:8008",
            username: "admin",
            password: "wrong",
          },
        })
      );
      const result = await probeSavedIntegration(configPath, async () => {
        return new Response(
          JSON.stringify({
            success: false,
            message: "用户名或密码错误",
          }),
          { status: 401 }
        );
      });
      expect(result).toMatchObject({ ok: false, status: "unauthorized" });
    });
  });
});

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
        hotReload: Record<string, boolean>;
        restartRequired: boolean;
        restartRequiredServices: string[];
      };
      expect(initial.source).toBe("none");
      expect(initial.hotReload.proxmox).toBe(true);
      expect(initial.hotReload.prowlarr).toBe(false);
      expect(initial.restartRequired).toBe(false);
      expect(initial.restartRequiredServices).toEqual([]);

      const hotPutRes = await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/settings/integrations", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            revision: initial.revision,
            services: {
              proxmox: {
                baseUrl: "https://127.0.0.1:8006",
                tokenId: "root@pam!bot",
                apiKey: "pve-secret",
              },
            },
          }),
        })
      );
      expect(hotPutRes.status).toBe(200);
      const hotSaved = (await hotPutRes.json()) as {
        revision: string;
        restartRequired: boolean;
        restartRequiredServices: string[];
      };
      expect(hotSaved.restartRequired).toBe(false);
      expect(hotSaved.restartRequiredServices).toEqual([]);

      const putRes = await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/settings/integrations", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            revision: hotSaved.revision,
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
        restartRequired: boolean;
        restartRequiredServices: string[];
        services: { prowlarr?: { baseUrl: string; hasApiKey: boolean } };
      };
      expect(saved.restartRequired).toBe(true);
      expect(saved.restartRequiredServices).toEqual(["prowlarr"]);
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

  it("checks saved qBittorrent credentials without requiring a reusable session cookie", async () => {
    await withConfigDir(async (_dir, configPath) => {
      await writeFile(
        configPath,
        configWith({
          qbittorrent: {
            baseUrl: "https://torrent.example",
            username: "owner",
            password: "secret",
          },
        })
      );
      const result = await probeSavedIntegration(
        configPath,
        async () => new Response("Ok."),
        "qbittorrent"
      );
      expect(result).toMatchObject({
        service: "qbittorrent",
        ok: true,
        status: "online",
      });
      expect(JSON.stringify(result)).not.toContain("secret");
    });
  });

  it("returns offline status instead of throwing when qBittorrent credential login fails network probe", async () => {
    await withConfigDir(async (_dir, configPath) => {
      await writeFile(
        configPath,
        configWith({
          qbittorrent: {
            baseUrl: "http://127.0.0.1:8080",
            username: "admin",
            password: "pw",
          },
        })
      );
      const ctx = createThebeHttpContext(
        new Request("http://127.0.0.1:8787/v1/settings/integrations/test", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ service: "qbittorrent" }),
        }),
        { version: "test" }
      );
      const res = await handleIntegrationsRoutes(ctx, {
        configPath,
        env: {},
        fetchImpl: async () => {
          throw new Error("connect ECONNREFUSED 127.0.0.1:8080");
        },
      });
      expect(res?.status).toBe(200);
      expect(await res?.json()).toMatchObject({
        ok: false,
        service: "qbittorrent",
        status: "offline",
      });
    });
  });
});

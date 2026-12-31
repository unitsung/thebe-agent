import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ArcaneAdapter } from "../../../src/plugins/infrastructure/arcane/adapter.ts";
import { OpenAPIService } from "../../../src/plugins/integrations/service-api/openapi.ts";
import { createThebeApp } from "../../../src/app/create.ts";
import { createFakeRuntime } from "../../support/runtime/index.ts";
import type {
  McpRegistry,
  McpToolInfo,
} from "../../../src/agent/extensions/mcp.ts";

describe("Machine services HTTP", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "thebe-machines-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function start(transport?: typeof fetch) {
    const provider = new ArcaneAdapter({
      baseUrl: "https://nas.example",
      apiKey: "private-arcane-key",
      apiStyle: "legacy",
      fetch: transport,
    });
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider,
      token: "machine-test-token",
      machines: { configDir: dir, containerConnection: "arcane" },
      serviceAPIProviders: [
        new OpenAPIService(
          {
            id: "media",
            baseURL: "https://nas.example/media",
            headers: { Authorization: "private-media-key" },
          },
          transport
        ),
      ],
    });
    return (path = "/v1/machines/services", init: RequestInit = {}) =>
      app.handler.handle(
        new Request(`http://127.0.0.1:8787${path}`, {
          ...init,
          headers: { "X-Thebe-Token": "machine-test-token", ...init.headers },
        })
      );
  }

  it("shows configured NAS services with provenance before performing network checks", async () => {
    const request = start(async () => {
      throw new Error("Unexpected service request");
    });
    const response = await request();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      services: expect.arrayContaining([
        expect.objectContaining({
          id: "containers:arcane",
          source: "env",
          restartRequired: true,
          check: null,
        }),
        expect.objectContaining({
          id: "openapi:media",
          source: "env",
          restartRequired: true,
          check: null,
        }),
      ]),
    });
    expect(
      (await request(undefined, { headers: { "X-Thebe-Token": "wrong" } }))
        .status
    ).toBe(401);
  });

  it("keeps one operator-named machine across connections and Core restarts", async () => {
    const request = start();
    const assign = (id: string, machine: unknown) =>
      request(`/v1/machines/services/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ machine }),
      });
    expect(
      await (await assign("containers:arcane", " Home NAS ")).json()
    ).toEqual({ ok: true });
    expect((await assign("openapi:media", "Home NAS")).status).toBe(200);
    expect((await assign("openapi:media", { name: "invalid" })).status).toBe(
      400
    );
    expect((await assign("openapi:missing", "Home NAS")).status).toBe(404);
    const reloaded = start();
    const response = await reloaded();
    expect(await response.json()).toEqual({
      services: expect.arrayContaining([
        expect.objectContaining({
          id: "containers:arcane",
          machine: "Home NAS",
        }),
        expect.objectContaining({ id: "openapi:media", machine: "Home NAS" }),
      ]),
    });
    expect((await assign("openapi:media", "")).status).toBe(200);
    expect(await (await reloaded()).json()).toEqual({
      services: expect.arrayContaining([
        expect.objectContaining({
          id: "openapi:media",
          machine: null,
        }),
      ]),
    });
  });

  it("checks selected adapters and reports bad credentials, outage and recovery", async () => {
    let state: "invalid" | "offline" | "online" = "invalid";
    const request = start(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/openapi.json")) {
        return Response.json({
          openapi: "3.0.3",
          paths: { "/jobs": { get: { operationId: "listJobs" } } },
        });
      }
      if (!path.endsWith("/containers")) throw new Error("Unexpected path");
      if (state === "invalid")
        return new Response("private error", { status: 401 });
      if (state === "offline") throw new TypeError("fetch failed");
      return Response.json({
        data: [{ id: "j1", name: "Jellyfin", state: "running" }],
      });
    });
    const check = (id: string) =>
      request(`/v1/machines/services/${encodeURIComponent(id)}/check`, {
        method: "POST",
      });
    const denied = await check("containers:arcane");
    expect(denied.status).toBe(200);
    expect(await denied.json()).toMatchObject({
      service: {
        check: { status: "unauthorized", checkedAt: expect.any(String) },
      },
    });
    state = "offline";
    expect(await (await check("containers:arcane")).json()).toMatchObject({
      service: { check: { status: "offline" } },
    });
    state = "online";
    expect(await (await check("containers:arcane")).json()).toMatchObject({
      service: {
        check: {
          status: "online",
          containers: [
            expect.objectContaining({
              id: "j1",
              name: "Jellyfin",
              state: "running",
            }),
          ],
          capabilities: expect.arrayContaining(["container_list"]),
        },
      },
    });
    expect(await (await check("openapi:media")).json()).toMatchObject({
      service: {
        check: {
          status: "online",
          capabilities: ["listJobs"],
          operationCount: 1,
        },
      },
    });
    const listing = await (await request()).text();
    expect(listing).toContain("Jellyfin");
    expect(listing).not.toContain("private-");
    expect(listing).not.toContain("https://nas.example");
  });

  it("checks MCP connectivity by listing capabilities without invoking tools", async () => {
    let available = true;
    let disabled = false;
    let count = 1;
    let checkCalls = 0;
    let invoked = false;
    const tool: McpToolInfo = {
      id: "mcp:notes/list",
      name: "mcp:notes/list",
      description: "List notes",
      inputSchema: { type: "object" },
      category: "other",
      permission: "read",
      source: "external",
      serverName: "notes",
    };
    const mcp: McpRegistry = {
      async listTools() {
        return [];
      },
      async listServers() {
        return [
          {
            name: "notes",
            url: "https://mcp.example/mcp",
            disabled,
            configSource: "config",
            status: "configured",
          },
        ];
      },
      async checkServer() {
        checkCalls += 1;
        return available
          ? Array.from({ length: count }, () => tool)
          : undefined;
      },
      async setServerEnabled() {
        return undefined;
      },
      async invokeTool() {
        invoked = true;
        return "tool invoked";
      },
      close() {},
    };
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: new ArcaneAdapter({
        baseUrl: "https://nas.example",
        apiKey: "unused",
        apiStyle: "legacy",
      }),
      token: "machine-test-token",
      mcp,
      machines: { configDir: dir },
    });
    const check = () =>
      app.handler.handle(
        new Request(
          `http://127.0.0.1:8787/v1/machines/services/${encodeURIComponent("mcp:notes")}/check`,
          {
            method: "POST",
            headers: { "X-Thebe-Token": "machine-test-token" },
          }
        )
      );

    expect(await (await check()).json()).toMatchObject({
      service: {
        id: "mcp:notes",
        canCheck: true,
        check: {
          status: "online",
          capabilities: ["mcp:notes/list"],
          capabilityCount: 1,
          durationMs: expect.any(Number),
          checkedAt: expect.any(String),
        },
      },
    });
    available = false;
    expect(await (await check()).json()).toMatchObject({
      service: { check: { status: "error", durationMs: expect.any(Number) } },
    });
    available = true;
    count = 50;
    expect(await (await check()).json()).toMatchObject({
      service: {
        check: {
          status: "online",
          capabilityCount: 50,
          capabilities: Array(40).fill("mcp:notes/list"),
        },
      },
    });
    disabled = true;
    expect(await (await check()).json()).toMatchObject({
      service: { check: null, canCheck: false },
    });
    expect(checkCalls).toBe(3);
    expect(invoked).toBe(false);
  });
});

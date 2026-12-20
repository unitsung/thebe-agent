import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArcaneAdapter } from "../../../src/plugins/infrastructure/arcane/adapter.ts";
import { createMcpClientRegistry } from "../../../src/plugins/integrations/mcp/index.ts";
import { OpenAPIService } from "../../../src/plugins/integrations/service-api/openapi.ts";
import { MediaBrowserAdapter } from "../../../src/plugins/media/media-browser/adapter.ts";
import { createFakeRuntime } from "../../support/runtime/index.ts";
import { createThebeApp } from "../../../src/app/create.ts";
import { createAgentDownloadHub } from "../../../src/app/services/downloads-service.ts";
import { saveIntegrationsConfig } from "../../../src/app/config/integrations-config.ts";
import type { DownloadProvider } from "../../../src/agent/capabilities/pipeline/interface.ts";

type InventoryRow = {
  displayName: string;
  serviceType: string;
  instanceId: string;
  connectionRevision: string;
  capabilities: string[];
};
async function inventory(response: Response) {
  const { instances } = (await response.json()) as {
    instances: InventoryRow[];
  };
  return instances;
}

describe("Bound service instances HTTP", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "thebe-instances-"));
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await rm(dir, { recursive: true, force: true });
  });

  function start(extra: Partial<Parameters<typeof createThebeApp>[0]> = {}) {
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: new ArcaneAdapter({
        baseUrl: "https://nas.example",
        apiKey: "private-arcane-key",
        apiStyle: "legacy",
        fetch: async () => Response.json({ data: [] }),
      }),
      mcp: createMcpClientRegistry({ cwd: dir, homeDir: dir, env: {} }),
      token: "test-token",
      machines: { configDir: dir, env: {}, containerConnection: "arcane" },
      ...extra,
    });
    return (path = "/v1/instances", init: RequestInit = {}) =>
      app.handler.handle(
        new Request(`http://127.0.0.1:8787${path}`, {
          ...init,
          headers: { "X-Thebe-Token": "test-token", ...init.headers },
        })
      );
  }

  it("protects stable machine assignments and separates same-kind storage connections across restarts", async () => {
    const backends = ["east", "west"].map((id) => ({
      id,
      type: "local",
      roots: [dir],
    }));
    const save = () =>
      writeFile(
        join(dir, "config.json"),
        JSON.stringify({ storage: { backends } })
      );
    await save();
    const request = start();
    expect(
      (await request(undefined, { headers: { "X-Thebe-Token": "wrong" } }))
        .status
    ).toBe(401);
    expect((await request(undefined, { method: "POST" })).status).toBe(404);
    for (const id of ["east", "west"]) {
      expect(
        (
          await request(`/v1/machines/services/storage%3A${id}`, {
            method: "PATCH",
            body: JSON.stringify({ machine: "Home NAS" }),
          })
        ).status
      ).toBe(200);
    }
    const response = await request();
    expect(response.status).toBe(200);
    const instances = await inventory(response);
    expect(instances).toEqual([
      expect.objectContaining({
        serviceType: "arcane",
        displayName: "Arcane",
        status: "online",
        source: "env",
        machine: null,
        capabilities: expect.arrayContaining(["container_list"]),
      }),
      ...["east", "west"].map((id) =>
        expect.objectContaining({
          serviceType: "local",
          displayName: id,
          status: "online",
          machine: "Home NAS",
          source: "config",
          capabilities: expect.arrayContaining(["files_list"]),
        })
      ),
    ]);
    const identities = instances.map(
      ({ displayName, instanceId, connectionRevision }) => ({
        displayName,
        instanceId,
        connectionRevision,
      })
    );
    expect(new Set(identities.map(({ instanceId }) => instanceId)).size).toBe(
      3
    );
    backends.reverse();
    await save();
    const next = await inventory(await start()());
    expect(next).toEqual(
      expect.arrayContaining(
        identities.map((id) => expect.objectContaining(id))
      )
    );
    expect(JSON.stringify(next)).not.toContain(dir);
    expect(JSON.stringify(next)).not.toContain("private-");
    expect(await (await request("/v1/health")).json()).toMatchObject({
      ok: true,
    });
    backends[0]!.roots = [join(dir, "unmounted")];
    await save();
    expect(
      (await inventory(await request())).find(
        (row) => row.displayName === "west"
      )
    ).toMatchObject({
      status: "offline",
    });
  });

  it("isolates stalled, offline and unauthorized probes without exposing remote data or credentials", async () => {
    await writeFile(
      join(dir, "machines.json"),
      JSON.stringify({ "openapi:up": "https://owner:private-machine@nas" })
    );
    const api = (id: string, transport: typeof fetch) =>
      new OpenAPIService(
        {
          id,
          baseURL: "https://nas.internal",
          headers: { Cookie: "session=private-cookie" },
        },
        transport
      );
    const request = start({
      machines: { configDir: dir, env: {}, probeTimeoutMs: 35 },
      emby: new MediaBrowserAdapter("emby", {
        apiKey: "private-key",
        baseUrl: "https://media.internal",
        userId: "private-user",
        fetch: async () => new Response("private-emby", { status: 403 }),
      }),
      serviceAPIProviders: [
        api("up", async () =>
          Response.json({
            openapi: "3.0.3",
            paths: { "/index": { get: { operationId: "private-operation" } } },
          })
        ),
        api("down", async () => {
          throw new TypeError("fetch failed with private-password");
        }),
        api("timeout", async () => new Promise<Response>(() => {})),
        api(
          "denied",
          async () => new Response("private-headers", { status: 401 })
        ),
      ],
    });
    const result = await inventory(await request());
    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          serviceType: "emby",
          status: "unauthorized",
          capabilities: expect.arrayContaining(["emby_libraries"]),
        }),
        expect.objectContaining({
          serviceType: "openapi",
          displayName: "up",
          machine: null,
          status: "online",
          capabilities: expect.arrayContaining(["service_discover"]),
        }),
        expect.objectContaining({ displayName: "down", status: "offline" }),
        expect.objectContaining({
          displayName: "timeout",
          status: "offline",
          checkedAt: expect.any(String),
        }),
        expect.objectContaining({
          displayName: "denied",
          status: "unauthorized",
        }),
      ])
    );
    expect(JSON.stringify(result)).not.toMatch(/private-|\.internal/);
  });

  it("binds only active download engines and retires old identities even after a settings rollback", async () => {
    const path = join(dir, "config.json");
    const qbittorrent = {
      baseUrl: "https://qbt.internal",
      username: "admin",
      password: "private-secret",
    };
    const save = (password: string) =>
      saveIntegrationsConfig(
        {
          qbittorrent: { ...qbittorrent, password },
          aria2: { baseUrl: "https://aria.internal", secret: "private-rpc" },
        },
        { path, env: {} }
      );
    save(qbittorrent.password);
    const provider: DownloadProvider = {
      service: "qbittorrent",
      async add() {
        return { submitted: 0 };
      },
      async list() {
        return [];
      },
      async get() {
        return undefined;
      },
      async pause() {},
    };
    const open = () => {
      const downloads = createAgentDownloadHub([provider], {
        configDir: dir,
        env: {},
      });
      const request = start({ pipeline: { downloads } });
      return async () => {
        const rows = await inventory(await request());
        return (engine: string) =>
          rows.find((row) => row.serviceType === engine)!;
      };
    };
    const read = open();
    const each = await read();
    const qbt = each("qbittorrent"),
      aria = each("aria2");
    expect(qbt).toMatchObject({
      displayName: "qBittorrent",
      serviceType: "qbittorrent",
      source: "config",
      status: "online",
      promptContexts: ["download"],
      capabilities: expect.arrayContaining([
        "download_list",
        "download_status",
        "download_pause",
      ]),
    });
    expect(qbt.capabilities).not.toContain("download_delete");
    expect(aria).toMatchObject({
      serviceType: "aria2",
      source: "config",
      status: "unknown",
      checkedAt: null,
      capabilities: [],
    });
    expect(JSON.stringify([qbt, aria])).not.toMatch(/private-|\.internal/);
    expect((await open()())("qbittorrent")).toMatchObject({
      instanceId: qbt.instanceId,
      connectionRevision: qbt.connectionRevision,
    });
    save("private-new");
    const edited = await read();
    const changed = edited("qbittorrent"),
      unchanged = edited("aria2");
    expect(changed).toMatchObject({
      instanceId: qbt.instanceId,
      status: "unknown",
      capabilities: [],
    });
    expect(changed.connectionRevision).not.toBe(qbt.connectionRevision);
    expect(unchanged.connectionRevision).toBe(aria.connectionRevision);
    save(qbittorrent.password);
    const reverted = (await read())("qbittorrent");
    expect(reverted.capabilities).toEqual([]);
    expect(reverted.connectionRevision).not.toBe(qbt.connectionRevision);
    expect((await open()())("qbittorrent")).toMatchObject({
      instanceId: qbt.instanceId,
      connectionRevision: reverted.connectionRevision,
      status: "online",
    });
  });

  it("distinguishes external services with the same name and reports config edits without probing a retired endpoint", async () => {
    const path = join(dir, "config.json");
    const save = (key: string) =>
      saveIntegrationsConfig(
        {
          radarr: {
            baseUrl: "https://radarr.internal",
            apiKey: "private-radarr",
          },
          serviceApis: [
            {
              id: "notes",
              baseURL: "https://notes.internal",
              headers: { "X-API-Key": key },
            },
          ],
        },
        { path, env: {} }
      );
    save("private-key");
    vi.stubGlobal(
      "fetch",
      async () => new Response("private-body", { status: 403 })
    );
    const request = start({
      machines: {
        configDir: dir,
        env: {
          THEBE_SONARR_URL: "http://server",
          THEBE_SONARR_API_KEY: "private-env",
        },
      },
      mcp: {
        ...createMcpClientRegistry({ cwd: dir, homeDir: dir, env: {} }),
        async listServers() {
          return [
            {
              name: "notes",
              configSource: "config",
              url: "https://private-user:private-token@host",
            },
            { name: "paused", configSource: "config", disabled: true },
            {
              name: "docs",
              configSource: "env",
              url: "https://docs.internal",
              headers: { Authorization: "Bearer private-session" },
            },
          ];
        },
        async checkServer(name) {
          if (name === "docs")
            return ["search", "private-session", "sk-private-token"].map(
              (tool) => ({
                id: `mcp:docs/${tool}`,
                name: tool,
                description: "private-description",
                category: "other",
                permission: "read",
                source: "external",
                serverName: "docs",
                inputSchema: {},
              })
            );
          throw new Error("fetch failed with private-error");
        },
      },
      serviceAPIProviders: [
        new OpenAPIService(
          { id: "notes", baseURL: "https://notes.internal" },
          async () => Response.json({ openapi: "3.0.3", paths: {} })
        ),
      ],
    });
    const first = await inventory(await request());
    expect(first).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          serviceType: "mcp",
          displayName: "notes",
          status: "offline",
        }),
        expect.objectContaining({
          serviceType: "mcp",
          displayName: "paused",
          status: "disabled",
          capabilities: [],
        }),
        expect.objectContaining({
          serviceType: "mcp",
          displayName: "docs",
          status: "online",
          capabilities: ["mcp:docs/search"],
        }),
        expect.objectContaining({
          serviceType: "openapi",
          displayName: "notes",
          source: "config",
          status: "online",
        }),
        expect.objectContaining({
          serviceType: "radarr",
          source: "config",
          status: "unauthorized",
        }),
        expect.objectContaining({
          serviceType: "sonarr",
          source: "env",
          status: "unauthorized",
        }),
      ])
    );
    expect(new Set(first.map((row) => row.instanceId)).size).toBe(6);
    expect(JSON.stringify(first)).not.toMatch(/private-|\.internal/);
    const api = first.find((row) => row.serviceType === "openapi")!;
    save("private-rotated");
    const updated = (await inventory(await request())).find(
      (row) => row.instanceId === api.instanceId
    )!;
    expect(updated).toMatchObject({ status: "unknown", capabilities: [] });
    expect(updated.connectionRevision).not.toBe(api.connectionRevision);
  });

  it("publishes the read-only schema and keeps operational errors free of secrets", async () => {
    const request = start();
    const spec = await (await request("/openapi.json")).json();
    expect(spec).toMatchObject({
      paths: {
        "/v1/instances": {
          get: {
            responses: {
              200: {
                content: {
                  "application/json": {
                    schema: {
                      $ref: "#/components/schemas/ServiceInstanceList",
                    },
                  },
                },
              },
            },
          },
        },
      },
      components: {
        schemas: {
          ServiceInstance: {
            required: expect.arrayContaining([
              "instanceId",
              "connectionRevision",
              "displayName",
              "serviceType",
              "machine",
              "source",
              "status",
              "checkedAt",
              "capabilities",
            ]),
          },
        },
      },
    });
    expect((await start({ token: undefined })()).status).toBe(401);
    await writeFile(join(dir, "machines.json"), "private-broken-api-key");
    const error = await request();
    expect(error.status).toBe(503);
    expect(await error.text()).not.toContain("private-");
  });
});

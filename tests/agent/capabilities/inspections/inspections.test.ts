import { describe, expect, it, vi } from "vitest";
import { ArcaneAdapter } from "../../../../src/plugins/infrastructure/arcane/adapter.ts";
import { DockerEngineAdapter } from "../../../../src/plugins/infrastructure/docker/adapter.ts";
import { Aria2DownloadProvider } from "../../../../src/plugins/storage/pipeline/aria2-downloads.ts";
import { createDownloadHub } from "../../../../src/plugins/storage/pipeline/download-hub.ts";
import { QBittorrentDownloadProvider } from "../../../../src/plugins/storage/qbittorrent/downloads.ts";
import { downloadItem } from "../../../support/download-item.ts";
import { createFakeRuntime } from "../../../support/runtime/index.ts";
import type {
  ContainerInfoProvider,
  ContainerSummary,
} from "../../../../src/agent/capabilities/containers.ts";
import type { DownloadProvider } from "../../../../src/agent/capabilities/pipeline/interface.ts";
import { ProviderError } from "../../../../src/agent/capabilities/containers.ts";
import { createThebeAgent } from "../../../../src/agent/index.ts";

function container(
  id: string,
  health?: ContainerSummary["health"]
): ContainerSummary {
  return {
    id,
    name: `worker-${id}`,
    image: "app:latest",
    state: "running",
    health,
    status: "Up",
    created: 0,
  };
}

function conversation(options: {
  containers?: ContainerSummary[];
  containerProvider?: ContainerInfoProvider;
  downloads?: DownloadProvider;
  modelResultLimit?: number;
}) {
  const fake = createFakeRuntime();
  const provider: ContainerInfoProvider = {
    listContainers: async () => options.containers ?? [],
    inspectContainer: async (id) => {
      const row = options.containers?.find((item) => item.id === id);
      if (!row) throw new Error("Unknown container");
      return { ...row, config: {} };
    },
    getContainerLogs: vi.fn(),
    getStatusSummary: vi.fn(),
  };
  const agent = createThebeAgent({
    runtime: fake.runtime,
    provider: options.containerProvider ?? provider,
    pipeline: { downloads: options.downloads },
    modelResultLimit: options.modelResultLimit,
  });
  return async (name: string, args: unknown) => {
    fake.queueTurns([{ kind: "tools", calls: [{ name, args }] }]);
    await agent.prompt("Inspect the services");
    const result = fake.inboundToolResults().at(-1)!;
    expect(result.toolName).toBe(name);
    const payload = result.text.split("\n").slice(1, -1).join("\n");
    return { ...result, value: result.isError ? payload : JSON.parse(payload) };
  };
}

describe("Read-only inspections in a conversation", () => {
  it("reports observed aria2 page sizes separately from limits and distinguishes paused from downloading", async () => {
    const aria = new Aria2DownloadProvider({
      baseUrl: "https://aria.example",
      fetch: async (_, init) => {
        const { method } = JSON.parse(String(init?.body));
        const result =
          method === "aria2.tellWaiting"
            ? [{ gid: "a".repeat(16), status: "paused" }]
            : method === "aria2.tellStopped"
              ? [{ gid: "b".repeat(16), status: "complete" }]
              : [];
        return Response.json({ jsonrpc: "2.0", id: "thebe", result });
      },
    });
    const call = conversation({ downloads: createDownloadHub([aria]) });
    const { value } = await call("download_list", {});
    expect(value).toMatchObject({
      total: 2,
      anomalies: 0,
      counts: { paused: 1, downloading: 0 },
      coverage: {
        checked: 2,
        flags: ["window_limited"],
        windows: [
          {
            source: "aria2",
            waiting: 100,
            recentStopped: 100,
            observed: { active: 0, waiting: 1, recentStopped: 1 },
          },
        ],
      },
    });
  });

  it("keeps phase totals separate from overlapping stall badges and same-name queues", async () => {
    const item = { hash: "a".repeat(40), name: "same", progress: 0.1 };
    const call = conversation({
      downloads: createDownloadHub([
        {
          service: "qbittorrent",
          add: vi.fn(),
          get: vi.fn(),
          list: async () => [
            downloadItem({
              ...item,
              state: "downloading",
              badges: ["no_progress"],
            }),
          ],
        },
        {
          service: "aria2",
          add: vi.fn(),
          get: vi.fn(),
          list: async () => [
            downloadItem({
              ...item,
              engine: "aria2",
              hash: "b".repeat(16),
              state: "error",
            }),
          ],
        },
      ]),
    });
    const { value } = await call("download_list", {
      view: "summary",
      limit: 1,
    });
    expect(value).toMatchObject({
      total: 2,
      anomalies: 2,
      page: { count: 1, hasMore: true },
      counts: { downloading: 1, error: 1, noProgress: 1 },
      byEngine: {
        qbittorrent: { downloading: 1, error: 0, noProgress: 1 },
        aria2: { downloading: 0, error: 1, noProgress: 0 },
      },
    });
  });

  it("counts status across pages without treating missing health as failure or success", async () => {
    const call = conversation({
      containers: [
        container("ok", "healthy"),
        container("bad", "unhealthy"),
        container("boot", "starting"),
        container("unknown"),
        { ...container("off"), state: "exited" },
        { ...container("stale", "healthy"), state: "exited" },
      ],
    });
    const { value } = await call("container_list", { limit: 1 });
    expect(value).toMatchObject({
      total: 6,
      page: { count: 1, hasMore: true },
      counts: {
        running: 4,
        nonRunning: 2,
        exited: 2,
        paused: 0,
        healthy: 1,
        unhealthy: 1,
        starting: 1,
        missing: 2,
        missingWhileRunning: 1,
      },
      missingHealthReason: "unknown",
    });
    const filtered = await call("container_list", { filter: "healthy" });
    expect(filtered.value).toMatchObject({
      total: 1,
      counts: { healthy: 1, missing: 0 },
      coverage: { checked: 6 },
    });
  });

  it("does not report an unreachable source as empty or healthy", async () => {
    const call = conversation({
      containerProvider: {
        listContainers: async () => {
          throw new ProviderError("UNREACHABLE", "connection failed");
        },
        inspectContainer: vi.fn(),
        getContainerLogs: vi.fn(),
        getStatusSummary: vi.fn(),
      },
    });
    const result = await call("container_list", {});
    expect(result.isError).toBe(true);
    expect(result.text).toContain("UNREACHABLE");
    expect(result.text).not.toMatch(/checked_empty|"normal"|"counts"/);
  });

  it("counts healthy containers and preserves late unhealthy and missing checks for follow-up", async () => {
    const call = conversation({
      containers: [
        ...Array.from({ length: 48 }, (_, i) =>
          container(`normal-${i}`, "healthy")
        ),
        container("bad", "unhealthy"),
        { ...container("unknown"), name: "worker-" + "x".repeat(2000) },
      ],
      modelResultLimit: 1200,
    });
    const summary = await call("container_list", {});
    expect(summary.value).toMatchObject({
      total: 50,
      normal: 48,
      anomalies: 2,
      containers: [
        { id: "bad", state: "running", health: "unhealthy" },
        { id: "unknown", state: "running", health: "missing" },
      ],
      coverage: { flags: [], checked: 50 },
    });
    expect(summary.text).not.toContain("worker-normal");
    const detail = await call("container_inspect", {
      id: summary.value.containers[0].id,
    });
    expect(detail.value).toMatchObject({
      name: "worker-bad",
      health: "unhealthy",
    });

    // A provider's page size can be smaller than the requested size.
    const pages = [
      container("normal", "healthy"),
      container("bad", "unhealthy"),
    ];
    const arcane = conversation({
      containerProvider: new ArcaneAdapter({
        apiKey: "fixture",
        apiStyle: "legacy",
        baseUrl: "https://arcane.example",
        fetch: async (input) => {
          const start = Number(
            new URL(String(input)).searchParams.get("start")
          );
          return Response.json({
            data: pages.slice(start, start + 1),
            pagination: { totalItems: 2 },
          });
        },
      }),
    });
    expect(
      (await arcane("container_list", { view: "summary" })).value
    ).toMatchObject({ total: 2, normal: 1, containers: [{ id: "bad" }] });
    pages.pop();
    expect((await arcane("container_list", { view: "summary" })).isError).toBe(
      true
    );
  });

  it("filters before paging and gives a gap-free next offset under the model limit", async () => {
    const containers = [
      container("green", "healthy"),
      container("unknown"),
      { ...container("stopped", "healthy"), state: "exited" as const },
      ...Array.from({ length: 12 }, (_, i) =>
        container(`bad-${i}`, "unhealthy")
      ),
    ];
    const call = conversation({ containers, modelResultLimit: 720 });
    for (const [filter, id] of [
      ["non_running", "stopped"],
      ["missing_health", "unknown"],
      ["healthy", "green"],
    ]) {
      const { value } = await call("container_list", { filter });
      expect(value).toMatchObject({ total: 1, containers: [{ id }] });
    }
    const ids: string[] = [];
    do {
      const { value, text } = await call("container_list", {
        view: "full",
        filter: "unhealthy",
        limit: 10,
        offset: ids.length,
      });
      expect(text).not.toContain("omitted");
      expect(value).toMatchObject({
        total: 12,
        page: { total: 12, offset: ids.length },
        coverage: { checked: 15 },
      });
      expect(value.containers.length).toBeGreaterThan(0);
      ids.push(...value.containers.map((item: ContainerSummary) => item.id));
      expect(value.page.hasMore).toBe(ids.length < 12);
      if (!value.page.hasMore) break;
      expect(value.coverage.flags).toEqual(["truncated_paginated"]);
      expect(value.page.nextOffset).toBe(ids.length);
      containers.reverse();
    } while (ids.length < 12);
    expect(ids.sort()).toEqual(
      Array.from({ length: 12 }, (_, i) => `bad-${i}`).sort()
    );
  });

  it("finds errored and stalled downloads beyond the listing cap and follows both references", async () => {
    const offlineHash = "e".repeat(40);
    const stalledHash = "f".repeat(40);
    const torrents = [
      ...Array.from({ length: 120 }, (_, i) => ({
        name: `healthy-${i}`,
        hash: i.toString(16).padStart(40, "0"),
        state: "downloading",
        progress: 0.2,
      })),
      { name: "bad", hash: offlineHash, state: "error", progress: 0.5 },
      {
        name: "stalled",
        hash: stalledHash,
        state: "stalledDL",
        progress: 0.25,
      },
    ];
    const qb = new QBittorrentDownloadProvider({
      baseUrl: "https://qb.example",
      username: "u",
      password: "p",
      fetch: async (input) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith("auth/login"))
          return new Response("Ok.", {
            headers: { "set-cookie": "SID=s; Path=/" },
          });
        const hash = url.searchParams.get("hashes");
        const limit = url.searchParams.get("limit");
        return Response.json(
          torrents
            .filter((row) => !hash || row.hash === hash)
            .slice(0, limit ? Number(limit) : undefined)
        );
      },
    });
    const call = conversation({ downloads: createDownloadHub([qb]) });
    expect((await call("download_list", {})).value).toMatchObject({
      total: 122,
      normal: 120,
      anomalies: 2,
      downloads: [{ phase: "error" }, { badges: ["no_progress"] }],
    });
    const first = await call("download_list", { view: "summary", limit: 1 });
    expect(first.value).toMatchObject({
      total: 122,
      normal: 120,
      anomalies: 2,
      page: { total: 2, count: 1, nextOffset: 1, hasMore: true },
      downloads: [{ name: "bad", phase: "error", ref: expect.any(String) }],
    });
    expect(first.text).not.toContain("healthy-");
    const second = await call("download_list", {
      view: "summary",
      offset: first.value.page.nextOffset,
    });
    expect(second.value).toMatchObject({
      page: { total: 2, offset: 1, count: 1, hasMore: false },
      downloads: [
        {
          name: "stalled",
          phase: "downloading",
          badges: ["no_progress"],
          ref: expect.any(String),
        },
      ],
    });
    for (const [result, filter] of [
      [first, "errored"],
      [second, "no_progress"],
    ] as const) {
      expect(result.text).not.toContain(offlineHash);
      expect(result.text).not.toContain(stalledHash);
      const { name, ref } = result.value.downloads[0];
      expect((await call("download_status", { ref })).value).toMatchObject({
        name,
        ref,
      });
      expect((await call("download_list", { filter })).value).toMatchObject({
        total: 1,
        downloads: [{ name }],
      });
    }
    torrents.splice(0, torrents.length, {
      hash: "invalid",
      name: "bad row",
      state: "error",
      progress: 0.1,
    });
    const malformed = await call("download_list", { view: "summary" });
    expect(malformed.isError).toBe(true);
    expect(malformed.text).not.toContain("checked_empty");
  });

  it("reports overlapping offline, limited and paged coverage and fails explicitly when all engines are down", async () => {
    let online = true;
    let malformed = false;
    const aria = new Aria2DownloadProvider({
      baseUrl: "https://aria.example",
      fetch: async (_input, init) => {
        if (!online) throw new Error("offline");
        const { method, params } = JSON.parse(String(init?.body));
        const result =
          method === "aria2.tellActive"
            ? Array.from({ length: 110 }, (_, i) => ({
                gid: i.toString(16).padStart(16, "0"),
                status: "active",
              }))
            : method === "aria2.tellStopped"
              ? [
                  { gid: "a".repeat(16), status: "complete" },
                  { gid: "b".repeat(16), status: "error" },
                  { gid: "c".repeat(16), status: "error" },
                ].slice(0, params[1])
              : [];
        return Response.json({
          jsonrpc: "2.0",
          id: "thebe",
          result: malformed ? {} : result,
        });
      },
    });
    const call = conversation({
      downloads: createDownloadHub([
        {
          service: "qbittorrent",
          add: vi.fn(),
          get: vi.fn(),
          list: async () => {
            throw new Error("timeout");
          },
        },
        aria,
      ]),
    });
    const first = await call("download_list", { filter: "errored", limit: 1 });
    expect(first.value).toMatchObject({
      total: 2,
      filter: "errored",
      byEngine: { aria2: { error: 2 } },
      downloads: [{ engine: "aria2", phase: "error", ref: expect.any(String) }],
      unreachable: ["qbittorrent: timeout"],
      page: { hasMore: true, nextOffset: 1 },
      coverage: {
        checked: 113,
        flags: ["partial_offline", "window_limited", "truncated_paginated"],
        windows: [
          { source: "aria2", active: "all", waiting: 100, recentStopped: 100 },
        ],
      },
    });
    expect(first.value.byEngine).not.toHaveProperty("qbittorrent");
    const empty = await call("download_list", {
      engine: "aria2",
      filter: "no_progress",
    });
    expect(empty.value).toMatchObject({
      total: 0,
      downloads: [],
      coverage: { flags: ["window_limited"] },
    });
    malformed = true;
    expect(
      (await call("download_list", { engine: "aria2", view: "summary" }))
        .isError
    ).toBe(true);
    online = false;
    const unavailable = await call("download_list", { view: "summary" });
    expect(unavailable.isError).toBe(true);
    expect(unavailable.text).toContain("qbittorrent");
    expect(unavailable.text).toContain("aria2");
    expect(unavailable.text).not.toContain("checked_empty");
  });

  it("only confirms an empty result after an exhaustive read and counts fully healthy inventories", async () => {
    const healthy = Array.from({ length: 50 }, (_, i) =>
      container(`normal-${i}`, "healthy")
    );
    const qb = {
      service: "qbittorrent",
      add: vi.fn(),
      get: vi.fn(),
      list: async () => [],
    };
    const call = conversation({ containers: healthy, downloads: qb });
    const allGood = await call("container_list", { view: "summary" });
    expect(allGood.value).toMatchObject({
      total: 50,
      normal: 50,
      anomalies: 0,
      containers: [],
      coverage: { checked: 50, flags: [] },
      page: { count: 0, hasMore: false },
    });
    healthy.length = 0;
    for (const tool of ["container_list", "download_list"]) {
      const result = await call(tool, { view: "summary" });
      expect(result.value).toMatchObject({
        total: 0,
        coverage: { checked: 0, flags: ["checked_empty"] },
        page: { count: 0, hasMore: false },
      });
    }
    const malformed = conversation({
      containerProvider: new DockerEngineAdapter({
        baseUrl: "https://docker.example",
        fetch: async () => Response.json({ errors: [] }),
      }),
    });
    expect(
      (await malformed("container_list", { view: "summary" })).isError
    ).toBe(true);
    const partial = conversation({
      downloads: createDownloadHub([
        qb,
        {
          ...qb,
          service: "aria2",
          list: async () => {
            throw new Error("timeout");
          },
        },
      ]),
    });
    expect(
      (await partial("download_list", { view: "summary" })).value
    ).toMatchObject({
      total: 0,
      coverage: { flags: ["partial_offline"] },
      unreachable: ["aria2: timeout"],
    });
  });
});

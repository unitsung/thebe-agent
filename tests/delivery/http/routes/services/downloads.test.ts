import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ContainerInfoProvider } from "../../../../../src/agent/capabilities/containers.ts";
import type {
  DownloadProvider,
  ReleaseSearchProvider,
} from "../../../../../src/agent/capabilities/pipeline/interface.ts";
import type { SqMusicProvider } from "../../../../../src/agent/capabilities/music-sources.ts";
import { createThebeApp } from "../../../../../src/app/create.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";
import { createThebeHttpContext } from "../../../../../src/delivery/http/context.ts";
import { handleDownloadsRoutes } from "../../../../../src/delivery/http/routes/services/downloads.ts";

function containerProvider(): ContainerInfoProvider {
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

describe("Downloads & Resource Search HTTP routes", () => {
  it("lists, adds, pauses, resumes, removes downloads and enforces quiesce", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-http-dl-"));
    try {
      const app = createThebeApp({
        runtime: createFakeRuntime().runtime,
        provider: containerProvider(),
      });
      const addSpy = vi.fn(async () => ({
        submitted: 1,
        engine: "qbittorrent",
      }));
      const pauseSpy = vi.fn(async () => {});
      const resumeSpy = vi.fn(async () => {});
      const removeSpy = vi.fn(async () => {});
      const mockHub: DownloadProvider = {
        service: "qbittorrent",
        list: async () => [
          {
            hash: "abc123",
            id: "abc123",
            name: "Ubuntu ISO",
            engine: "qbittorrent",
            phase: "downloading",
            badges: [],
            capabilities: ["pause", "remove"],
            state: "downloading",
            progress: 0.5,
          },
        ],
        get: async () => undefined,
        add: addSpy,
        pause: pauseSpy,
        resume: resumeSpy,
        remove: removeSpy,
      };

      const ctxOpts = {
        configPath: join(dir, "config.json"),
        env: {},
        downloadProvider: mockHub,
      };

      const listRes = await handleDownloadsRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/downloads"),
          {
            version: "test",
            agent: app.agent,
          }
        ),
        ctxOpts
      );
      expect(listRes?.status).toBe(200);
      expect(await listRes?.json()).toMatchObject({
        configured: true,
        downloads: [{ hash: "abc123", name: "Ubuntu ISO" }],
      });

      const read = vi.spyOn(mockHub, "list");
      const inspection = await handleDownloadsRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/downloads?view=inspection"),
          { version: "test", agent: app.agent }
        ),
        ctxOpts
      );
      expect(read).toHaveBeenCalledWith(
        expect.objectContaining({ inspection: true })
      );
      const compact = (provider: DownloadProvider) =>
        handleDownloadsRoutes(
          createThebeHttpContext(
            new Request(
              "http://127.0.0.1:8787/v1/downloads?view=inspection&format=summary"
            ),
            { version: "test", agent: app.agent }
          ),
          { ...ctxOpts, downloadProvider: provider }
        );
      const seed = (await mockHub.list({}))[0]!;
      const summary = await (
        await compact({
          ...mockHub,
          service: "qbittorrent+aria2",
          list: async ({ onInspectionWindow }) => {
            onInspectionWindow?.({
              source: "aria2",
              active: "all",
              waiting: 100,
              recentStopped: 100,
              observed: { active: 0, waiting: 0, recentStopped: 0 },
            });
            return Array.from({ length: 125 }, (_, i) => ({
              ...seed,
              name: "job-" + i,
              id: "id-" + i,
              phase: i >= 120 ? ("error" as const) : ("downloading" as const),
              badges: i === 119 ? ["no_progress" as const] : [],
            }));
          },
        })
      )?.json();
      expect(summary).toMatchObject({
        inspection: true,
        windows: [
          {
            source: "aria2",
            observed: { active: 0, waiting: 0, recentStopped: 0 },
          },
        ],
        summaries: [
          {
            engine: "qbittorrent",
            total: 125,
            failed: 5,
            downloading: 120,
            noProgress: 1,
            failedNames: ["job-120", "job-121", "job-122"],
          },
          { engine: "aria2", total: 0, failed: 0 },
        ],
        unreachable: [],
      });
      expect(summary).not.toHaveProperty("downloads");
      expect(JSON.stringify(summary)).not.toContain(seed.hash);
      const history = await (
        await compact({
          ...mockHub,
          list: async () => [
            { ...seed, id: "complete", phase: "completed", badges: [] },
            {
              ...seed,
              id: "removed",
              phase: "completed",
              badges: ["cancelled"],
            },
            { ...seed, id: "waiting", phase: "queued", badges: [] },
            {
              ...seed,
              id: "hidden",
              name: "hidden",
              phase: "error",
              badges: [],
            },
          ],
        })
      )?.json();
      expect(history).toMatchObject({
        summaries: [
          {
            total: 4,
            completed: 1,
            cancelled: 1,
            queued: 1,
            failed: 1,
            failedNames: [],
          },
        ],
      });
      const partial = await (
        await compact({
          ...mockHub,
          service: "qbittorrent+aria2",
          listWithProblems: async () => ({
            downloads: [],
            unreachable: ["aria2: private error"],
          }),
        })
      )?.json();
      expect(partial).toMatchObject({
        unreachable: ["aria2"],
        summaries: [{ engine: "qbittorrent", total: 0 }],
      });
      const failed = await compact({
        ...mockHub,
        list: async () => {
          throw new Error("private endpoint");
        },
      });
      expect(failed?.status).toBe(502);
      expect(await failed?.json()).toEqual({
        ok: false,
        error: "Download inspection unavailable",
      });
      expect(await inspection?.json()).toEqual({
        configured: true,
        inspection: true,
        engines: [],
        unreachable: [],
        downloads: [
          { name: "Ubuntu ISO", engine: "qbittorrent", phase: "downloading" },
        ],
      });

      const addRes = await handleDownloadsRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/downloads", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ urls: ["magnet:?xt=urn:btih:123"] }),
          }),
          { version: "test", agent: app.agent }
        ),
        ctxOpts
      );
      expect(addRes?.status).toBe(201);
      expect(addSpy).toHaveBeenCalledTimes(1);

      const pauseRes = await handleDownloadsRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/downloads/abc123/pause", {
            method: "POST",
          }),
          { version: "test", agent: app.agent }
        ),
        ctxOpts
      );
      expect(pauseRes?.status).toBe(200);
      expect(pauseSpy).toHaveBeenCalledWith(["abc123"]);

      const resumeRes = await handleDownloadsRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/downloads/abc123/resume", {
            method: "POST",
          }),
          { version: "test", agent: app.agent }
        ),
        ctxOpts
      );
      expect(resumeRes?.status).toBe(200);
      expect(resumeSpy).toHaveBeenCalledWith(["abc123"]);

      const delRes = await handleDownloadsRoutes(
        createThebeHttpContext(
          new Request(
            "http://127.0.0.1:8787/v1/downloads/abc123?deleteFiles=true",
            {
              method: "DELETE",
            }
          ),
          { version: "test", agent: app.agent }
        ),
        ctxOpts
      );
      expect(delRes?.status).toBe(200);
      expect(removeSpy).toHaveBeenCalledWith(["abc123"], true);

      await app.agent.quiesce();
      const blocked = await handleDownloadsRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/downloads", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ urls: ["https://example.com/a.iso"] }),
          }),
          { version: "test", agent: app.agent }
        ),
        ctxOpts
      );
      expect(blocked?.status).toBe(503);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("aggregates resource search across Prowlarr and SQMusic and queues SQMusic download", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-http-res-"));
    try {
      const app = createThebeApp({
        runtime: createFakeRuntime().runtime,
        provider: containerProvider(),
      });
      const prowlarr: ReleaseSearchProvider = {
        service: "prowlarr",
        search: async () => [
          {
            title: "Dune.Part.Two.2160p",
            downloadUrl: "magnet:?xt=urn:btih:dune",
            seeders: 50,
          },
        ],
      };
      const sqDownloadSpy = vi.fn(async () => ({ queued: true }));
      const sqmusic: SqMusicProvider = {
        read: async (input) => {
          if (input.action === "plugins") {
            return { plugins: [{ value: "kw", label: "酷我" }] };
          }
          return {
            plugin: "kw",
            songs: [
              {
                id: "s1",
                name: "稻香",
                artists: ["周杰伦"],
                qualities: ["FLAC"],
              },
            ],
          };
        },
        download: sqDownloadSpy,
      };
      const opts = {
        configPath: join(dir, "config.json"),
        env: {},
        prowlarrProvider: prowlarr,
        sqmusicProvider: sqmusic,
      };

      const searchRes = await handleDownloadsRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/resources/search?q=dune"),
          { version: "test", agent: app.agent }
        ),
        opts
      );
      expect(searchRes?.status).toBe(200);
      const searchBody = (await searchRes?.json()) as {
        prowlarr: Array<{ title: string }>;
        sqmusic: { plugin: string; items: { songs: Array<{ id: string }> } };
      };
      expect(searchBody.prowlarr[0]?.title).toBe("Dune.Part.Two.2160p");
      expect(searchBody.sqmusic.plugin).toBe("kw");
      expect(searchBody.sqmusic.items.songs[0]?.id).toBe("s1");

      const dlRes = await handleDownloadsRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/resources/sqmusic/download", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              plugin: "kw",
              id: "s1",
              query: "稻香",
              quality: "FLAC",
              kind: "song",
            }),
          }),
          { version: "test", agent: app.agent }
        ),
        opts
      );
      expect(dlRes?.status).toBe(201);
      expect(sqDownloadSpy).toHaveBeenCalledWith({
        plugin: "kw",
        id: "s1",
        query: "稻香",
        quality: "FLAC",
        kind: "song",
      });

      const tasks = await handleDownloadsRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/resources/sqmusic/tasks"),
          { version: "test", agent: app.agent }
        ),
        {
          ...opts,
          sqmusicProvider: {
            ...sqmusic,
            read: async (input) => ({
              asked: input,
              tasks: [{ id: 1, song: "稻香", status: "success" }],
            }),
          },
        }
      );
      expect(await tasks?.json()).toMatchObject({
        configured: true,
        asked: { action: "tasks", limit: 30 },
        tasks: [{ song: "稻香", status: "success" }],
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

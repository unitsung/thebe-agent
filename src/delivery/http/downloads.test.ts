import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ContainerInfoProvider } from "../../agent/capabilities/containers.ts";
import type {
  DownloadProvider,
  ReleaseSearchProvider,
} from "../../agent/capabilities/pipeline.ts";
import type { SqMusicProvider } from "../../agent/capabilities/music-sources.ts";
import { createThebeApp } from "../../app/create.ts";
import { createFakeRuntime } from "../../testing/runtime/index.ts";
import { createThebeHttpContext } from "./context.ts";
import { handleDownloadsRoutes } from "./routes/downloads.ts";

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
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

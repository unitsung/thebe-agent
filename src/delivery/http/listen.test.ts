import { get as httpGet } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import type { ActivityRecord } from "../../agent/activity/types.ts";
import { createThebeApp } from "../../app/create.ts";
import { createFakeRuntime } from "../../testing/runtime/index.ts";
import { createThebeHttpHandler } from "./handler.ts";
import { listenThebeHttp } from "./listen.ts";
import { resetApprovalEventStreamsForTests } from "./protocol/sse.ts";

describe("listenThebeHttp", () => {
  it("serves /v1/health on a bound port", async () => {
    const app = createThebeHttpHandler({
      version: "0.1.0",
    });
    const { server, url, bind } = await listenThebeHttp(app, {
      host: "127.0.0.1",
      port: 0,
    });
    try {
      const res = await fetch(`${url}/v1/health`);
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toEqual({
        ok: true,
        version: "0.1.0",
        runtimeId: null,
        capabilities: [],
      });
      expect(bind.startsWith("127.0.0.1:")).toBe(true);
      expect(url.startsWith("http://127.0.0.1:")).toBe(true);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it("propagates response socket backpressure before pulling more stream chunks", async () => {
    let pulls = 0;
    const totalChunks = 64;
    const chunkBytes = 64 * 1024;
    const fakeHandler = {
      handle: async () =>
        new Response(
          new ReadableStream<Uint8Array>(
            {
              pull(controller) {
                if (pulls >= totalChunks) {
                  controller.close();
                  return;
                }
                pulls += 1;
                controller.enqueue(new Uint8Array(chunkBytes).fill(65));
              },
            },
            { highWaterMark: 1 }
          ),
          { status: 200 }
        ),
    } as unknown as ReturnType<typeof createThebeHttpHandler>;

    const { server, url } = await listenThebeHttp(fakeHandler, {
      host: "127.0.0.1",
      port: 0,
      drainTimeoutMs: 5_000,
    });
    try {
      let receivedBytes = 0;
      let pullsWhilePaused = totalChunks;
      await new Promise<void>((resolve, reject) => {
        const req = httpGet(url, (res) => {
          res.pause();
          res.on("data", (chunk: Buffer) => {
            receivedBytes += chunk.length;
          });
          res.on("end", () => resolve());
          res.on("error", reject);
          void (async () => {
            await delay(60);
            pullsWhilePaused = pulls;
            res.resume();
          })();
        });
        req.on("error", reject);
      });

      expect(pullsWhilePaused).toBeLessThan(totalChunks);
      expect(receivedBytes).toBe(totalChunks * chunkBytes);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it("evicts a stalled SSE approval client after drainTimeoutMs and frees its stream slot", async () => {
    resetApprovalEventStreamsForTests({ max: 1 });
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: {
        listContainers: async () => [],
        inspectContainer: async (id) => ({
          id,
          name: "emby",
          image: "emby/embyserver:4.8",
          state: "exited",
          config: {},
        }),
        getContainerLogs: async () => "ok",
        getStatusSummary: async () => ({
          totalContainers: 1,
          runningContainers: 0,
          pausedContainers: 0,
          exitedContainers: 1,
          lastUpdated: 1,
        }),
        restartContainer: async () => {},
      },
    });
    // Exceed Linux/macOS loopback TCP send+receive buffers so a paused client reliably triggers backpressure.
    const padding = "x".repeat(16_384);
    const pending = Array.from({ length: 2_000 }, (_, index) => ({
      id: `stalled-${index}-${padding}`,
    })) as ActivityRecord[];
    vi.spyOn(app.agent, "listActivity").mockResolvedValue(pending);

    const { server, url } = await listenThebeHttp(app.handler, {
      host: "127.0.0.1",
      port: 0,
      drainTimeoutMs: 120,
    });
    let stalledReq: ReturnType<typeof httpGet> | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        stalledReq = httpGet(`${url}/v1/approval-events`, (res) => {
          expect(res.statusCode).toBe(200);
          res.pause();
          resolve();
        });
        stalledReq.on("error", reject);
      });

      const occupied = await fetch(`${url}/v1/approval-events`);
      expect(occupied.status).toBe(429);

      await vi.waitFor(
        async () => {
          const replacementAbort = new AbortController();
          const replacement = await fetch(`${url}/v1/approval-events`, {
            signal: replacementAbort.signal,
          });
          const status = replacement.status;
          replacementAbort.abort();
          await replacement.body?.cancel().catch(() => {});
          expect(status).toBe(200);
        },
        { timeout: 3_000, interval: 30 }
      );
    } finally {
      stalledReq?.destroy();
      resetApprovalEventStreamsForTests();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});

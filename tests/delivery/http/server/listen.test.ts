import { get as httpGet } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";
import type { ActivityRecord } from "../../../../src/agent/activity/types.ts";
import { createThebeApp } from "../../../../src/app/create.ts";
import { createDeviceRegistry } from "../../../../src/delivery/http/access/devices.ts";
import { createFakeRuntime } from "../../../support/runtime/index.ts";
import { createThebeHttpHandler } from "../../../../src/delivery/http/handler.ts";
import { drainThebeHttpServer } from "../../../../src/delivery/http/http-helpers.ts";
import { listenThebeHttp } from "../../../../src/delivery/http/server/listen.ts";
import { resetApprovalEventStreamsForTests } from "../../../../src/delivery/http/protocol/sse.ts";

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
    // A 4 MiB response can fit entirely in the loopback buffers before the client pauses.
    const totalChunks = 512;
    const chunkBytes = 64 * 1024;
    const chunk = new Uint8Array(chunkBytes).fill(65);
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
                controller.enqueue(chunk);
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

  it("clears idle session reaper and push notifier retry timers on quiesce", async () => {
    vi.useFakeTimers();
    const storeDir = await mkdtemp(join(tmpdir(), "thebe-quiesce-timers-"));
    try {
      const devices = createDeviceRegistry({
        dir: join(storeDir, "devices"),
      });
      await devices.register({
        token: "tok-1",
        platform: "ios",
        relayDeviceId: "relay-1",
        categories: ["thebe.activity"],
      });

      const fake = createFakeRuntime();
      const reapSpy = vi.fn();
      const pushFetch = vi.fn(async () => {
        throw new TypeError("relay offline");
      }) as unknown as typeof fetch;

      const app = createThebeApp({
        runtime: {
          ...fake.runtime,
          reapInactiveSessions: reapSpy,
        },
        provider: {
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
            lastUpdated: 0,
          }),
        },
        agentStoreDir: storeDir,
        sessionIdleTimeoutMs: 1_000,
        pushRelayUrl: "https://relay.example",
        pushFetch,
      });

      const session = await app.agent.createSession({ title: "idle-test" });
      await app.agent.deleteSession(session.thebeSessionId);

      // Enqueue a failed push notification so pushNotifier arms its retry backoff timer.
      await app.agent.setBackgroundTokenBudget?.({ dailyTokens: 100 });
      await app.agent.recordBackgroundUsage?.({
        id: "budget-hit",
        input: 60,
        output: 40,
        cacheWrite: 0,
      });
      await vi.waitFor(() => expect(pushFetch).toHaveBeenCalled());

      await app.agent.quiesce();
      const reapsAtQuiesce = reapSpy.mock.calls.length;
      const fetchesAtQuiesce = (
        pushFetch as unknown as ReturnType<typeof vi.fn>
      ).mock.calls.length;

      await vi.advanceTimersByTimeAsync(15_000);
      expect(reapSpy).toHaveBeenCalledTimes(reapsAtQuiesce);
      expect(pushFetch).toHaveBeenCalledTimes(fetchesAtQuiesce);

      await app.agent.unquiesce();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(reapSpy.mock.calls.length).toBeGreaterThan(reapsAtQuiesce);
      await app.agent.quiesce();
    } finally {
      vi.useRealTimers();
      await rm(storeDir, { recursive: true, force: true });
    }
  });

  it("keeps request.signal unaborted across a POST request body and multi-turn SSE /v1/messages", async () => {
    const fake = createFakeRuntime();
    fake.queueTurns([
      { kind: "text", text: "first turn reply" },
      { kind: "text", text: "second turn reply" },
    ]);
    let observedSignalAbortedAfterRead: boolean | undefined;
    const innerApp = createThebeApp({
      runtime: fake.runtime,
      provider: {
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
          lastUpdated: 0,
        }),
      },
    });
    const probeHandler = {
      handle: async (request: Request) => {
        if (request.url.endsWith("/signal-probe")) {
          await request.text();
          observedSignalAbortedAfterRead = request.signal.aborted;
          return new Response(
            JSON.stringify({ aborted: request.signal.aborted }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return innerApp.handler.handle(request);
      },
    } as unknown as ReturnType<typeof createThebeHttpHandler>;

    const { server, url } = await listenThebeHttp(probeHandler, {
      host: "127.0.0.1",
      port: 0,
    });
    try {
      const probe = await fetch(`${url}/signal-probe`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ check: true }),
      });
      expect(probe.status).toBe(200);
      expect(observedSignalAbortedAfterRead).toBe(false);

      const session = await innerApp.agent.createSession();
      const firstSse = await fetch(`${url}/v1/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
        },
        body: JSON.stringify({
          sessionId: session.thebeSessionId,
          text: "turn 1",
        }),
      });
      expect(firstSse.status).toBe(200);
      expect(firstSse.headers.get("x-accel-buffering")).toBe("no");
      const firstBody = await firstSse.text();
      expect(firstBody).toContain("first turn reply");
      expect(firstBody).toContain("event: session_end");

      const secondSse = await fetch(`${url}/v1/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
        },
        body: JSON.stringify({
          sessionId: session.thebeSessionId,
          text: "turn 2",
        }),
      });
      expect(secondSse.status).toBe(200);
      const secondBody = await secondSse.text();
      expect(secondBody).toContain("second turn reply");
      expect(secondBody).toContain("event: session_end");
    } finally {
      await innerApp.agent.quiesce();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it("awaits closing auxiliary web and gateway listeners during drainThebeHttpServer", async () => {
    const handler = createThebeHttpHandler({ version: "0.1.0" });
    const main = await listenThebeHttp(handler, { host: "127.0.0.1", port: 0 });
    const web = await listenThebeHttp(handler, { host: "127.0.0.1", port: 0 });
    const gateway = await listenThebeHttp(handler, {
      host: "127.0.0.1",
      port: 0,
    });
    let webClosed = false;
    let gatewayClosed = false;
    const origWebClose = web.server.close.bind(web.server);
    const origGatewayClose = gateway.server.close.bind(gateway.server);
    web.server.close = ((cb?: (err?: Error) => void) => {
      return origWebClose((err) => {
        setTimeout(() => {
          webClosed = true;
          cb?.(err);
        }, 25);
      });
    }) as typeof web.server.close;
    gateway.server.close = ((cb?: (err?: Error) => void) => {
      return origGatewayClose((err) => {
        setTimeout(() => {
          gatewayClosed = true;
          cb?.(err);
        }, 25);
      });
    }) as typeof gateway.server.close;

    await drainThebeHttpServer(main.server, async () => {}, [
      web.server,
      gateway.server,
    ]);
    expect(webClosed).toBe(true);
    expect(gatewayClosed).toBe(true);
  });
});

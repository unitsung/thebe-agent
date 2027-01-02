import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ContainerInfoProvider } from "../../../../../src/agent/capabilities/containers.ts";
import { createThebeApp } from "../../../../../src/app/create.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";
import { createThebeHttpContext } from "../../../../../src/delivery/http/context.ts";
import { handlePersonalRoutes } from "../../../../../src/delivery/http/routes/services/personal.ts";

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

describe("Personal services HTTP routes", () => {
  it("reports configured services and proxies CloudSaver, AutoBangumi, QMediaSync, QuarkAutoSave, and Arr", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-http-personal-"));
    try {
      const app = createThebeApp({
        runtime: createFakeRuntime().runtime,
        provider: containerProvider(),
      });
      const env = {
        THEBE_CLOUDSAVER_BASE_URL: "http://cs.local:8008",
        THEBE_CLOUDSAVER_TOKEN: "cs-tok",
        THEBE_AUTOBANGUMI_URL: "http://ab.local:7892",
        THEBE_AUTOBANGUMI_TOKEN: "ab-tok",
        THEBE_QMEDIASYNC_URL: "http://qms.local:12333",
        THEBE_QMEDIASYNC_TOKEN: "qms-tok",
        THEBE_QUARK_AUTOSAVE_URL: "http://qas.local:5005",
        THEBE_QUARK_AUTOSAVE_TOKEN: "qas-tok",
        THEBE_RADARR_URL: "http://radarr.local:7878",
        THEBE_RADARR_API_KEY: "radarr-key",
      };

      const fetchImpl: typeof fetch = async (input) => {
        const url = String(input);
        if (url.startsWith("http://cs.local:8008/api/search")) {
          return new Response(
            JSON.stringify({
              success: true,
              data: {
                results: [
                  {
                    title: "Test Share",
                    shareCode: "sc123",
                    receiveCode: "pwd",
                    cloudType: "quark",
                  },
                ],
              },
            }),
            { status: 200 }
          );
        }
        if (url === "http://ab.local:7892/api/v1/status") {
          return new Response(
            JSON.stringify({ version: "3.1", status: true }),
            { status: 200 }
          );
        }
        if (url === "http://ab.local:7892/api/v1/bangumi/get/all") {
          return new Response(
            JSON.stringify([
              { id: 7, official_title: "Frieren", deleted: false },
            ]),
            { status: 200 }
          );
        }
        if (url === "http://ab.local:7892/api/v1/rss") {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url === "http://qms.local:12333/api/sync/path/start") {
          return new Response(
            JSON.stringify({ code: 200, data: { task_id: 99 } }),
            {
              status: 200,
            }
          );
        }
        if (url.startsWith("http://qas.local:5005/data")) {
          return new Response(
            JSON.stringify({
              success: true,
              data: {
                crontab: "0 * * * *",
                tasklist: [
                  {
                    taskname: "Show",
                    shareurl: "https://pan.quark.cn/s/abc",
                    savepath: "/tv",
                  },
                ],
              },
            }),
            { status: 200 }
          );
        }
        if (url.startsWith("http://radarr.local:7878/api/v3/movie/lookup")) {
          return new Response(
            JSON.stringify([{ tmdbId: 55, title: "Inception", year: 2010 }]),
            {
              status: 200,
            }
          );
        }
        return new Response("Not Found", { status: 404 });
      };

      const opts = { configPath: join(dir, "config.json"), env, fetchImpl };

      const statusRes = await handlePersonalRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/personal/status"),
          {
            version: "test",
            agent: app.agent,
          }
        ),
        opts
      );
      expect(statusRes?.status).toBe(200);
      expect(await statusRes?.json()).toEqual({
        configured: {
          mediary: false,
          cloudsaver: true,
          autobangumi: true,
          qmediasync: true,
          quarkAutoSave: true,
          radarr: true,
          sonarr: false,
          seerr: false,
        },
      });

      const csRes = await handlePersonalRoutes(
        createThebeHttpContext(
          new Request(
            "http://127.0.0.1:8787/v1/personal/cloudsaver/search?q=test"
          ),
          { version: "test", agent: app.agent }
        ),
        opts
      );
      expect(csRes?.status).toBe(200);
      expect(await csRes?.json()).toMatchObject({
        results: [{ shareCode: "sc123", cloudType: "quark" }],
      });

      const abRes = await handlePersonalRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/personal/autobangumi/overview"),
          { version: "test", agent: app.agent }
        ),
        opts
      );
      expect(abRes?.status).toBe(200);
      expect(await abRes?.json()).toMatchObject({
        bangumi: [{ id: 7, title: "Frieren" }],
      });

      const qmsSyncRes = await handlePersonalRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/personal/qmediasync/sync", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ pathId: 1 }),
          }),
          { version: "test", agent: app.agent }
        ),
        opts
      );
      expect(qmsSyncRes?.status).toBe(200);
      expect(await qmsSyncRes?.json()).toEqual({ ok: true, taskId: 99 });

      const qasRes = await handlePersonalRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/personal/quark-autosave/tasks"),
          { version: "test", agent: app.agent }
        ),
        opts
      );
      expect(qasRes?.status).toBe(200);
      expect(await qasRes?.json()).toMatchObject({
        crontab: "0 * * * *",
        tasks: [{ taskname: "Show" }],
      });

      const arrRes = await handlePersonalRoutes(
        createThebeHttpContext(
          new Request(
            "http://127.0.0.1:8787/v1/personal/arr/search?service=radarr&q=inception"
          ),
          { version: "test", agent: app.agent }
        ),
        opts
      );
      expect(arrRes?.status).toBe(200);
      expect(await arrRes?.json()).toMatchObject({
        results: [{ id: 55, title: "Inception" }],
      });

      // Quiesce blocks mutations
      await app.agent.quiesce();
      const blocked = await handlePersonalRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/personal/qmediasync/sync", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ pathId: 1 }),
          }),
          { version: "test", agent: app.agent }
        ),
        opts
      );
      expect(blocked?.status).toBe(503);

      await app.agent.unquiesce();
      const badJsonRes = await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/personal/qmediasync/sync", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{not-json",
        })
      );
      // Verify through handlePersonalRoutes directly too so standalone callers get 400, not 502.
      const directBadJson = await handlePersonalRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/personal/qmediasync/sync", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{not-json",
          }),
          { version: "test", agent: app.agent }
        ),
        opts
      );
      expect(badJsonRes.status).toBe(400);
      expect(directBadJson?.status).toBe(400);

      const trailingRes = await handlePersonalRoutes(
        createThebeHttpContext(
          new Request(
            "http://127.0.0.1:8787/v1/personal/qmediasync/sync/extra",
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ pathId: 1 }),
            }
          ),
          { version: "test", agent: app.agent }
        ),
        opts
      );
      expect(trailingRes).toBeUndefined();

      const leakingUpstream = await handlePersonalRoutes(
        createThebeHttpContext(
          new Request("http://127.0.0.1:8787/v1/personal/qmediasync/sync", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ pathId: 1 }),
          }),
          { version: "test", agent: app.agent }
        ),
        {
          env,
          fetchImpl: async () => {
            throw new Error(
              "request to http://qms.local:12333/api?token=top-secret-leaked failed"
            );
          },
        }
      );
      expect(leakingUpstream?.status).toBe(502);
      const errText = await leakingUpstream?.text();
      expect(errText).not.toContain("top-secret-leaked");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

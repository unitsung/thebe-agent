import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  loadSourcesConfig,
  saveSourcesConfig,
} from "../../../src/app/config/sources-config.ts";
import { createThebeHttpContext } from "../../../src/delivery/http/context.ts";
import { handleSettingsRoutes } from "../../../src/delivery/http/routes/settings/settings.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "thebe-sources-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("sources-config", () => {
  it("returns sensible defaults when config.json is absent", () => {
    const dir = makeTempDir();
    const view = loadSourcesConfig(dir, {});
    expect(view).toEqual({
      sources: {
        containerHealth: false,
        downloadCompleted: false,
        intervalMs: 60_000,
      },
      evalMaxPerHour: 60,
      envOverridden: false,
    });
  });

  it("persists source watchers and evalMaxPerHour to config.json", () => {
    const dir = makeTempDir();
    const saved = saveSourcesConfig(
      dir,
      {
        sources: {
          containerHealth: true,
          downloadCompleted: true,
          intervalMs: 15_000,
        },
        evalMaxPerHour: 24,
      },
      {}
    );
    expect(saved.sources).toEqual({
      containerHealth: true,
      downloadCompleted: true,
      intervalMs: 15_000,
    });
    expect(saved.evalMaxPerHour).toBe(24);
    expect(loadSourcesConfig(dir, {})).toEqual(saved);
  });

  it("lets environment variables override stored config and marks envOverridden", () => {
    const dir = makeTempDir();
    saveSourcesConfig(
      dir,
      {
        sources: {
          containerHealth: false,
          downloadCompleted: false,
          intervalMs: 30_000,
        },
        evalMaxPerHour: 10,
      },
      {}
    );
    const view = loadSourcesConfig(dir, {
      THEBE_SOURCES: "container-health,download-completed",
      THEBE_SOURCE_INTERVAL_MS: "5000",
      THEBE_EVAL_MAX_PER_HOUR: "0",
    });
    expect(view).toEqual({
      sources: {
        containerHealth: true,
        downloadCompleted: true,
        intervalMs: 5000,
      },
      evalMaxPerHour: 0,
      envOverridden: true,
    });
  });

  it("keeps the stored interval when only the enabled sources are overridden", () => {
    const dir = makeTempDir();
    saveSourcesConfig(
      dir,
      {
        sources: { downloadCompleted: true, intervalMs: 15_000 },
        evalMaxPerHour: 12,
      },
      {}
    );
    expect(
      loadSourcesConfig(dir, {
        THEBE_SOURCES: " Container-Health ",
        THEBE_SOURCE_INTERVAL_MS: "5",
        THEBE_EVAL_MAX_PER_HOUR: "2.5",
      })
    ).toEqual({
      sources: {
        containerHealth: true,
        downloadCompleted: false,
        intervalMs: 15_000,
      },
      evalMaxPerHour: 12,
      envOverridden: true,
    });
    expect(
      loadSourcesConfig(dir, { THEBE_SOURCES: " " }).sources.downloadCompleted
    ).toBe(true);
    expect(
      loadSourcesConfig(dir, { THEBE_SOURCES: "unknown" }).sources
        .downloadCompleted
    ).toBe(false);
  });

  it("serves GET and PUT /v1/settings/sources via handleSettingsRoutes", async () => {
    const dir = makeTempDir();
    const getCtx = createThebeHttpContext(
      new Request("http://127.0.0.1/v1/settings/sources"),
      { version: "test" }
    );
    const getRes = await handleSettingsRoutes(getCtx, {
      configDir: dir,
      env: {},
    });
    expect(getRes?.status).toBe(200);
    expect(await getRes?.json()).toMatchObject({
      evalMaxPerHour: 60,
      envOverridden: false,
    });

    const putCtx = createThebeHttpContext(
      new Request("http://127.0.0.1/v1/settings/sources", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sources: { containerHealth: true, intervalMs: 20_000 },
          evalMaxPerHour: 12,
        }),
      }),
      { version: "test" }
    );
    const putRes = await handleSettingsRoutes(putCtx, {
      configDir: dir,
      env: {},
    });
    expect(putRes?.status).toBe(200);
    expect(await putRes?.json()).toMatchObject({
      sources: {
        containerHealth: true,
        downloadCompleted: false,
        intervalMs: 20_000,
      },
      evalMaxPerHour: 12,
      restartRequired: true,
    });
  });
});

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildEffectiveIntegrationsEnv,
  IntegrationsRevisionError,
  IntegrationsValidationError,
  integrationsConfigView,
  loadIntegrationsConfig,
  saveIntegrationsConfig,
} from "./integrations-config.ts";

const tempDirs: string[] = [];

function tempConfigPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "thebe-integrations-cfg-"));
  tempDirs.push(dir);
  return join(dir, "config.json");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("integrations-config", () => {
  it("falls back to environment variables and redacts secrets in view", () => {
    const path = tempConfigPath();
    const env = {
      THEBE_QBITTORRENT_URL: "http://127.0.0.1:8080/",
      THEBE_QBITTORRENT_USERNAME: "admin",
      THEBE_QBITTORRENT_PASSWORD: "secret-password",
      THEBE_PROWLARR_URL: "http://127.0.0.1:9696",
      THEBE_PROWLARR_API_KEY: "prowlarr-key",
    };

    const view = integrationsConfigView({ path, env });
    expect(view.source).toBe("env");
    expect(view.serviceSources.qbittorrent).toBe("env");
    expect(view.serviceSources.prowlarr).toBe("env");
    expect(view.serviceSources.aria2).toBe("none");
    expect(view.services.qbittorrent).toEqual({
      baseUrl: "http://127.0.0.1:8080",
      username: "admin",
      hasPassword: true,
    });
    expect(view.services.prowlarr).toEqual({
      baseUrl: "http://127.0.0.1:9696",
      hasApiKey: true,
    });
    expect(JSON.stringify(view)).not.toContain("secret-password");
    expect(JSON.stringify(view)).not.toContain("prowlarr-key");
  });

  it("saves config atomically, preserves unrelated keys, and retains omitted secrets", () => {
    const path = tempConfigPath();
    writeFileSync(
      path,
      JSON.stringify({ runtime: "pi", customKey: 42 }),
      "utf8"
    );

    const initial = integrationsConfigView({ path, env: {} });
    const firstSave = saveIntegrationsConfig(
      {
        revision: initial.revision,
        services: {
          qbittorrent: {
            baseUrl: "http://nas:8080",
            username: "admin",
            password: "initial-password",
          },
          radarr: {
            baseUrl: "http://nas:7878",
            apiKey: "radarr-secret",
          },
        },
      },
      { path, env: {}, revision: initial.revision }
    );

    expect(firstSave.serviceSources.qbittorrent).toBe("config");
    expect(firstSave.services.qbittorrent?.hasPassword).toBe(true);
    expect(firstSave.services.radarr?.hasApiKey).toBe(true);

    // Edit baseUrl without supplying password again -> secret must be kept.
    const secondSave = saveIntegrationsConfig(
      {
        services: {
          qbittorrent: {
            baseUrl: "http://nas:8081",
            username: "admin",
          },
        },
      },
      { path, env: {}, revision: firstSave.revision }
    );
    expect(secondSave.services.qbittorrent).toEqual({
      baseUrl: "http://nas:8081",
      username: "admin",
      hasPassword: true,
    });

    const loaded = loadIntegrationsConfig({ path, env: {} });
    expect(loaded.services.qbittorrent?.password).toBe("initial-password");
    expect(loaded.services.radarr?.apiKey).toBe("radarr-secret");

    const disk = JSON.parse(readFileSync(path, "utf8")) as Record<
      string,
      unknown
    >;
    expect(disk.runtime).toBe("pi");
    expect(disk.customKey).toBe(42);
  });

  it("rejects stale revisions and invalid URLs, and builds effective env", () => {
    const path = tempConfigPath();
    const initial = integrationsConfigView({ path, env: {} });

    const saved = saveIntegrationsConfig(
      {
        services: {
          aria2: { baseUrl: "http://127.0.0.1:6800", secret: "rpc-sec" },
          serviceApis: [
            {
              id: "homelab-api",
              baseURL: "http://192.168.1.50:9000",
              openapiPath: "/openapi.json",
              headers: { "X-Api-Key": "inline-secret" },
            },
          ],
        },
      },
      { path, env: {}, revision: initial.revision }
    );

    expect(() =>
      saveIntegrationsConfig(
        { services: { netease: { baseUrl: "http://127.0.0.1:3000" } } },
        { path, env: {}, revision: initial.revision }
      )
    ).toThrow(IntegrationsRevisionError);

    expect(() =>
      saveIntegrationsConfig(
        { services: { netease: { baseUrl: "ftp://invalid" } } },
        { path, env: {}, revision: saved.revision }
      )
    ).toThrow(IntegrationsValidationError);

    const effective = buildEffectiveIntegrationsEnv({}, { path });
    expect(effective.THEBE_ARIA2_URL).toBe("http://127.0.0.1:6800");
    expect(effective.THEBE_ARIA2_SECRET).toBe("rpc-sec");
    const parsedApis = JSON.parse(
      effective.THEBE_SERVICE_APIS ?? "[]"
    ) as Array<{
      id: string;
      headersEnv?: Record<string, string>;
    }>;
    expect(parsedApis).toHaveLength(1);
    const headerEnvVar = parsedApis[0]?.headersEnv?.["X-Api-Key"];
    expect(headerEnvVar).toBeTruthy();
    expect(effective[headerEnvVar!]).toBe("inline-secret");
  });
});

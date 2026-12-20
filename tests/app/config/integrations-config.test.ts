import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildEffectiveIntegrationsEnv,
  INTEGRATION_SERVICE_DESCRIPTORS,
  INTEGRATION_SERVICE_IDS,
  IntegrationsRevisionError,
  IntegrationsValidationError,
  integrationsConfigView,
  loadIntegrationsConfig,
  saveIntegrationsConfig,
} from "../../../src/app/config/integrations-config.ts";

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

  it("clears all baseEnv credentials when config.json overrides baseUrl without secrets", () => {
    const path = tempConfigPath();
    const baseEnv: Record<string, string> = {
      THEBE_QBITTORRENT_URL: "http://old-qbt:8080",
      THEBE_QBITTORRENT_USERNAME: "old-qbt-user",
      THEBE_QBITTORRENT_PASSWORD: "old-qbt-password",
      THEBE_ARIA2_URL: "http://old-aria2:6800",
      THEBE_ARIA2_SECRET: "old-aria2-secret",
      PROWLARR_URL: "http://old-prowlarr:9696",
      PROWLARR_API_KEY: "old-prowlarr-legacy-key",
      THEBE_PROWLARR_API_KEY: "old-prowlarr-key",
      THEBE_CLOUDSAVER_BASE_URL: "http://old-cs:8008",
      THEBE_CLOUDSAVER_USERNAME: "old-cs-user",
      THEBE_CLOUDSAVER_PASSWORD: "old-cs-password",
      THEBE_CLOUDSAVER_TOKEN: "old-cs-token",
      THEBE_SQMUSIC_URL: "http://old-sq:8099",
      THEBE_SQMUSIC_USERNAME: "old-sq-user",
      THEBE_SQMUSIC_PASSWORD: "old-sq-password",
      THEBE_AUTOBANGUMI_URL: "http://old-ab:7892",
      THEBE_AUTOBANGUMI_USERNAME: "old-ab-user",
      THEBE_AUTOBANGUMI_PASSWORD: "old-ab-password",
      THEBE_AUTOBANGUMI_TOKEN: "old-ab-token",
      THEBE_QMEDIASYNC_URL: "http://old-qms:12333",
      THEBE_QMEDIASYNC_USERNAME: "old-qms-user",
      THEBE_QMEDIASYNC_PASSWORD: "old-qms-password",
      THEBE_QMEDIASYNC_TOKEN: "old-qms-token",
      THEBE_QUARK_AUTOSAVE_URL: "http://old-qas:5005",
      THEBE_QUARK_AUTOSAVE_TOKEN: "old-qas-token",
      THEBE_RADARR_URL: "http://old-radarr:7878",
      THEBE_RADARR_API_KEY: "old-radarr-key",
      THEBE_SONARR_URL: "http://old-sonarr:8989",
      THEBE_SONARR_API_KEY: "old-sonarr-key",
      THEBE_SEERR_URL: "http://old-seerr:5055",
      THEBE_SEERR_API_KEY: "old-seerr-key",
      PROXMOX_BASE_URL: "https://old-pve:8006",
      PROXMOX_TOKEN_ID: "old@pam!tok",
      PROXMOX_API_KEY: "old-pve-secret",
      PORTAINER_BASE_URL: "http://old-portainer:9000",
      PORTAINER_API_KEY: "old-portainer-key",
      BESZEL_BASE_URL: "http://old-beszel:8090",
      BESZEL_API_KEY: "old-beszel-key",
      UNIFI_BASE_URL: "https://old-unifi:8443",
      UNIFI_API_KEY: "old-unifi-key",
      PIHOLE_BASE_URL: "http://old-pihole",
      PIHOLE_API_KEY: "old-pihole-key",
      ADGUARD_BASE_URL: "http://old-adguard",
      ADGUARD_USERNAME: "old-adg-user",
      ADGUARD_PASSWORD: "old-adg-password",
    };

    writeFileSync(
      path,
      JSON.stringify({
        integrations: {
          qbittorrent: { baseUrl: "http://new-qbt:8080" },
          aria2: { baseUrl: "http://new-aria2:6800" },
          prowlarr: { baseUrl: "http://new-prowlarr:9696" },
          cloudsaver: { baseUrl: "http://new-cs:8008" },
          sqmusic: { baseUrl: "http://new-sq:8099" },
          autobangumi: { baseUrl: "http://new-ab:7892" },
          qmediasync: { baseUrl: "http://new-qms:12333" },
          quarkAutoSave: { baseUrl: "http://new-qas:5005" },
          radarr: { baseUrl: "http://new-radarr:7878" },
          sonarr: { baseUrl: "http://new-sonarr:8989" },
          seerr: { baseUrl: "http://new-seerr:5055" },
          proxmox: { baseUrl: "https://new-pve:8006" },
          portainer: { baseUrl: "http://new-portainer:9000" },
          beszel: { baseUrl: "http://new-beszel:8090" },
          unifi: { baseUrl: "https://new-unifi:8443" },
          pihole: { baseUrl: "http://new-pihole" },
          adguard: { baseUrl: "http://new-adguard" },
        },
      }),
      "utf8"
    );

    const effective = buildEffectiveIntegrationsEnv(baseEnv, { path });

    expect(effective.THEBE_QBITTORRENT_URL).toBe("http://new-qbt:8080");
    expect(effective.THEBE_QBITTORRENT_USERNAME).toBeUndefined();
    expect(effective.THEBE_QBITTORRENT_PASSWORD).toBeUndefined();
    expect(effective.THEBE_ARIA2_URL).toBe("http://new-aria2:6800");
    expect(effective.THEBE_ARIA2_SECRET).toBeUndefined();
    expect(effective.THEBE_PROWLARR_URL).toBe("http://new-prowlarr:9696");
    expect(effective.PROWLARR_URL).toBeUndefined();
    expect(effective.THEBE_PROWLARR_API_KEY).toBeUndefined();
    expect(effective.PROWLARR_API_KEY).toBeUndefined();
    expect(effective.THEBE_CLOUDSAVER_BASE_URL).toBe("http://new-cs:8008");
    expect(effective.THEBE_CLOUDSAVER_USERNAME).toBeUndefined();
    expect(effective.THEBE_CLOUDSAVER_PASSWORD).toBeUndefined();
    expect(effective.THEBE_CLOUDSAVER_TOKEN).toBeUndefined();
    expect(effective.THEBE_SQMUSIC_URL).toBe("http://new-sq:8099");
    expect(effective.THEBE_SQMUSIC_USERNAME).toBeUndefined();
    expect(effective.THEBE_SQMUSIC_PASSWORD).toBeUndefined();
    expect(effective.THEBE_AUTOBANGUMI_URL).toBe("http://new-ab:7892");
    expect(effective.THEBE_AUTOBANGUMI_USERNAME).toBeUndefined();
    expect(effective.THEBE_AUTOBANGUMI_PASSWORD).toBeUndefined();
    expect(effective.THEBE_AUTOBANGUMI_TOKEN).toBeUndefined();
    expect(effective.THEBE_QMEDIASYNC_URL).toBe("http://new-qms:12333");
    expect(effective.THEBE_QMEDIASYNC_USERNAME).toBeUndefined();
    expect(effective.THEBE_QMEDIASYNC_PASSWORD).toBeUndefined();
    expect(effective.THEBE_QMEDIASYNC_TOKEN).toBeUndefined();
    expect(effective.THEBE_QUARK_AUTOSAVE_URL).toBe("http://new-qas:5005");
    expect(effective.THEBE_QUARK_AUTOSAVE_TOKEN).toBeUndefined();
    expect(effective.THEBE_RADARR_URL).toBe("http://new-radarr:7878");
    expect(effective.THEBE_RADARR_API_KEY).toBeUndefined();
    expect(effective.THEBE_SONARR_URL).toBe("http://new-sonarr:8989");
    expect(effective.THEBE_SONARR_API_KEY).toBeUndefined();
    expect(effective.THEBE_SEERR_URL).toBe("http://new-seerr:5055");
    expect(effective.THEBE_SEERR_API_KEY).toBeUndefined();
    expect(effective.PROXMOX_BASE_URL).toBe("https://new-pve:8006");
    expect(effective.PROXMOX_TOKEN_ID).toBeUndefined();
    expect(effective.PROXMOX_API_KEY).toBeUndefined();
    expect(effective.PORTAINER_BASE_URL).toBe("http://new-portainer:9000");
    expect(effective.PORTAINER_API_KEY).toBeUndefined();
    expect(effective.BESZEL_BASE_URL).toBe("http://new-beszel:8090");
    expect(effective.BESZEL_API_KEY).toBeUndefined();
    expect(effective.UNIFI_BASE_URL).toBe("https://new-unifi:8443");
    expect(effective.UNIFI_API_KEY).toBeUndefined();
    expect(effective.PIHOLE_BASE_URL).toBe("http://new-pihole");
    expect(effective.PIHOLE_API_KEY).toBeUndefined();
    expect(effective.ADGUARD_BASE_URL).toBe("http://new-adguard");
    expect(effective.ADGUARD_USERNAME).toBeUndefined();
    expect(effective.ADGUARD_PASSWORD).toBeUndefined();
  });

  it("does not copy env secrets onto a changed baseUrl on saveIntegrationsConfig, projects all configured personal/arr services to env, and reports hotReload & restartRequired metadata", () => {
    const path = tempConfigPath();
    const env: Record<string, string> = {
      PROWLARR_URL: "http://old-prowlarr:9696",
      PROWLARR_API_KEY: "env-secret-should-not-migrate",
    };

    for (const id of INTEGRATION_SERVICE_IDS) {
      expect(INTEGRATION_SERVICE_DESCRIPTORS[id]).toBeDefined();
      expect(Array.isArray(INTEGRATION_SERVICE_DESCRIPTORS[id].envKeys)).toBe(
        true
      );
      expect(typeof INTEGRATION_SERVICE_DESCRIPTORS[id].hotReload).toBe(
        "boolean"
      );
    }

    const initial = integrationsConfigView({ path, env });
    expect(initial.hotReload.proxmox).toBe(true);
    expect(initial.hotReload.radarr).toBe(true);
    expect(initial.hotReload.qbittorrent).toBe(false);
    expect(initial.hotReload.prowlarr).toBe(false);
    expect(initial.restartRequired).toBe(false);
    expect(initial.restartRequiredServices).toEqual([]);

    // Changing only hot-reloadable services -> restartRequired stays false.
    const hotSave = saveIntegrationsConfig(
      {
        services: {
          proxmox: {
            baseUrl: "https://pve.local:8006",
            tokenId: "root@pam!bot",
            apiKey: "pve-key",
          },
          radarr: {
            baseUrl: "http://radarr.local:7878",
            apiKey: "radarr-key",
          },
          cloudsaver: {
            baseUrl: "http://cs.local:8008",
            username: "cs-admin",
            password: "cs-password",
          },
        },
      },
      { path, env, revision: initial.revision }
    );
    expect(hotSave.restartRequired).toBe(false);
    expect(hotSave.restartRequiredServices).toEqual([]);

    const effectiveHot = buildEffectiveIntegrationsEnv(env, { path });
    expect(effectiveHot.THEBE_RADARR_URL).toBe("http://radarr.local:7878");
    expect(effectiveHot.THEBE_RADARR_API_KEY).toBe("radarr-key");
    expect(effectiveHot.THEBE_CLOUDSAVER_USERNAME).toBe("cs-admin");
    expect(effectiveHot.THEBE_CLOUDSAVER_PASSWORD).toBe("cs-password");

    // Switching an env-seeded service to a different baseUrl must NOT inherit env secrets,
    // and changing prowlarr must mark restartRequired: true.
    const prowlarrSave = saveIntegrationsConfig(
      {
        services: {
          prowlarr: { baseUrl: "http://new-prowlarr:9696" },
        },
      },
      { path, env, revision: hotSave.revision }
    );
    expect(prowlarrSave.services.prowlarr).toEqual({
      baseUrl: "http://new-prowlarr:9696",
      hasApiKey: false,
    });
    expect(prowlarrSave.restartRequired).toBe(true);
    expect(prowlarrSave.restartRequiredServices).toEqual(["prowlarr"]);

    const loaded = loadIntegrationsConfig({ path, env });
    expect(loaded.services.prowlarr?.apiKey).toBeUndefined();
    const effectiveAfter = buildEffectiveIntegrationsEnv(env, { path });
    expect(effectiveAfter.PROWLARR_API_KEY).toBeUndefined();
    expect(effectiveAfter.THEBE_PROWLARR_API_KEY).toBeUndefined();
  });
});

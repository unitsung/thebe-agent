import { join } from "node:path";
import { createMusicSourcesFromEnv } from "../../plugins/media/music-sources/index.ts";
import { CloudSaverAdapter } from "../../plugins/integrations/personal/cloudsaver.ts";
import { createAria2DownloadProviderFromEnv } from "../../plugins/storage/pipeline/aria2-downloads.ts";
import {
  createDownloadHub,
  type DownloadHubOptions,
} from "../../plugins/storage/pipeline/download-hub.ts";
import { createProwlarrSearchProviderFromEnv } from "../../plugins/storage/pipeline/prowlarr-search.ts";
import { createQBittorrentDownloadProviderFromEnv } from "../../plugins/storage/qbittorrent/downloads.ts";
import type { SqMusicProvider } from "../../agent/capabilities/music-sources.ts";
import type {
  DownloadProvider,
  DownloadEngine,
  ReleaseSearchProvider,
} from "../../agent/capabilities/pipeline/interface.ts";
import {
  buildEffectiveIntegrationsEnv,
  loadIntegrationsConfig,
  type LoadedIntegrationsConfig,
} from "../config/integrations-config.ts";
import { createInstanceIdentity } from "../instances/instance-identity.ts";
import { availablePipelineTools } from "../../agent/tools/pipeline-tools.ts";
import { loadStorageConfig } from "../config/storage-config.ts";

export type ProwlarrSearchHandle = ReleaseSearchProvider & {
  ownsAddress?: (url: string) => boolean;
};

export type CloudSaverSearchHandle = Pick<CloudSaverAdapter, "search">;

export function downloadTarget(
  config: LoadedIntegrationsConfig,
  engine: DownloadEngine
) {
  const source = config.serviceSources[engine];
  const settings = config.services[engine];
  if (!settings || source === "none") return undefined;
  return {
    id: `download:${engine}`,
    serviceType: engine,
    displayName: engine === "qbittorrent" ? "qBittorrent" : "aria2",
    source,
    connection: [settings, config.downloadGenerations[engine]],
  };
}

/** Agent tools use a startup snapshot while the HTTP settings and downloads routes are live. */
export function createAgentDownloadHub(
  engines: DownloadProvider[],
  options: DownloadHubOptions & {
    configDir: string;
    env?: NodeJS.ProcessEnv;
    loaded?: LoadedIntegrationsConfig;
  }
): DownloadProvider | undefined {
  const hub = createDownloadHub(engines, options);
  if (!hub) return undefined;
  const read = () =>
    loadIntegrationsConfig({
      path: join(options.configDir, "config.json"),
      env: options.env,
    });
  const snapshot = options.loaded ?? read();
  const identity = createInstanceIdentity(options.configDir);
  hub.connection = (engine) => {
    const provider = engines.find((candidate) => candidate.service === engine);
    const original = downloadTarget(snapshot, engine);
    if (!provider || !original) return undefined;
    const live = downloadTarget(read(), engine);
    if (JSON.stringify(original) !== JSON.stringify(live)) return undefined;
    return {
      ...identity(original),
      capabilities: availablePipelineTools({ downloads: provider }),
    };
  };
  return hub;
}

export type ResolveDownloadServicesOptions = {
  configPath?: string;
  storageConfigPath?: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  downloadProvider?: DownloadProvider;
  prowlarrProvider?: ProwlarrSearchHandle;
  sqmusicProvider?: SqMusicProvider;
  cloudsaverAdapter?: CloudSaverSearchHandle;
};

export type ResolvedDownloadServices = {
  engines: string[];
  hub?: DownloadProvider;
  openList?: { baseUrl: string; token: string };
  prowlarr?: ProwlarrSearchHandle;
  sqmusic?: SqMusicProvider;
  cloudsaver?: CloudSaverSearchHandle;
};

export function resolveDownloadServices(
  options: ResolveDownloadServicesOptions = {}
): ResolvedDownloadServices {
  const baseEnv = options.env ?? process.env;
  const effectiveEnv = buildEffectiveIntegrationsEnv(
    baseEnv,
    options.configPath ? { path: options.configPath } : {}
  );
  const loadedIntegrations = loadIntegrationsConfig({
    ...(options.configPath ? { path: options.configPath } : {}),
    env: baseEnv,
  });

  const prowlarr =
    options.prowlarrProvider ??
    createProwlarrSearchProviderFromEnv(effectiveEnv);
  const qbt = createQBittorrentDownloadProviderFromEnv(effectiveEnv);
  const aria2 = createAria2DownloadProviderFromEnv(effectiveEnv);
  const engines = [
    ...(qbt ? ["qbittorrent"] : []),
    ...(aria2 ? ["aria2"] : []),
  ];

  const loadedStorage = loadStorageConfig({
    ...(options.storageConfigPath ? { path: options.storageConfigPath } : {}),
    env: effectiveEnv,
  });
  const chosenOpenList =
    loadedStorage.backends.find(
      (b) => b.type === "openlist" && b.id === loadedStorage.defaultId
    ) ?? loadedStorage.backends.find((b) => b.type === "openlist");
  const openList =
    chosenOpenList?.type === "openlist"
      ? { baseUrl: chosenOpenList.baseUrl, token: chosenOpenList.token }
      : undefined;
  if (openList) engines.push("openlist");

  const enginesList: DownloadProvider[] = [
    ...(qbt ? [qbt] : []),
    ...(aria2 ? [aria2] : []),
  ];
  const hub =
    options.downloadProvider ??
    createDownloadHub(enginesList, {
      isIndexerAddress: (url) => prowlarr?.ownsAddress?.(url) === true,
    });

  const sqmusic =
    options.sqmusicProvider ?? createMusicSourcesFromEnv(effectiveEnv)?.sqmusic;

  const cloudsaver =
    options.cloudsaverAdapter ??
    (loadedIntegrations.services.cloudsaver
      ? new CloudSaverAdapter({
          ...loadedIntegrations.services.cloudsaver,
          fetch: options.fetchImpl,
        })
      : undefined);

  return {
    engines,
    hub,
    openList,
    prowlarr,
    sqmusic,
    cloudsaver,
  };
}

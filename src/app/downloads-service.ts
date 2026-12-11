import { createMusicSourcesFromEnv } from "../adapters/music-sources/index.ts";
import { CloudSaverAdapter } from "../adapters/personal/cloudsaver.ts";
import { createAria2DownloadProviderFromEnv } from "../adapters/pipeline/aria2-downloads.ts";
import { createDownloadHub } from "../adapters/pipeline/download-hub.ts";
import { createProwlarrSearchProviderFromEnv } from "../adapters/pipeline/prowlarr-search.ts";
import { createQBittorrentDownloadProviderFromEnv } from "../adapters/pipeline/qbittorrent-downloads.ts";
import type { SqMusicProvider } from "../agent/capabilities/music-sources.ts";
import type {
  DownloadProvider,
  ReleaseSearchProvider,
} from "../agent/capabilities/pipeline.ts";
import {
  buildEffectiveIntegrationsEnv,
  loadIntegrationsConfig,
} from "./integrations-config.ts";
import { loadStorageConfig } from "./storage-config.ts";

export type ProwlarrSearchHandle = ReleaseSearchProvider & {
  ownsAddress?: (url: string) => boolean;
};

export type CloudSaverSearchHandle = Pick<CloudSaverAdapter, "search">;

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

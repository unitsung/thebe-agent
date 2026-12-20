import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { thebeUserConfigPath } from "../../agent/settings/user-config.ts";
import { writeFileAtomicSync } from "../../atomic-write.ts";
import {
  DOWNLOAD_ENGINES,
  type DownloadEngine,
} from "../../agent/capabilities/pipeline.ts";

const integrationsRevisionKey = randomBytes(32);

export const INTEGRATION_SERVICE_IDS = [
  "qbittorrent",
  "aria2",
  "prowlarr",
  "cloudsaver",
  "webSearch",
  "sqmusic",
  "netease",
  "autobangumi",
  "qmediasync",
  "quarkAutoSave",
  "radarr",
  "sonarr",
  "seerr",
  "proxmox",
  "portainer",
  "beszel",
  "unifi",
  "pihole",
  "adguard",
  "serviceApis",
] as const;

export type IntegrationServiceId = (typeof INTEGRATION_SERVICE_IDS)[number];
export type IntegrationConfigSource = "config" | "env" | "none";

export type IntegrationFieldDescriptor = {
  prop: string;
  envKeys: readonly string[];
  viewMask?: "hasPassword" | "hasSecret" | "hasApiKey" | "hasToken";
};

export type IntegrationServiceDescriptor = {
  id: IntegrationServiceId;
  kind: "object" | "serviceApis";
  urlProp: "baseUrl" | "endpoint";
  urlAliases?: readonly string[];
  urlEnvKeys: readonly string[];
  fields: readonly IntegrationFieldDescriptor[];
  envKeys: readonly string[];
  hotReload: boolean;
};

type ObjectServiceId = Exclude<IntegrationServiceId, "serviceApis">;

type SingleServiceSpec = Omit<
  IntegrationServiceDescriptor,
  "id" | "kind" | "envKeys"
>;

const SINGLE_SERVICE_SPECS: Record<ObjectServiceId, SingleServiceSpec> = {
  qbittorrent: {
    urlProp: "baseUrl",
    urlEnvKeys: ["THEBE_QBITTORRENT_URL"],
    fields: [
      { prop: "username", envKeys: ["THEBE_QBITTORRENT_USERNAME"] },
      {
        prop: "password",
        envKeys: ["THEBE_QBITTORRENT_PASSWORD"],
        viewMask: "hasPassword",
      },
    ],
    hotReload: false,
  },
  aria2: {
    urlProp: "baseUrl",
    urlEnvKeys: ["THEBE_ARIA2_URL"],
    fields: [
      {
        prop: "secret",
        envKeys: ["THEBE_ARIA2_SECRET"],
        viewMask: "hasSecret",
      },
    ],
    hotReload: false,
  },
  prowlarr: {
    urlProp: "baseUrl",
    urlEnvKeys: ["THEBE_PROWLARR_URL", "PROWLARR_URL"],
    fields: [
      {
        prop: "apiKey",
        envKeys: ["THEBE_PROWLARR_API_KEY", "PROWLARR_API_KEY"],
        viewMask: "hasApiKey",
      },
    ],
    hotReload: false,
  },
  cloudsaver: {
    urlProp: "baseUrl",
    urlEnvKeys: ["THEBE_CLOUDSAVER_BASE_URL"],
    fields: [
      { prop: "username", envKeys: ["THEBE_CLOUDSAVER_USERNAME"] },
      {
        prop: "password",
        envKeys: ["THEBE_CLOUDSAVER_PASSWORD"],
        viewMask: "hasPassword",
      },
      {
        prop: "token",
        envKeys: ["THEBE_CLOUDSAVER_TOKEN"],
        viewMask: "hasToken",
      },
    ],
    hotReload: true,
  },
  webSearch: {
    urlProp: "endpoint",
    urlAliases: ["baseUrl"],
    urlEnvKeys: ["THEBE_WEB_SEARCH_URL"],
    fields: [],
    hotReload: false,
  },
  sqmusic: {
    urlProp: "baseUrl",
    urlEnvKeys: ["THEBE_SQMUSIC_URL"],
    fields: [
      { prop: "username", envKeys: ["THEBE_SQMUSIC_USERNAME"] },
      {
        prop: "password",
        envKeys: ["THEBE_SQMUSIC_PASSWORD"],
        viewMask: "hasPassword",
      },
    ],
    hotReload: false,
  },
  netease: {
    urlProp: "baseUrl",
    urlEnvKeys: ["THEBE_NETEASE_API_URL"],
    fields: [],
    hotReload: false,
  },
  autobangumi: {
    urlProp: "baseUrl",
    urlEnvKeys: ["THEBE_AUTOBANGUMI_URL"],
    fields: [
      { prop: "username", envKeys: ["THEBE_AUTOBANGUMI_USERNAME"] },
      {
        prop: "password",
        envKeys: ["THEBE_AUTOBANGUMI_PASSWORD"],
        viewMask: "hasPassword",
      },
      {
        prop: "token",
        envKeys: ["THEBE_AUTOBANGUMI_TOKEN"],
        viewMask: "hasToken",
      },
    ],
    hotReload: true,
  },
  qmediasync: {
    urlProp: "baseUrl",
    urlEnvKeys: ["THEBE_QMEDIASYNC_URL"],
    fields: [
      { prop: "username", envKeys: ["THEBE_QMEDIASYNC_USERNAME"] },
      {
        prop: "password",
        envKeys: ["THEBE_QMEDIASYNC_PASSWORD"],
        viewMask: "hasPassword",
      },
      {
        prop: "token",
        envKeys: ["THEBE_QMEDIASYNC_TOKEN"],
        viewMask: "hasToken",
      },
    ],
    hotReload: true,
  },
  quarkAutoSave: {
    urlProp: "baseUrl",
    urlEnvKeys: ["THEBE_QUARK_AUTOSAVE_URL"],
    fields: [
      {
        prop: "token",
        envKeys: ["THEBE_QUARK_AUTOSAVE_TOKEN"],
        viewMask: "hasToken",
      },
    ],
    hotReload: true,
  },
  radarr: {
    urlProp: "baseUrl",
    urlEnvKeys: ["THEBE_RADARR_URL"],
    fields: [
      {
        prop: "apiKey",
        envKeys: ["THEBE_RADARR_API_KEY"],
        viewMask: "hasApiKey",
      },
    ],
    hotReload: true,
  },
  sonarr: {
    urlProp: "baseUrl",
    urlEnvKeys: ["THEBE_SONARR_URL"],
    fields: [
      {
        prop: "apiKey",
        envKeys: ["THEBE_SONARR_API_KEY"],
        viewMask: "hasApiKey",
      },
    ],
    hotReload: true,
  },
  seerr: {
    urlProp: "baseUrl",
    urlEnvKeys: ["THEBE_SEERR_URL"],
    fields: [
      {
        prop: "apiKey",
        envKeys: ["THEBE_SEERR_API_KEY"],
        viewMask: "hasApiKey",
      },
    ],
    hotReload: true,
  },
  proxmox: {
    urlProp: "baseUrl",
    urlEnvKeys: ["PROXMOX_BASE_URL"],
    fields: [
      { prop: "tokenId", envKeys: ["PROXMOX_TOKEN_ID"] },
      { prop: "apiKey", envKeys: ["PROXMOX_API_KEY"], viewMask: "hasApiKey" },
    ],
    hotReload: true,
  },
  portainer: {
    urlProp: "baseUrl",
    urlEnvKeys: ["PORTAINER_BASE_URL"],
    fields: [
      {
        prop: "apiKey",
        envKeys: ["PORTAINER_API_KEY"],
        viewMask: "hasApiKey",
      },
    ],
    hotReload: true,
  },
  beszel: {
    urlProp: "baseUrl",
    urlEnvKeys: ["BESZEL_BASE_URL"],
    fields: [
      { prop: "apiKey", envKeys: ["BESZEL_API_KEY"], viewMask: "hasApiKey" },
    ],
    hotReload: true,
  },
  unifi: {
    urlProp: "baseUrl",
    urlEnvKeys: ["UNIFI_BASE_URL"],
    fields: [
      { prop: "apiKey", envKeys: ["UNIFI_API_KEY"], viewMask: "hasApiKey" },
    ],
    hotReload: true,
  },
  pihole: {
    urlProp: "baseUrl",
    urlEnvKeys: ["PIHOLE_BASE_URL"],
    fields: [
      { prop: "apiKey", envKeys: ["PIHOLE_API_KEY"], viewMask: "hasApiKey" },
    ],
    hotReload: true,
  },
  adguard: {
    urlProp: "baseUrl",
    urlEnvKeys: ["ADGUARD_BASE_URL"],
    fields: [
      { prop: "username", envKeys: ["ADGUARD_USERNAME"] },
      {
        prop: "password",
        envKeys: ["ADGUARD_PASSWORD"],
        viewMask: "hasPassword",
      },
    ],
    hotReload: true,
  },
};

export const INTEGRATION_SERVICE_DESCRIPTORS = buildDescriptors();

function buildDescriptors(): Record<
  IntegrationServiceId,
  IntegrationServiceDescriptor
> {
  const entries = {} as Record<
    IntegrationServiceId,
    IntegrationServiceDescriptor
  >;
  for (const id of INTEGRATION_SERVICE_IDS) {
    if (id === "serviceApis") {
      entries.serviceApis = {
        id: "serviceApis",
        kind: "serviceApis",
        urlProp: "baseUrl",
        urlEnvKeys: [],
        fields: [],
        envKeys: ["THEBE_SERVICE_APIS"],
        hotReload: false,
      };
      continue;
    }
    const spec = SINGLE_SERVICE_SPECS[id];
    entries[id] = {
      id,
      kind: "object",
      ...spec,
      envKeys: [
        ...spec.urlEnvKeys,
        ...spec.fields.flatMap((field) => field.envKeys),
      ],
    };
  }
  return entries;
}

function hotReloadMap(): Record<IntegrationServiceId, boolean> {
  const map = {} as Record<IntegrationServiceId, boolean>;
  for (const id of INTEGRATION_SERVICE_IDS) {
    map[id] = INTEGRATION_SERVICE_DESCRIPTORS[id].hotReload;
  }
  return map;
}

export type QBittorrentIntegration = {
  baseUrl: string;
  username?: string;
  password?: string;
};

export type Aria2Integration = {
  baseUrl: string;
  secret?: string;
};

export type ApiKeyServiceIntegration = {
  baseUrl: string;
  apiKey?: string;
};

export type TokenAuthServiceIntegration = {
  baseUrl: string;
  token?: string;
  username?: string;
  password?: string;
};

export type WebSearchIntegration = {
  endpoint: string;
};

export type SqMusicIntegration = {
  baseUrl: string;
  username?: string;
  password?: string;
};

export type NeteaseIntegration = {
  baseUrl: string;
};

export type QuarkAutoSaveIntegration = {
  baseUrl: string;
  token?: string;
};

export type ServiceApiIntegration = {
  id: string;
  baseURL: string;
  openapiPath?: string;
  openapiURL?: string;
  headers?: Record<string, string>;
  headersEnv?: Record<string, string>;
  resourceKinds?: string[];
  readOperations?: string[];
  readMethods?: string[];
};

export type IntegrationsConfigData = {
  qbittorrent?: QBittorrentIntegration;
  aria2?: Aria2Integration;
  prowlarr?: ApiKeyServiceIntegration;
  cloudsaver?: TokenAuthServiceIntegration;
  webSearch?: WebSearchIntegration;
  sqmusic?: SqMusicIntegration;
  netease?: NeteaseIntegration;
  autobangumi?: TokenAuthServiceIntegration;
  qmediasync?: TokenAuthServiceIntegration;
  quarkAutoSave?: QuarkAutoSaveIntegration;
  radarr?: ApiKeyServiceIntegration;
  sonarr?: ApiKeyServiceIntegration;
  seerr?: ApiKeyServiceIntegration;
  proxmox?: ApiKeyServiceIntegration & { tokenId?: string };
  portainer?: ApiKeyServiceIntegration;
  beszel?: ApiKeyServiceIntegration;
  unifi?: ApiKeyServiceIntegration;
  pihole?: ApiKeyServiceIntegration;
  adguard?: QBittorrentIntegration;
  serviceApis?: ServiceApiIntegration[];
};

export type LoadedIntegrationsConfig = {
  downloadGenerations: Partial<Record<DownloadEngine, string>>;
  configured: boolean;
  source: IntegrationConfigSource;
  services: IntegrationsConfigData;
  serviceSources: Record<IntegrationServiceId, IntegrationConfigSource>;
  issues: string[];
};

export type ServiceApiView = {
  id: string;
  baseURL: string;
  openapiPath?: string;
  openapiURL?: string;
  headerNames: string[];
  headersEnv?: Record<string, string>;
  resourceKinds?: string[];
  readOperations?: string[];
  readMethods?: string[];
};

export type IntegrationsConfigView = {
  path: string;
  source: IntegrationConfigSource;
  revision: string;
  issues: string[];
  serviceSources: Record<IntegrationServiceId, IntegrationConfigSource>;
  hotReload: Record<IntegrationServiceId, boolean>;
  restartRequired: boolean;
  restartRequiredServices: IntegrationServiceId[];
  services: {
    qbittorrent?: {
      baseUrl: string;
      username?: string;
      hasPassword: boolean;
    };
    aria2?: {
      baseUrl: string;
      hasSecret: boolean;
    };
    prowlarr?: {
      baseUrl: string;
      hasApiKey: boolean;
    };
    cloudsaver?: {
      baseUrl: string;
      username?: string;
      hasPassword: boolean;
      hasToken: boolean;
    };
    webSearch?: {
      endpoint: string;
    };
    sqmusic?: {
      baseUrl: string;
      username?: string;
      hasPassword: boolean;
    };
    netease?: {
      baseUrl: string;
    };
    autobangumi?: {
      baseUrl: string;
      username?: string;
      hasPassword: boolean;
      hasToken: boolean;
    };
    qmediasync?: {
      baseUrl: string;
      username?: string;
      hasPassword: boolean;
      hasToken: boolean;
    };
    quarkAutoSave?: {
      baseUrl: string;
      hasToken: boolean;
    };
    radarr?: {
      baseUrl: string;
      hasApiKey: boolean;
    };
    sonarr?: {
      baseUrl: string;
      hasApiKey: boolean;
    };
    seerr?: {
      baseUrl: string;
      hasApiKey: boolean;
    };
    proxmox?: {
      baseUrl: string;
      tokenId?: string;
      hasApiKey: boolean;
    };
    portainer?: {
      baseUrl: string;
      hasApiKey: boolean;
    };
    beszel?: {
      baseUrl: string;
      hasApiKey: boolean;
    };
    unifi?: {
      baseUrl: string;
      hasApiKey: boolean;
    };
    pihole?: {
      baseUrl: string;
      hasApiKey: boolean;
    };
    adguard?: {
      baseUrl: string;
      username?: string;
      hasPassword: boolean;
    };
    serviceApis: ServiceApiView[];
  };
};

export class IntegrationsRevisionError extends Error {
  readonly code = "revision_conflict";
  constructor(
    message = "Integrations config changed since it was loaded; reload and try again."
  ) {
    super(message);
    this.name = "IntegrationsRevisionError";
  }
}

export class IntegrationsValidationError extends Error {
  readonly code = "invalid_body";
  constructor(message: string) {
    super(message);
    this.name = "IntegrationsValidationError";
  }
}

export function thebeIntegrationsConfigPath(): string {
  return thebeUserConfigPath();
}

export function loadIntegrationsConfig(
  options: {
    path?: string;
    env?: Record<string, string | undefined>;
  } = {}
): LoadedIntegrationsConfig {
  const path = options.path ?? thebeIntegrationsConfigPath();
  const env = options.env ?? process.env;
  const issues: string[] = [];
  let document: Record<string, unknown> = {};
  try {
    document = readConfigDocument(path);
  } catch (error) {
    issues.push(messageOf(error));
  }

  const rawSection =
    Object.hasOwn(document, "integrations") &&
    document.integrations &&
    typeof document.integrations === "object" &&
    !Array.isArray(document.integrations)
      ? (document.integrations as Record<string, unknown>)
      : undefined;

  if (Object.hasOwn(document, "integrations") && !rawSection) {
    issues.push("integrations in config.json must be an object");
  }

  const envServices = envIntegrations(env, issues);
  const configServices = rawSection
    ? parseIntegrationsObject(rawSection, { issues, label: "integrations" })
    : {};

  const services: IntegrationsConfigData = {};
  const serviceSources = {} as Record<
    IntegrationServiceId,
    IntegrationConfigSource
  >;

  for (const id of INTEGRATION_SERVICE_IDS) {
    if (id === "serviceApis") {
      const hasConfigList =
        rawSection !== undefined && Object.hasOwn(rawSection, "serviceApis");
      const fromConfig = configServices.serviceApis;
      const fromEnv = envServices.serviceApis;
      if (hasConfigList) {
        services.serviceApis = fromConfig ?? [];
        serviceSources.serviceApis = "config";
      } else if (fromEnv && fromEnv.length > 0) {
        services.serviceApis = fromEnv;
        serviceSources.serviceApis = "env";
      } else {
        serviceSources.serviceApis = "none";
      }
      continue;
    }

    const fromConfig = configServices[id];
    const fromEnv = envServices[id];
    if (fromConfig !== undefined) {
      (services as Record<string, unknown>)[id] = fromConfig;
      serviceSources[id] = "config";
    } else if (fromEnv !== undefined) {
      (services as Record<string, unknown>)[id] = fromEnv;
      serviceSources[id] = "env";
    } else {
      serviceSources[id] = "none";
    }
  }

  const anyConfig = Object.values(serviceSources).some((s) => s === "config");
  const anyEnv = Object.values(serviceSources).some((s) => s === "env");
  const source: IntegrationConfigSource = anyConfig
    ? "config"
    : anyEnv
      ? "env"
      : "none";

  const generations = document.downloadGenerations;
  const downloadGenerations: LoadedIntegrationsConfig["downloadGenerations"] =
    {};
  if (generations && typeof generations === "object") {
    for (const engine of DOWNLOAD_ENGINES) {
      const value = (generations as Record<string, unknown>)[engine];
      if (typeof value === "string") downloadGenerations[engine] = value;
    }
  }
  return {
    configured: Boolean(rawSection),
    downloadGenerations,
    source,
    services,
    serviceSources,
    issues,
  };
}

export function integrationsConfigRevision(
  config: LoadedIntegrationsConfig
): string {
  return createHmac("sha256", integrationsRevisionKey)
    .update(
      JSON.stringify({
        services: config.services,
        serviceSources: config.serviceSources,
      })
    )
    .digest("base64url");
}

function buildServiceViewEntry(
  desc: IntegrationServiceDescriptor,
  entry: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    [desc.urlProp]: entry[desc.urlProp],
  };
  for (const field of desc.fields) {
    const val = entry[field.prop];
    if (field.viewMask) {
      out[field.viewMask] = Boolean(val);
    } else if (typeof val === "string" && val) {
      out[field.prop] = val;
    }
  }
  return out;
}

export function integrationsConfigView(
  options: {
    path?: string;
    env?: Record<string, string | undefined>;
  } = {}
): IntegrationsConfigView {
  const path = options.path ?? thebeIntegrationsConfigPath();
  const loaded = loadIntegrationsConfig({ ...options, path });
  return viewFromLoaded(path, loaded, []);
}

function viewFromLoaded(
  path: string,
  loaded: LoadedIntegrationsConfig,
  restartRequiredServices: IntegrationServiceId[]
): IntegrationsConfigView {
  const { services } = loaded;
  const maskedServices: Record<string, unknown> = {};
  for (const id of INTEGRATION_SERVICE_IDS) {
    if (id === "serviceApis") continue;
    const entry = services[id] as Record<string, unknown> | undefined;
    if (entry) {
      maskedServices[id] = buildServiceViewEntry(
        INTEGRATION_SERVICE_DESCRIPTORS[id],
        entry
      );
    }
  }
  maskedServices.serviceApis = (services.serviceApis ?? []).map((entry) => ({
    id: entry.id,
    baseURL: entry.baseURL,
    ...(entry.openapiPath ? { openapiPath: entry.openapiPath } : {}),
    ...(entry.openapiURL ? { openapiURL: entry.openapiURL } : {}),
    headerNames: Object.keys(entry.headers ?? {}),
    ...(entry.headersEnv ? { headersEnv: entry.headersEnv } : {}),
    ...(entry.resourceKinds ? { resourceKinds: entry.resourceKinds } : {}),
    ...(entry.readOperations ? { readOperations: entry.readOperations } : {}),
    ...(entry.readMethods ? { readMethods: entry.readMethods } : {}),
  }));

  return {
    path,
    source: loaded.source,
    revision: integrationsConfigRevision(loaded),
    issues: loaded.issues,
    serviceSources: loaded.serviceSources,
    hotReload: hotReloadMap(),
    restartRequired: restartRequiredServices.length > 0,
    restartRequiredServices,
    services: maskedServices as IntegrationsConfigView["services"],
  };
}

function inputUrlForObject(
  desc: IntegrationServiceDescriptor,
  raw: unknown
): string | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  let candidate = rec[desc.urlProp];
  if (candidate === undefined && desc.urlAliases) {
    for (const alias of desc.urlAliases) {
      if (rec[alias] !== undefined) {
        candidate = rec[alias];
        break;
      }
    }
  }
  return httpUrl(candidate);
}

/**
 * Save integrations patch into config.json.
 * - Omitted service keys stay untouched in config.json.
 * - `null` removes that service from config.json (reverting to env fallback if any).
 * - Empty or omitted secret fields preserve existing config-stored secrets (and env secrets
 *   only when keeping the same URL; changing URL away from an env-seeded entry never copies
 *   the old env credentials onto the new host).
 * - Passing `null` for an individual optional/secret field clears it explicitly.
 */
export function saveIntegrationsConfig(
  patch: Record<string, unknown>,
  options: {
    revision?: string;
    path?: string;
    env?: Record<string, string | undefined>;
  } = {}
): IntegrationsConfigView {
  const path = options.path ?? thebeIntegrationsConfigPath();
  const env = options.env ?? process.env;
  const currentLoaded = loadIntegrationsConfig({ path, env });

  if (options.revision !== undefined) {
    const expected = integrationsConfigRevision(currentLoaded);
    if (options.revision !== expected) {
      throw new IntegrationsRevisionError();
    }
  }

  const document = readConfigDocument(path);
  const existingRaw =
    document.integrations &&
    typeof document.integrations === "object" &&
    !Array.isArray(document.integrations)
      ? (document.integrations as Record<string, unknown>)
      : {};
  const existingIssues: string[] = [];
  const existingParsed = parseIntegrationsObject(existingRaw, {
    issues: existingIssues,
    label: "integrations",
  });

  const nextSection: Record<string, unknown> = { ...existingRaw };
  const inputServices =
    patch.services &&
    typeof patch.services === "object" &&
    !Array.isArray(patch.services)
      ? (patch.services as Record<string, unknown>)
      : patch;

  const issues: string[] = [];
  for (const key of Object.keys(inputServices)) {
    if (key === "revision") continue;
    if (!(INTEGRATION_SERVICE_IDS as readonly string[]).includes(key)) {
      throw new IntegrationsValidationError(
        `Unknown integration service: ${key}`
      );
    }
    const id = key as IntegrationServiceId;
    const rawValue = inputServices[id];
    if (rawValue === null) {
      delete nextSection[id];
      continue;
    }
    if (rawValue === undefined) {
      continue;
    }

    const previousForMerge: IntegrationsConfigData = {};
    if (existingParsed[id] !== undefined) {
      (previousForMerge as Record<string, unknown>)[id] = existingParsed[id];
    } else if (currentLoaded.serviceSources[id] === "env") {
      if (id === "serviceApis") {
        // Carry prior env headers only for entries keeping the same baseURL (handled below too).
        previousForMerge.serviceApis = currentLoaded.services.serviceApis;
      } else {
        const desc = INTEGRATION_SERVICE_DESCRIPTORS[id];
        const envEntry = currentLoaded.services[id] as
          | Record<string, unknown>
          | undefined;
        const incomingUrl = inputUrlForObject(desc, rawValue);
        if (envEntry && incomingUrl && envEntry[desc.urlProp] === incomingUrl) {
          (previousForMerge as Record<string, unknown>)[id] = envEntry;
        }
      }
    }

    const parsedSingle = parseIntegrationsObject(
      { [id]: rawValue },
      {
        issues,
        previous: previousForMerge,
        preserveServiceApiHeadersAcrossUrlChange:
          existingParsed.serviceApis !== undefined,
        label: "integrations",
      }
    );
    if (issues.length > 0) {
      throw new IntegrationsValidationError(issues.join("; "));
    }
    if (id === "serviceApis") {
      nextSection.serviceApis = parsedSingle.serviceApis ?? [];
    } else if (parsedSingle[id] !== undefined) {
      nextSection[id] = parsedSingle[id];
    }
  }

  // Rotating and then restoring a credential must not resurrect an old download reference.
  for (const engine of DOWNLOAD_ENGINES) {
    if (!Object.hasOwn(inputServices, engine)) continue;
    if (
      JSON.stringify(existingParsed[engine]) !==
      JSON.stringify(nextSection[engine])
    ) {
      currentLoaded.downloadGenerations[engine] =
        randomBytes(16).toString("base64url");
      document.downloadGenerations = currentLoaded.downloadGenerations;
    }
  }
  if (Object.keys(nextSection).length === 0) {
    delete document.integrations;
  } else {
    document.integrations = nextSection;
  }

  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileAtomicSync(path, `${JSON.stringify(document, null, 2)}\n`, {
    mode: 0o600,
  });

  const nextLoaded = loadIntegrationsConfig({ path, env });
  const restartRequiredServices: IntegrationServiceId[] = [];
  for (const id of INTEGRATION_SERVICE_IDS) {
    if (INTEGRATION_SERVICE_DESCRIPTORS[id].hotReload) continue;
    const beforeSerialized = JSON.stringify(currentLoaded.services[id] ?? null);
    const afterSerialized = JSON.stringify(nextLoaded.services[id] ?? null);
    if (beforeSerialized !== afterSerialized) {
      restartRequiredServices.push(id);
    }
  }

  return viewFromLoaded(path, nextLoaded, restartRequiredServices);
}

/**
 * Produces an env-compatible map combining process.env with stored integrations
 * so existing adapters (`createQBittorrentDownloadProviderFromEnv`, etc.) can
 * read config-managed integrations without changing their constructors.
 * For every service sourced from `config.json`, ALL declared env fallback variables
 * are cleared first so stale `baseEnv` credentials can never leak to updated URLs.
 */
export function buildEffectiveIntegrationsEnv(
  baseEnv: Record<string, string | undefined> = process.env,
  options: { path?: string; loaded?: LoadedIntegrationsConfig } = {}
): Record<string, string | undefined> {
  const loaded =
    options.loaded ??
    loadIntegrationsConfig({
      path: options.path,
      env: baseEnv,
    });
  const merged: Record<string, string | undefined> = { ...baseEnv };
  const { services, serviceSources } = loaded;

  for (const id of INTEGRATION_SERVICE_IDS) {
    if (id === "serviceApis" || serviceSources[id] !== "config") continue;
    const desc = INTEGRATION_SERVICE_DESCRIPTORS[id];
    const entry = services[id] as Record<string, unknown> | undefined;
    for (const envKey of desc.envKeys) {
      delete merged[envKey];
    }
    if (!entry) continue;
    const urlValue = entry[desc.urlProp];
    if (typeof urlValue === "string" && desc.urlEnvKeys[0]) {
      merged[desc.urlEnvKeys[0]] = urlValue;
    }
    for (const field of desc.fields) {
      const val = entry[field.prop];
      if (typeof val === "string" && val && field.envKeys[0]) {
        merged[field.envKeys[0]] = val;
      }
    }
  }

  if (serviceSources.serviceApis === "config") {
    delete merged.THEBE_SERVICE_APIS;
    for (const key of Object.keys(merged)) {
      if (key.startsWith("THEBE_CFG_SVC_")) {
        delete merged[key];
      }
    }
    const apis = (services.serviceApis ?? []).map((entry) => {
      if (!entry.headers || Object.keys(entry.headers).length === 0) {
        return entry;
      }
      // Wire inline headers via synthetic env references so OpenAPIService keeps credentials out of schemas.
      const headersEnv: Record<string, string> = { ...entry.headersEnv };
      for (const [headerName, headerValue] of Object.entries(entry.headers)) {
        const envKey = `THEBE_CFG_SVC_${sanitizeEnvKey(entry.id)}_${sanitizeEnvKey(headerName)}`;
        merged[envKey] = headerValue;
        headersEnv[headerName] = envKey;
      }
      return {
        id: entry.id,
        baseURL: entry.baseURL,
        ...(entry.openapiPath ? { openapiPath: entry.openapiPath } : {}),
        ...(entry.openapiURL ? { openapiURL: entry.openapiURL } : {}),
        ...(entry.resourceKinds ? { resourceKinds: entry.resourceKinds } : {}),
        ...(entry.readOperations
          ? { readOperations: entry.readOperations }
          : {}),
        ...(entry.readMethods ? { readMethods: entry.readMethods } : {}),
        headersEnv,
      };
    });
    merged.THEBE_SERVICE_APIS = JSON.stringify(apis);
  }
  return merged;
}

function sanitizeEnvKey(raw: string): string {
  return raw.replace(/[^A-Za-z0-9]+/g, "_").toUpperCase();
}

function mergeOptionalField(
  incoming: unknown,
  previousValue: unknown
): string | undefined {
  if (incoming === null) return undefined;
  return (
    optionalString(incoming) ??
    (typeof previousValue === "string" && previousValue
      ? previousValue
      : undefined)
  );
}

function parseIntegrationsObject(
  raw: Record<string, unknown>,
  options: {
    issues: string[];
    previous?: IntegrationsConfigData;
    preserveServiceApiHeadersAcrossUrlChange?: boolean;
    label: string;
  }
): IntegrationsConfigData {
  const out: IntegrationsConfigData = {};
  const { issues, previous, label } = options;

  for (const id of INTEGRATION_SERVICE_IDS) {
    if (id === "serviceApis") continue;
    if (!Object.hasOwn(raw, id) || raw[id] === undefined) continue;
    const desc = INTEGRATION_SERVICE_DESCRIPTORS[id];
    const rec = asRecord(raw[id], `${label}.${id}`, issues);
    if (!rec) continue;

    let rawUrl = rec[desc.urlProp];
    if (rawUrl === undefined && desc.urlAliases) {
      for (const alias of desc.urlAliases) {
        if (rec[alias] !== undefined) {
          rawUrl = rec[alias];
          break;
        }
      }
    }
    const parsedUrl = httpUrl(rawUrl);
    if (!parsedUrl) {
      issues.push(`${label}.${id}.${desc.urlProp} must be an http(s) URL`);
      continue;
    }

    const prevEntry = previous?.[id] as Record<string, unknown> | undefined;
    const built: Record<string, string> = {
      [desc.urlProp]: parsedUrl,
    };
    for (const field of desc.fields) {
      const value = mergeOptionalField(
        rec[field.prop],
        prevEntry?.[field.prop]
      );
      if (value) {
        built[field.prop] = value;
      }
    }
    (out as Record<string, unknown>)[id] = built;
  }

  if (Object.hasOwn(raw, "serviceApis") && raw.serviceApis !== undefined) {
    if (!Array.isArray(raw.serviceApis)) {
      issues.push(`${label}.serviceApis must be an array`);
    } else {
      const list: ServiceApiIntegration[] = [];
      const seenIds = new Set<string>();
      raw.serviceApis.forEach((item, index) => {
        const entry = asRecord(item, `${label}.serviceApis[${index}]`, issues);
        if (!entry) return;
        const id = optionalString(entry.id);
        if (!id || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id)) {
          issues.push(`${label}.serviceApis[${index}].id is invalid`);
          return;
        }
        if (seenIds.has(id)) {
          issues.push(`${label}.serviceApis[${index}].id is duplicated: ${id}`);
          return;
        }
        seenIds.add(id);
        const baseURL = httpUrl(entry.baseURL ?? entry.baseUrl);
        if (!baseURL) {
          issues.push(
            `${label}.serviceApis[${index}].baseURL must be an http(s) URL`
          );
          return;
        }
        const prior = previous?.serviceApis?.find((p) => p.id === id);
        const canPreserveHeaders =
          prior &&
          (options.preserveServiceApiHeadersAcrossUrlChange === true ||
            prior.baseURL === baseURL);
        const headers =
          entry.headers === null
            ? undefined
            : (parseStringRecord(entry.headers) ??
              (canPreserveHeaders ? prior.headers : undefined));
        const headersEnv = parseStringRecord(entry.headersEnv);
        const resourceKinds = parseStringArray(entry.resourceKinds);
        const readOperations = parseStringArray(entry.readOperations);
        const readMethods = parseStringArray(entry.readMethods);
        list.push({
          id,
          baseURL,
          ...(optionalString(entry.openapiPath)
            ? { openapiPath: optionalString(entry.openapiPath) }
            : {}),
          ...(httpUrl(entry.openapiURL)
            ? { openapiURL: httpUrl(entry.openapiURL) }
            : {}),
          ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
          ...(headersEnv && Object.keys(headersEnv).length > 0
            ? { headersEnv }
            : {}),
          ...(resourceKinds && resourceKinds.length > 0
            ? { resourceKinds }
            : {}),
          ...(readOperations && readOperations.length > 0
            ? { readOperations }
            : {}),
          ...(readMethods && readMethods.length > 0 ? { readMethods } : {}),
        });
      });
      out.serviceApis = list;
    }
  }

  return out;
}

function firstOptionalString(
  env: Record<string, string | undefined>,
  keys: readonly string[]
): string | undefined {
  for (const key of keys) {
    const value = optionalString(env[key]);
    if (value) return value;
  }
  return undefined;
}

function firstHttpUrl(
  env: Record<string, string | undefined>,
  keys: readonly string[]
): string | undefined {
  for (const key of keys) {
    const value = httpUrl(env[key]);
    if (value) return value;
  }
  return undefined;
}

function envIntegrations(
  env: Record<string, string | undefined>,
  issues: string[]
): IntegrationsConfigData {
  const out: IntegrationsConfigData = {};
  for (const id of INTEGRATION_SERVICE_IDS) {
    if (id === "serviceApis") continue;
    const desc = INTEGRATION_SERVICE_DESCRIPTORS[id];
    const parsedUrl = firstHttpUrl(env, desc.urlEnvKeys);
    if (!parsedUrl) continue;
    const entry: Record<string, string> = {
      [desc.urlProp]: parsedUrl,
    };
    for (const field of desc.fields) {
      const value = firstOptionalString(env, field.envKeys);
      if (value) {
        entry[field.prop] = value;
      }
    }
    (out as Record<string, unknown>)[id] = entry;
  }

  const rawServiceApis = env.THEBE_SERVICE_APIS?.trim();
  if (rawServiceApis) {
    try {
      const parsed = JSON.parse(rawServiceApis) as unknown;
      const serviceIssues: string[] = [];
      const fromEnv = parseIntegrationsObject(
        { serviceApis: parsed },
        { issues: serviceIssues, label: "THEBE_SERVICE_APIS" }
      );
      issues.push(...serviceIssues);
      if (fromEnv.serviceApis) {
        out.serviceApis = fromEnv.serviceApis;
      }
    } catch {
      issues.push("THEBE_SERVICE_APIS is not valid JSON");
    }
  }
  return out;
}

function asRecord(
  value: unknown,
  label: string,
  issues: string[]
): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    issues.push(`${label} must be an object`);
    return undefined;
  }
  return value as Record<string, unknown>;
}

function parseStringRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string" && item.trim()) {
      out[key] = item.trim();
    }
  }
  return out;
}

function parseStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

function readConfigDocument(path: string): Record<string, unknown> {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      `${path} is not valid JSON; fix it before changing integrations configuration`
    );
  }
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : {};
}

function httpUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return undefined;
  }
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

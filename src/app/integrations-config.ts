import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { thebeUserConfigPath } from "../adapters/pi/config/provider-config.ts";
import { writeFileAtomicSync } from "../atomic-write.ts";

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

  return {
    configured: Boolean(rawSection),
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

export function integrationsConfigView(
  options: {
    path?: string;
    env?: Record<string, string | undefined>;
  } = {}
): IntegrationsConfigView {
  const path = options.path ?? thebeIntegrationsConfigPath();
  const loaded = loadIntegrationsConfig({ ...options, path });
  const { services } = loaded;
  return {
    path,
    source: loaded.source,
    revision: integrationsConfigRevision(loaded),
    issues: loaded.issues,
    serviceSources: loaded.serviceSources,
    services: {
      ...(services.qbittorrent
        ? {
            qbittorrent: {
              baseUrl: services.qbittorrent.baseUrl,
              ...(services.qbittorrent.username
                ? { username: services.qbittorrent.username }
                : {}),
              hasPassword: Boolean(services.qbittorrent.password),
            },
          }
        : {}),
      ...(services.aria2
        ? {
            aria2: {
              baseUrl: services.aria2.baseUrl,
              hasSecret: Boolean(services.aria2.secret),
            },
          }
        : {}),
      ...(services.prowlarr
        ? {
            prowlarr: {
              baseUrl: services.prowlarr.baseUrl,
              hasApiKey: Boolean(services.prowlarr.apiKey),
            },
          }
        : {}),
      ...(services.cloudsaver
        ? {
            cloudsaver: {
              baseUrl: services.cloudsaver.baseUrl,
              ...(services.cloudsaver.username
                ? { username: services.cloudsaver.username }
                : {}),
              hasPassword: Boolean(services.cloudsaver.password),
              hasToken: Boolean(services.cloudsaver.token),
            },
          }
        : {}),
      ...(services.webSearch
        ? {
            webSearch: {
              endpoint: services.webSearch.endpoint,
            },
          }
        : {}),
      ...(services.sqmusic
        ? {
            sqmusic: {
              baseUrl: services.sqmusic.baseUrl,
              ...(services.sqmusic.username
                ? { username: services.sqmusic.username }
                : {}),
              hasPassword: Boolean(services.sqmusic.password),
            },
          }
        : {}),
      ...(services.netease
        ? {
            netease: {
              baseUrl: services.netease.baseUrl,
            },
          }
        : {}),
      ...(services.autobangumi
        ? {
            autobangumi: {
              baseUrl: services.autobangumi.baseUrl,
              ...(services.autobangumi.username
                ? { username: services.autobangumi.username }
                : {}),
              hasPassword: Boolean(services.autobangumi.password),
              hasToken: Boolean(services.autobangumi.token),
            },
          }
        : {}),
      ...(services.qmediasync
        ? {
            qmediasync: {
              baseUrl: services.qmediasync.baseUrl,
              ...(services.qmediasync.username
                ? { username: services.qmediasync.username }
                : {}),
              hasPassword: Boolean(services.qmediasync.password),
              hasToken: Boolean(services.qmediasync.token),
            },
          }
        : {}),
      ...(services.quarkAutoSave
        ? {
            quarkAutoSave: {
              baseUrl: services.quarkAutoSave.baseUrl,
              hasToken: Boolean(services.quarkAutoSave.token),
            },
          }
        : {}),
      ...(services.radarr
        ? {
            radarr: {
              baseUrl: services.radarr.baseUrl,
              hasApiKey: Boolean(services.radarr.apiKey),
            },
          }
        : {}),
      ...(services.sonarr
        ? {
            sonarr: {
              baseUrl: services.sonarr.baseUrl,
              hasApiKey: Boolean(services.sonarr.apiKey),
            },
          }
        : {}),
      ...(services.seerr
        ? {
            seerr: {
              baseUrl: services.seerr.baseUrl,
              hasApiKey: Boolean(services.seerr.apiKey),
            },
          }
        : {}),
      ...(services.proxmox
        ? {
            proxmox: {
              baseUrl: services.proxmox.baseUrl,
              ...(services.proxmox.tokenId
                ? { tokenId: services.proxmox.tokenId }
                : {}),
              hasApiKey: Boolean(services.proxmox.apiKey),
            },
          }
        : {}),
      ...(services.portainer
        ? {
            portainer: {
              baseUrl: services.portainer.baseUrl,
              hasApiKey: Boolean(services.portainer.apiKey),
            },
          }
        : {}),
      ...(services.beszel
        ? {
            beszel: {
              baseUrl: services.beszel.baseUrl,
              hasApiKey: Boolean(services.beszel.apiKey),
            },
          }
        : {}),
      ...(services.unifi
        ? {
            unifi: {
              baseUrl: services.unifi.baseUrl,
              hasApiKey: Boolean(services.unifi.apiKey),
            },
          }
        : {}),
      ...(services.pihole
        ? {
            pihole: {
              baseUrl: services.pihole.baseUrl,
              hasApiKey: Boolean(services.pihole.apiKey),
            },
          }
        : {}),
      ...(services.adguard
        ? {
            adguard: {
              baseUrl: services.adguard.baseUrl,
              ...(services.adguard.username
                ? { username: services.adguard.username }
                : {}),
              hasPassword: Boolean(services.adguard.password),
            },
          }
        : {}),
      serviceApis: (services.serviceApis ?? []).map((entry) => ({
        id: entry.id,
        baseURL: entry.baseURL,
        ...(entry.openapiPath ? { openapiPath: entry.openapiPath } : {}),
        ...(entry.openapiURL ? { openapiURL: entry.openapiURL } : {}),
        headerNames: Object.keys(entry.headers ?? {}),
        ...(entry.headersEnv ? { headersEnv: entry.headersEnv } : {}),
        ...(entry.resourceKinds ? { resourceKinds: entry.resourceKinds } : {}),
        ...(entry.readOperations
          ? { readOperations: entry.readOperations }
          : {}),
        ...(entry.readMethods ? { readMethods: entry.readMethods } : {}),
      })),
    },
  };
}

/**
 * Save integrations patch into config.json.
 * - Omitted service keys stay untouched in config.json.
 * - `null` removes that service from config.json (reverting to env fallback if any).
 * - Empty or omitted secret fields preserve existing secrets on that service.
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

  // Merge existing config with fallback env secrets so editing an env-seeded entry preserves secrets.
  const previousForMerge: IntegrationsConfigData = {
    ...currentLoaded.services,
    ...existingParsed,
  };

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
    const parsedSingle = parseIntegrationsObject(
      { [id]: rawValue },
      { issues, previous: previousForMerge, label: "integrations" }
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

  if (Object.keys(nextSection).length === 0) {
    delete document.integrations;
  } else {
    document.integrations = nextSection;
  }

  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileAtomicSync(path, `${JSON.stringify(document, null, 2)}\n`, {
    mode: 0o600,
  });

  return integrationsConfigView({ path, env });
}

/**
 * Produces an env-compatible map combining process.env with stored integrations
 * so existing adapters (`createQBittorrentDownloadProviderFromEnv`, etc.) can
 * read config-managed integrations without changing their constructors.
 * Stored `config` integrations populate values when the config section sets them.
 */
export function buildEffectiveIntegrationsEnv(
  baseEnv: Record<string, string | undefined> = process.env,
  options: { path?: string } = {}
): Record<string, string | undefined> {
  const loaded = loadIntegrationsConfig({
    path: options.path,
    env: baseEnv,
  });
  const merged: Record<string, string | undefined> = { ...baseEnv };
  const { services, serviceSources } = loaded;

  if (serviceSources.qbittorrent === "config" && services.qbittorrent) {
    merged.THEBE_QBITTORRENT_URL = services.qbittorrent.baseUrl;
    if (services.qbittorrent.username) {
      merged.THEBE_QBITTORRENT_USERNAME = services.qbittorrent.username;
    }
    if (services.qbittorrent.password) {
      merged.THEBE_QBITTORRENT_PASSWORD = services.qbittorrent.password;
    }
  }
  if (serviceSources.aria2 === "config" && services.aria2) {
    merged.THEBE_ARIA2_URL = services.aria2.baseUrl;
    if (services.aria2.secret) {
      merged.THEBE_ARIA2_SECRET = services.aria2.secret;
    } else {
      delete merged.THEBE_ARIA2_SECRET;
    }
  }
  if (serviceSources.prowlarr === "config" && services.prowlarr) {
    merged.THEBE_PROWLARR_URL = services.prowlarr.baseUrl;
    if (services.prowlarr.apiKey) {
      merged.THEBE_PROWLARR_API_KEY = services.prowlarr.apiKey;
    }
  }
  if (serviceSources.cloudsaver === "config" && services.cloudsaver) {
    merged.THEBE_CLOUDSAVER_BASE_URL = services.cloudsaver.baseUrl;
    if (services.cloudsaver.token) {
      merged.THEBE_CLOUDSAVER_TOKEN = services.cloudsaver.token;
    }
  }
  if (serviceSources.webSearch === "config" && services.webSearch) {
    merged.THEBE_WEB_SEARCH_URL = services.webSearch.endpoint;
  }
  if (serviceSources.sqmusic === "config" && services.sqmusic) {
    merged.THEBE_SQMUSIC_URL = services.sqmusic.baseUrl;
    if (services.sqmusic.username) {
      merged.THEBE_SQMUSIC_USERNAME = services.sqmusic.username;
    }
    if (services.sqmusic.password) {
      merged.THEBE_SQMUSIC_PASSWORD = services.sqmusic.password;
    }
  }
  if (serviceSources.netease === "config" && services.netease) {
    merged.THEBE_NETEASE_API_URL = services.netease.baseUrl;
  }
  if (serviceSources.proxmox === "config" && services.proxmox) {
    merged.PROXMOX_BASE_URL = services.proxmox.baseUrl;
    if (services.proxmox.tokenId)
      merged.PROXMOX_TOKEN_ID = services.proxmox.tokenId;
    if (services.proxmox.apiKey)
      merged.PROXMOX_API_KEY = services.proxmox.apiKey;
  }
  if (serviceSources.portainer === "config" && services.portainer) {
    merged.PORTAINER_BASE_URL = services.portainer.baseUrl;
    if (services.portainer.apiKey)
      merged.PORTAINER_API_KEY = services.portainer.apiKey;
  }
  if (serviceSources.beszel === "config" && services.beszel) {
    merged.BESZEL_BASE_URL = services.beszel.baseUrl;
    if (services.beszel.apiKey) merged.BESZEL_API_KEY = services.beszel.apiKey;
  }
  if (serviceSources.unifi === "config" && services.unifi) {
    merged.UNIFI_BASE_URL = services.unifi.baseUrl;
    if (services.unifi.apiKey) merged.UNIFI_API_KEY = services.unifi.apiKey;
  }
  if (serviceSources.pihole === "config" && services.pihole) {
    merged.PIHOLE_BASE_URL = services.pihole.baseUrl;
    if (services.pihole.apiKey) merged.PIHOLE_API_KEY = services.pihole.apiKey;
  }
  if (serviceSources.adguard === "config" && services.adguard) {
    merged.ADGUARD_BASE_URL = services.adguard.baseUrl;
    if (services.adguard.username)
      merged.ADGUARD_USERNAME = services.adguard.username;
    if (services.adguard.password)
      merged.ADGUARD_PASSWORD = services.adguard.password;
  }
  if (serviceSources.serviceApis === "config") {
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

function parseIntegrationsObject(
  raw: Record<string, unknown>,
  options: {
    issues: string[];
    previous?: IntegrationsConfigData;
    label: string;
  }
): IntegrationsConfigData {
  const out: IntegrationsConfigData = {};
  const { issues, previous, label } = options;

  if (Object.hasOwn(raw, "qbittorrent") && raw.qbittorrent !== undefined) {
    const rec = asRecord(raw.qbittorrent, `${label}.qbittorrent`, issues);
    if (rec) {
      const baseUrl = httpUrl(rec.baseUrl);
      if (!baseUrl) {
        issues.push(`${label}.qbittorrent.baseUrl must be an http(s) URL`);
      } else {
        const username =
          optionalString(rec.username) ?? previous?.qbittorrent?.username;
        const password =
          optionalString(rec.password) ?? previous?.qbittorrent?.password;
        out.qbittorrent = {
          baseUrl,
          ...(username ? { username } : {}),
          ...(password ? { password } : {}),
        };
      }
    }
  }

  if (Object.hasOwn(raw, "aria2") && raw.aria2 !== undefined) {
    const rec = asRecord(raw.aria2, `${label}.aria2`, issues);
    if (rec) {
      const baseUrl = httpUrl(rec.baseUrl);
      if (!baseUrl) {
        issues.push(`${label}.aria2.baseUrl must be an http(s) URL`);
      } else {
        const secret =
          rec.secret === ""
            ? previous?.aria2?.secret
            : rec.secret === null
              ? undefined
              : (optionalString(rec.secret) ?? previous?.aria2?.secret);
        out.aria2 = {
          baseUrl,
          ...(secret ? { secret } : {}),
        };
      }
    }
  }

  for (const key of [
    "prowlarr",
    "radarr",
    "sonarr",
    "seerr",
    "portainer",
    "beszel",
    "unifi",
    "pihole",
  ] as const) {
    if (Object.hasOwn(raw, key) && raw[key] !== undefined) {
      const rec = asRecord(raw[key], `${label}.${key}`, issues);
      if (rec) {
        const baseUrl = httpUrl(rec.baseUrl);
        if (!baseUrl) {
          issues.push(`${label}.${key}.baseUrl must be an http(s) URL`);
        } else {
          const apiKey = optionalString(rec.apiKey) ?? previous?.[key]?.apiKey;
          out[key] = {
            baseUrl,
            ...(apiKey ? { apiKey } : {}),
          };
        }
      }
    }
  }

  if (Object.hasOwn(raw, "proxmox") && raw.proxmox !== undefined) {
    const rec = asRecord(raw.proxmox, `${label}.proxmox`, issues);
    if (rec) {
      const baseUrl = httpUrl(rec.baseUrl);
      if (!baseUrl) {
        issues.push(`${label}.proxmox.baseUrl must be an http(s) URL`);
      } else {
        const tokenId =
          optionalString(rec.tokenId) ?? previous?.proxmox?.tokenId;
        const apiKey = optionalString(rec.apiKey) ?? previous?.proxmox?.apiKey;
        out.proxmox = {
          baseUrl,
          ...(tokenId ? { tokenId } : {}),
          ...(apiKey ? { apiKey } : {}),
        };
      }
    }
  }

  if (Object.hasOwn(raw, "adguard") && raw.adguard !== undefined) {
    const rec = asRecord(raw.adguard, `${label}.adguard`, issues);
    if (rec) {
      const baseUrl = httpUrl(rec.baseUrl);
      if (!baseUrl) {
        issues.push(`${label}.adguard.baseUrl must be an http(s) URL`);
      } else {
        const username =
          optionalString(rec.username) ?? previous?.adguard?.username;
        const password =
          optionalString(rec.password) ?? previous?.adguard?.password;
        out.adguard = {
          baseUrl,
          ...(username ? { username } : {}),
          ...(password ? { password } : {}),
        };
      }
    }
  }

  for (const key of ["cloudsaver", "autobangumi", "qmediasync"] as const) {
    if (Object.hasOwn(raw, key) && raw[key] !== undefined) {
      const rec = asRecord(raw[key], `${label}.${key}`, issues);
      if (rec) {
        const baseUrl = httpUrl(rec.baseUrl);
        if (!baseUrl) {
          issues.push(`${label}.${key}.baseUrl must be an http(s) URL`);
        } else {
          const username =
            optionalString(rec.username) ?? previous?.[key]?.username;
          const password =
            optionalString(rec.password) ?? previous?.[key]?.password;
          const token = optionalString(rec.token) ?? previous?.[key]?.token;
          out[key] = {
            baseUrl,
            ...(username ? { username } : {}),
            ...(password ? { password } : {}),
            ...(token ? { token } : {}),
          };
        }
      }
    }
  }

  if (Object.hasOwn(raw, "webSearch") && raw.webSearch !== undefined) {
    const rec = asRecord(raw.webSearch, `${label}.webSearch`, issues);
    if (rec) {
      const endpoint = httpUrl(rec.endpoint ?? rec.baseUrl);
      if (!endpoint) {
        issues.push(`${label}.webSearch.endpoint must be an http(s) URL`);
      } else {
        out.webSearch = { endpoint };
      }
    }
  }

  if (Object.hasOwn(raw, "sqmusic") && raw.sqmusic !== undefined) {
    const rec = asRecord(raw.sqmusic, `${label}.sqmusic`, issues);
    if (rec) {
      const baseUrl = httpUrl(rec.baseUrl);
      if (!baseUrl) {
        issues.push(`${label}.sqmusic.baseUrl must be an http(s) URL`);
      } else {
        const username =
          optionalString(rec.username) ?? previous?.sqmusic?.username;
        const password =
          optionalString(rec.password) ?? previous?.sqmusic?.password;
        out.sqmusic = {
          baseUrl,
          ...(username ? { username } : {}),
          ...(password ? { password } : {}),
        };
      }
    }
  }

  if (Object.hasOwn(raw, "netease") && raw.netease !== undefined) {
    const rec = asRecord(raw.netease, `${label}.netease`, issues);
    if (rec) {
      const baseUrl = httpUrl(rec.baseUrl);
      if (!baseUrl) {
        issues.push(`${label}.netease.baseUrl must be an http(s) URL`);
      } else {
        out.netease = { baseUrl };
      }
    }
  }

  if (Object.hasOwn(raw, "quarkAutoSave") && raw.quarkAutoSave !== undefined) {
    const rec = asRecord(raw.quarkAutoSave, `${label}.quarkAutoSave`, issues);
    if (rec) {
      const baseUrl = httpUrl(rec.baseUrl);
      if (!baseUrl) {
        issues.push(`${label}.quarkAutoSave.baseUrl must be an http(s) URL`);
      } else {
        const token =
          optionalString(rec.token) ?? previous?.quarkAutoSave?.token;
        out.quarkAutoSave = {
          baseUrl,
          ...(token ? { token } : {}),
        };
      }
    }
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
        const headers = parseStringRecord(entry.headers) ?? prior?.headers;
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

function envIntegrations(
  env: Record<string, string | undefined>,
  issues: string[]
): IntegrationsConfigData {
  const out: IntegrationsConfigData = {};
  const qbtUrl = httpUrl(env.THEBE_QBITTORRENT_URL);
  if (qbtUrl) {
    out.qbittorrent = {
      baseUrl: qbtUrl,
      ...(optionalString(env.THEBE_QBITTORRENT_USERNAME)
        ? { username: optionalString(env.THEBE_QBITTORRENT_USERNAME) }
        : {}),
      ...(optionalString(env.THEBE_QBITTORRENT_PASSWORD)
        ? { password: optionalString(env.THEBE_QBITTORRENT_PASSWORD) }
        : {}),
    };
  }
  const aria2Url = httpUrl(env.THEBE_ARIA2_URL);
  if (aria2Url) {
    out.aria2 = {
      baseUrl: aria2Url,
      ...(optionalString(env.THEBE_ARIA2_SECRET)
        ? { secret: optionalString(env.THEBE_ARIA2_SECRET) }
        : {}),
    };
  }
  const prowlarrUrl = httpUrl(env.THEBE_PROWLARR_URL ?? env.PROWLARR_URL);
  if (prowlarrUrl) {
    const apiKey = optionalString(
      env.THEBE_PROWLARR_API_KEY ?? env.PROWLARR_API_KEY
    );
    out.prowlarr = {
      baseUrl: prowlarrUrl,
      ...(apiKey ? { apiKey } : {}),
    };
  }
  const cloudsaverUrl = httpUrl(env.THEBE_CLOUDSAVER_BASE_URL);
  if (cloudsaverUrl) {
    out.cloudsaver = {
      baseUrl: cloudsaverUrl,
      ...(optionalString(env.THEBE_CLOUDSAVER_TOKEN)
        ? { token: optionalString(env.THEBE_CLOUDSAVER_TOKEN) }
        : {}),
      ...(optionalString(env.THEBE_CLOUDSAVER_USERNAME)
        ? { username: optionalString(env.THEBE_CLOUDSAVER_USERNAME) }
        : {}),
      ...(optionalString(env.THEBE_CLOUDSAVER_PASSWORD)
        ? { password: optionalString(env.THEBE_CLOUDSAVER_PASSWORD) }
        : {}),
    };
  }
  const webSearchEndpoint = httpUrl(env.THEBE_WEB_SEARCH_URL);
  if (webSearchEndpoint) {
    out.webSearch = { endpoint: webSearchEndpoint };
  }
  const sqUrl = httpUrl(env.THEBE_SQMUSIC_URL);
  if (sqUrl) {
    out.sqmusic = {
      baseUrl: sqUrl,
      ...(optionalString(env.THEBE_SQMUSIC_USERNAME)
        ? { username: optionalString(env.THEBE_SQMUSIC_USERNAME) }
        : {}),
      ...(optionalString(env.THEBE_SQMUSIC_PASSWORD)
        ? { password: optionalString(env.THEBE_SQMUSIC_PASSWORD) }
        : {}),
    };
  }
  const neteaseUrl = httpUrl(env.THEBE_NETEASE_API_URL);
  if (neteaseUrl) {
    out.netease = { baseUrl: neteaseUrl };
  }
  const abUrl = httpUrl(env.THEBE_AUTOBANGUMI_URL);
  if (abUrl) {
    out.autobangumi = {
      baseUrl: abUrl,
      ...(optionalString(env.THEBE_AUTOBANGUMI_USERNAME)
        ? { username: optionalString(env.THEBE_AUTOBANGUMI_USERNAME) }
        : {}),
      ...(optionalString(env.THEBE_AUTOBANGUMI_PASSWORD)
        ? { password: optionalString(env.THEBE_AUTOBANGUMI_PASSWORD) }
        : {}),
      ...(optionalString(env.THEBE_AUTOBANGUMI_TOKEN)
        ? { token: optionalString(env.THEBE_AUTOBANGUMI_TOKEN) }
        : {}),
    };
  }
  const qmsUrl = httpUrl(env.THEBE_QMEDIASYNC_URL);
  if (qmsUrl) {
    out.qmediasync = {
      baseUrl: qmsUrl,
      ...(optionalString(env.THEBE_QMEDIASYNC_USERNAME)
        ? { username: optionalString(env.THEBE_QMEDIASYNC_USERNAME) }
        : {}),
      ...(optionalString(env.THEBE_QMEDIASYNC_PASSWORD)
        ? { password: optionalString(env.THEBE_QMEDIASYNC_PASSWORD) }
        : {}),
      ...(optionalString(env.THEBE_QMEDIASYNC_TOKEN)
        ? { token: optionalString(env.THEBE_QMEDIASYNC_TOKEN) }
        : {}),
    };
  }
  const qasUrl = httpUrl(env.THEBE_QUARK_AUTOSAVE_URL);
  if (qasUrl) {
    out.quarkAutoSave = {
      baseUrl: qasUrl,
      ...(optionalString(env.THEBE_QUARK_AUTOSAVE_TOKEN)
        ? { token: optionalString(env.THEBE_QUARK_AUTOSAVE_TOKEN) }
        : {}),
    };
  }
  const radarrUrl = httpUrl(env.THEBE_RADARR_URL);
  if (radarrUrl) {
    out.radarr = {
      baseUrl: radarrUrl,
      ...(optionalString(env.THEBE_RADARR_API_KEY)
        ? { apiKey: optionalString(env.THEBE_RADARR_API_KEY) }
        : {}),
    };
  }
  const sonarrUrl = httpUrl(env.THEBE_SONARR_URL);
  if (sonarrUrl) {
    out.sonarr = {
      baseUrl: sonarrUrl,
      ...(optionalString(env.THEBE_SONARR_API_KEY)
        ? { apiKey: optionalString(env.THEBE_SONARR_API_KEY) }
        : {}),
    };
  }
  const seerrUrl = httpUrl(env.THEBE_SEERR_URL);
  if (seerrUrl) {
    out.seerr = {
      baseUrl: seerrUrl,
      ...(optionalString(env.THEBE_SEERR_API_KEY)
        ? { apiKey: optionalString(env.THEBE_SEERR_API_KEY) }
        : {}),
    };
  }
  const proxmoxUrl = httpUrl(env.PROXMOX_BASE_URL);
  if (proxmoxUrl) {
    out.proxmox = {
      baseUrl: proxmoxUrl,
      ...(optionalString(env.PROXMOX_TOKEN_ID)
        ? { tokenId: optionalString(env.PROXMOX_TOKEN_ID) }
        : {}),
      ...(optionalString(env.PROXMOX_API_KEY)
        ? { apiKey: optionalString(env.PROXMOX_API_KEY) }
        : {}),
    };
  }
  const portainerUrl = httpUrl(env.PORTAINER_BASE_URL);
  if (portainerUrl) {
    out.portainer = {
      baseUrl: portainerUrl,
      ...(optionalString(env.PORTAINER_API_KEY)
        ? { apiKey: optionalString(env.PORTAINER_API_KEY) }
        : {}),
    };
  }
  const beszelUrl = httpUrl(env.BESZEL_BASE_URL);
  if (beszelUrl) {
    out.beszel = {
      baseUrl: beszelUrl,
      ...(optionalString(env.BESZEL_API_KEY)
        ? { apiKey: optionalString(env.BESZEL_API_KEY) }
        : {}),
    };
  }
  const unifiUrl = httpUrl(env.UNIFI_BASE_URL);
  if (unifiUrl) {
    out.unifi = {
      baseUrl: unifiUrl,
      ...(optionalString(env.UNIFI_API_KEY)
        ? { apiKey: optionalString(env.UNIFI_API_KEY) }
        : {}),
    };
  }
  const piholeUrl = httpUrl(env.PIHOLE_BASE_URL);
  if (piholeUrl) {
    out.pihole = {
      baseUrl: piholeUrl,
      ...(optionalString(env.PIHOLE_API_KEY)
        ? { apiKey: optionalString(env.PIHOLE_API_KEY) }
        : {}),
    };
  }
  const adguardUrl = httpUrl(env.ADGUARD_BASE_URL);
  if (adguardUrl) {
    out.adguard = {
      baseUrl: adguardUrl,
      ...(optionalString(env.ADGUARD_USERNAME)
        ? { username: optionalString(env.ADGUARD_USERNAME) }
        : {}),
      ...(optionalString(env.ADGUARD_PASSWORD)
        ? { password: optionalString(env.ADGUARD_PASSWORD) }
        : {}),
    };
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

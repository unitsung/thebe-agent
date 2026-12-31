import { immichOptionsFromEnv } from "../../plugins/media/immich/env.ts";
import { mediaBrowserOptionsFromEnv } from "../../plugins/media/media-browser/env.ts";
import { navidromeOptionsFromEnv } from "../../plugins/media/navidrome/index.ts";
import {
  EMBY_TOOL_NAMES,
  EMBY_LOOKUP_TOOL_NAMES,
  JELLYFIN_TOOL_NAMES,
  JELLYFIN_LOOKUP_TOOL_NAMES,
  IMMICH_TOOL_NAMES,
  IMMICH_SEARCH_TOOL_NAMES,
  type MediaLibraryProvider,
  type PhotoLibraryProvider,
} from "../../agent/capabilities/media.ts";
import {
  NAVIDROME_TOOL_NAMES,
  NAVIDROME_READ_TOOL_NAMES,
  type NavidromeProvider,
} from "../../agent/capabilities/navidrome.ts";
import { redactToolOutput } from "../../agent/security/redaction.ts";

/** Only a tool ID belonging to this server can be a directory capability.
 * Even a syntactically valid tool ID can echo a header or environment secret. */
export function instanceCapabilities(
  target: InstanceTarget,
  probe?: InstanceProbe
) {
  if (target.disabled) return [];
  if (target.capabilities) return target.capabilities;
  if (target.serviceType !== "mcp" || probe?.status !== "online") return [];
  const prefix = target.id + "/";
  const connection = target.connection as {
    headers?: Record<string, string>;
    env?: Record<string, string>;
    args?: string[];
    url?: string;
  };
  const url = connection.url && URL.parse(connection.url);
  const sensitive = [
    ...Object.values(connection.headers ?? {}),
    ...Object.values(connection.env ?? {}),
    ...(connection.args ?? []),
    ...(url ? [url.password, ...url.searchParams.values()] : []),
  ]
    .flatMap((value) => value.split(/[^\w.-]+/))
    .filter(Boolean);
  return (probe.capabilities ?? []).filter(
    (name) =>
      name.startsWith(prefix) &&
      /^mcp:[\w.-]{1,80}\/[\w.-]{1,80}$/.test(name) &&
      redactToolOutput(name) === name &&
      !sensitive.some((value) => name.slice(prefix.length).includes(value))
  );
}

export type InstanceProbe = {
  status: "online" | "offline" | "unauthorized" | "error" | "no_schema";
  capabilities?: readonly string[];
};

export type InstanceTarget = {
  id: string;
  serviceType: string;
  displayName: string;
  source: "env" | "config" | "unknown";
  connection: unknown;
  capabilities?: readonly string[];
  disabled?: boolean;
  check?: () => Promise<InstanceProbe>;
};

export type MediaServices = {
  emby?: MediaLibraryProvider;
  jellyfin?: MediaLibraryProvider;
  immich?: PhotoLibraryProvider;
  navidrome?: NavidromeProvider;
};

export function mediaInstances(
  media: MediaServices,
  env: NodeJS.ProcessEnv
): InstanceTarget[] {
  const rows: InstanceTarget[] = [];
  for (const serviceType of ["emby", "jellyfin"] as const) {
    const provider = media[serviceType];
    if (provider)
      rows.push({
        id: `media:${serviceType}`,
        serviceType,
        displayName: serviceType === "emby" ? "Emby" : "Jellyfin",
        source: "env",
        connection: mediaBrowserOptionsFromEnv(serviceType, env),
        capabilities:
          serviceType === "emby"
            ? [...EMBY_TOOL_NAMES, ...EMBY_LOOKUP_TOOL_NAMES]
            : [...JELLYFIN_TOOL_NAMES, ...JELLYFIN_LOOKUP_TOOL_NAMES],
        check: async () => {
          await provider.listLibraries();
          return { status: "online" };
        },
      });
  }
  const { immich, navidrome } = media;
  if (immich)
    rows.push({
      id: "media:immich",
      serviceType: "immich",
      displayName: "Immich",
      source: "env",
      connection: immichOptionsFromEnv(env),
      capabilities: [...IMMICH_TOOL_NAMES, ...IMMICH_SEARCH_TOOL_NAMES],
      check: async () => {
        await immich.getStatistics();
        return { status: "online" };
      },
    });
  if (navidrome)
    rows.push({
      id: "media:navidrome",
      serviceType: "navidrome",
      displayName: "Navidrome",
      source: "env",
      connection: navidromeOptionsFromEnv(env),
      capabilities: navidrome.readOnly
        ? NAVIDROME_READ_TOOL_NAMES
        : NAVIDROME_TOOL_NAMES,
      check: async () => {
        await navidrome.listLibrary({ mode: "recent", limit: 1, offset: 0 });
        return { status: "online" };
      },
    });
  return rows;
}

export async function probeInstance(
  check: NonNullable<InstanceTarget["check"]>,
  timeoutMs: number
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<InstanceProbe>((resolve) => {
    timer = setTimeout(() => resolve({ status: "offline" }), timeoutMs);
  });
  try {
    return await Promise.race([check(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Operator labels can accidentally contain pasted URLs or authorization headers. */
export function safeLabel(label: string | undefined) {
  if (
    !label ||
    !/^[\p{L}\p{N} ._()-]{1,80}$/u.test(label) ||
    /\b(?:cookie|bearer|basic|token|password|secret|api[ _-]?key|authorization)\b/i.test(
      label
    ) ||
    redactToolOutput(label) !== label
  )
    return null;
  return label;
}

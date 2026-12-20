import type {
  DownloadTarget,
  SessionDownloadReferences,
} from "../capabilities/pipeline/download-references.ts";
import { httpError } from "../types.ts";
import {
  DOWNLOAD_PHASES,
  DOWNLOAD_BADGES,
} from "../capabilities/pipeline/interface.ts";

export const diagnosticServices = [
  "portainer",
  "pihole",
  "adguardHome",
  "technitium",
  "beszel",
  "healthchecks",
  "linux_update",
  "dockhand",
  "dockmon",
  "komodo",
  "maltrail",
  "uptime_kuma",
  "crafty_controller",
  "unifi_network",
  "gitea",
  "nginxProxyManager",
  "pangolin",
  "patchmon",
  "jellystat",
  "plex",
  "radarr",
  "sonarr",
  "lidarr",
  "qbittorrent",
  "jellyseerr",
  "bazarr",
  "gluetun",
  "wakapi",
  "proxmox",
  "truenas",
  "pterodactyl",
  "calagopus",
  "openlist",
  "arcane",
  "emby",
  "immich",
  "jellyfin",
  "navidrome",
  "aria2",
] as const;

type Diagnostics = {
  service: (typeof diagnosticServices)[number];
  networkMode: "local" | "remote" | "remoteUsingLocal";
  playerError?: number;
} & (
  | { reachability: "reachable"; httpStatus: number; rttMs: number }
  | { reachability: "unreachable"; connectionError: number }
  | { reachability: "unknown"; connectionError?: number }
);

export type PromptContext = {
  download?: DownloadTarget;
  diagnostics?: Diagnostics;
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function isPromptContext(value: unknown): value is PromptContext {
  if (!record(value)) return false;
  const { download, diagnostics, ...rest } = value;
  if (
    Object.keys(rest).length ||
    (download === undefined && diagnostics === undefined)
  )
    return false;
  if (download !== undefined && !isDownload(download)) return false;
  return (
    diagnostics === undefined ||
    (isDiagnostics(diagnostics) &&
      (!download || download.engine === diagnostics.service))
  );
}

function integer(value: unknown, min: number, max: number) {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= min &&
    value <= max
  );
}

function isDiagnostics(value: unknown): value is Diagnostics {
  if (!record(value)) return false;
  const {
    service,
    networkMode,
    playerError,
    reachability,
    httpStatus,
    rttMs,
    connectionError,
    ...rest
  } = value;
  if (
    Object.keys(rest).length ||
    !diagnosticServices.some((s) => service === s) ||
    !["local", "remote", "remoteUsingLocal"].some(
      (mode) => networkMode === mode
    ) ||
    (playerError !== undefined &&
      (!integer(playerError, -100, -1) ||
        (service !== "emby" && service !== "jellyfin")))
  )
    return false;
  if (reachability === "reachable")
    return (
      integer(httpStatus, 100, 599) &&
      integer(rttMs, 0, 3000) &&
      connectionError === undefined
    );
  if (httpStatus !== undefined || rttMs !== undefined) return false;
  if (reachability === "unreachable")
    return [-1003, -1004, -1005, -1006, -1200, -1202].some(
      (code) => connectionError === code
    );
  return (
    reachability === "unknown" &&
    (connectionError === undefined ||
      connectionError === -1001 ||
      connectionError === -1009)
  );
}

function isDownload(value: unknown): value is DownloadTarget {
  if (!record(value)) return false;
  const {
    engine,
    instanceId,
    connectionRevision,
    nativeId,
    errorCode,
    ...rest
  } = value;
  return (
    !Object.keys(rest).length &&
    typeof instanceId === "string" &&
    /^[\w-]{1,128}$/.test(instanceId) &&
    typeof connectionRevision === "string" &&
    /^[\w-]{1,128}$/.test(connectionRevision) &&
    typeof nativeId === "string" &&
    ((engine === "qbittorrent" &&
      /^(?:[\da-f]{40}|[\da-f]{64})$/i.test(nativeId)) ||
      (engine === "aria2" && /^[\da-f]{16}$/i.test(nativeId))) &&
    (errorCode === undefined ||
      errorCode === "no_progress" ||
      errorCode === "error" ||
      (engine === "qbittorrent" && errorCode === "missing_files") ||
      (engine === "aria2" &&
        typeof errorCode === "string" &&
        /^[0-9]{1,3}$/.test(errorCode)))
  );
}

export async function promptEvidence(
  context: PromptContext,
  refs?: SessionDownloadReferences
) {
  const facts = [];
  if (context.download)
    facts.push(await downloadEvidence(context.download, refs));
  if (context.diagnostics) facts.push(clientEvidence(context.diagnostics));
  return facts.join("\n");
}

function clientEvidence(probe: Diagnostics) {
  let advice: string;
  if (probe.reachability === "unknown") {
    advice =
      probe.connectionError === -1009
        ? "Client state unknown (offline). Restore client connectivity first."
        : "Client state unknown. Retry from the device before attributing a fault.";
  } else if (probe.reachability === "unreachable") {
    advice =
      "Check the client route first (access mode, DNS, TLS or connectivity).";
  } else if (probe.httpStatus >= 500) {
    advice = "Check the service or proxy with independent read-only evidence.";
  } else {
    advice =
      "The unauthenticated HEAD got a response. Check access or playback separately.";
  }
  return (
    "App-reported device probe, this turn only: " +
    JSON.stringify(probe) +
    "\n" +
    advice +
    " NAS health is unverified by this probe; no restart recommendation based on it."
  );
}

async function downloadEvidence(
  download: DownloadTarget,
  refs?: SessionDownloadReferences
) {
  try {
    if (!refs) throw new Error();
    const {
      ref,
      engine,
      phase,
      message,
      badges,
      progress,
      downloadSpeedBytes,
      etaSeconds,
    } = await refs.selected(download);
    // The main Session has no general downloader access. Supply this one read without
    // interpolating arbitrary task names, tracker responses or paths into a user turn.
    if (!DOWNLOAD_PHASES.includes(phase)) throw new Error();
    const status = {
      ref,
      engine,
      phase,
      badges: badges.filter((v) => DOWNLOAD_BADGES.includes(v)),
      progress: Number.isFinite(progress) ? progress : undefined,
      downloadSpeedBytes: Number.isFinite(downloadSpeedBytes)
        ? downloadSpeedBytes
        : undefined,
      etaSeconds: Number.isFinite(etaSeconds) ? etaSeconds : undefined,
      errorCode: download.errorCode,
      failure:
        engine === "aria2" &&
        phase === "error" &&
        message === "Failed to establish connection, cause: Connection refused"
          ? "connection_refused"
          : undefined,
    };
    return (
      "Selected download (fresh targeted read, errorCode from App, reference valid only in this session). " +
      "Answer from this snapshot only. Do not list the queue, call tools or expose the reference. " +
      "An aria2 code of 1 alone is generic. Distinguish the reported symptom from its unknown cause. " +
      "A progress fraction does not establish bytes written or disk health. " +
      JSON.stringify(status)
    );
  } catch {
    throw httpError(
      409,
      "Core could not confirm this download. Refresh the task and check its service binding.",
      "download_unconfirmed"
    );
  }
}

import { containsCredential } from "../../../../src/agent/security/redaction.ts";
import type { AdminApi, Json } from "../../shared/types.ts";
import { field } from "../tasks/catalog.ts";
import { cleanText } from "./MediaQuery.ts";

export const engines = {
  qbittorrent: "qBittorrent",
  aria2: "aria2",
  openlist: "OpenList",
};
export type Engine = keyof typeof engines;
export const phases = [
  "queued",
  "downloading",
  "paused",
  "completed",
  "error",
] as const;
export const controls = [
  "pause",
  "resume",
  "remove",
  "remove_with_files",
] as const;
export type Control = (typeof controls)[number];
export type Row = {
  name: string;
  engine: Engine;
  hash: string;
  phase: (typeof phases)[number];
  capabilities: Control[];
  progress?: number;
  size?: number;
  speed?: number;
  eta?: number;
};
export type Change =
  | { action: "add"; url: string; engine: Engine }
  | { action: Control; row: Row };
const numeric = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : undefined;
const supported = (key: unknown): key is Engine =>
  typeof key === "string" && Object.hasOwn(engines, key);

function item(value: unknown): Row | undefined {
  const data = field(value);
  const { engine, hash, phase, capabilities } = data;
  const name = cleanText(data.name);
  const state = phases.find((candidate) => candidate === phase);
  if (
    !state ||
    !name ||
    !supported(engine) ||
    engine === "openlist" ||
    typeof hash !== "string" ||
    (engine === "aria2"
      ? !/^[a-f\d]{16}$/i.test(hash)
      : !/^(?:[a-f\d]{40}|[a-f\d]{64})$/i.test(hash)) ||
    (data.id !== undefined && data.id !== hash)
  )
    return;
  const progress = numeric(data.progress);
  return {
    name,
    hash,
    phase: state,
    engine,
    size: numeric(data.sizeBytes),
    speed: numeric(data.downloadSpeedBytes),
    eta: numeric(data.etaSeconds),
    progress: progress !== undefined && progress <= 1 ? progress : undefined,
    capabilities: controls.filter(
      (action) =>
        Array.isArray(capabilities) &&
        capabilities.includes(action) &&
        // Stopping a running aria2 task can execute the operator's cleanup script.
        !(
          engine === "aria2" &&
          action === "remove" &&
          state !== "completed" &&
          state !== "error"
        )
    ),
  };
}
export function queue(data: Json, revision?: string) {
  const { downloads, unreachable } = data;
  if (
    typeof data.configured !== "boolean" ||
    !Array.isArray(data.engines) ||
    !Array.isArray(downloads) ||
    !Array.isArray(unreachable)
  )
    throw new Error("Invalid queue");
  const options = data.engines.filter(supported);
  const rows = downloads.map(item).filter((row): row is Row => !!row);
  const partial = unreachable.length > 0 || rows.length !== downloads.length;
  return { rows, options, revision, partial, configured: data.configured };
}
export type Queue = ReturnType<typeof queue>;

export async function loadQueue(api: AdminApi) {
  const revision = await api("/v1/settings/integrations")
    .then((data) =>
      typeof data.revision === "string" ? data.revision : undefined
    )
    .catch(() => undefined);
  return queue(await api("/v1/downloads?limit=200"), revision);
}

export function sourceLink(value: string) {
  const text = value.trim();
  if (
    text.length > 4096 ||
    /[\s\p{Cc}\\]/u.test(text) ||
    containsCredential(text)
  )
    return;
  try {
    const url = new URL(text);
    if (url.username || url.password || url.hash) return;
    if (/^https?:\/\//i.test(text) && url.hostname) return text;
    if (
      /^magnet:\?/i.test(text) &&
      /^urn:btih:(?:[a-f\d]{40}|[a-z2-7]{32})$/i.test(
        url.searchParams.get("xt") ?? ""
      )
    )
      return text;
  } catch {
    return;
  }
}

function currentRow(queue: Queue, row: Row) {
  const matches = queue.rows.filter(
    (r) => r.hash === row.hash && r.engine === row.engine
  );
  return matches.length === 1 ? matches[0] : undefined;
}
export function actionable(queue: Queue, change: Change) {
  if (!queue.revision || queue.partial) return false;
  if (change.action === "add")
    return queue.options.includes(change.engine) && !!sourceLink(change.url);
  const current = currentRow(queue, change.row);
  return (
    queue.configured &&
    !!current &&
    queue.options.includes(current.engine) &&
    current.phase === change.row.phase &&
    current.name === change.row.name &&
    current.size === change.row.size &&
    current.capabilities.includes(change.action)
  );
}

export async function applyDownload(
  api: AdminApi,
  previous: Queue,
  change: Change,
  active: () => boolean
) {
  if (!actionable(previous, change)) throw new Error("Unavailable");
  const latest = await loadQueue(api);
  if (
    previous.revision !== latest.revision ||
    !actionable(latest, change) ||
    !active()
  )
    throw new Error("Changed");
  const base = "/v1/downloads";
  if (change.action === "add") {
    const receipt = await api(base, "POST", {
      urls: [change.url.trim()],
      engine: change.engine,
    });
    if (
      receipt.ok !== true ||
      receipt.submitted !== 1 ||
      receipt.engine !== change.engine
    )
      throw new Error("Unverified");
    return "submitted";
  }
  const { action, row } = change;
  const path = base + "/" + encodeURIComponent(row.hash);
  const receipt =
    action === "pause" || action === "resume"
      ? await api(path + "/" + action, "POST", {})
      : await api(
          path + "?deleteFiles=" + (action === "remove_with_files"),
          "DELETE"
        );
  if (receipt.ok !== true) throw new Error("Unverified");
  const after = await loadQueue(api);
  if (
    after.revision !== previous.revision ||
    after.partial ||
    !after.configured ||
    !after.options.includes(row.engine)
  )
    throw new Error("Unverified");
  const current = currentRow(after, row);
  if (action === "pause" || action === "resume") {
    if (
      !current ||
      current.name !== row.name ||
      !current.capabilities.includes(action === "pause" ? "resume" : "pause")
    )
      throw new Error("Unverified");
    return "observed";
  }
  if (after.rows.some((r) => r.hash === row.hash && r.engine === row.engine))
    throw new Error("Unverified");
  return "absent";
}

// Web Next download queue display helpers.
export function formatBytes(bytes?: number) {
  if (bytes === undefined) return "—";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index++;
  }
  return (
    (value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)) +
    " " +
    units[index]
  );
}
export function formatEta(seconds: number) {
  if (seconds < 60) return Math.round(seconds) + "s";
  if (seconds < 3600) return Math.round(seconds / 60) + "m";
  return (seconds / 3600).toFixed(1) + "h";
}

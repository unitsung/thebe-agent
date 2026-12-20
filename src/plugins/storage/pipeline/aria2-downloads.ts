import { ProviderError } from "../../../agent/capabilities/containers.ts";
import {
  ARIA2_INSPECTION_WINDOW,
  type DownloadItem,
  type DownloadListInput,
  type DownloadProvider,
  type DownloadWriteGuard,
} from "../../../agent/capabilities/pipeline/interface.ts";
import { DIRECT_ENGINE, DIRECT_ID } from "./download-engines.ts";
import { describeDirect } from "./download-phase.ts";

const LINK = /^(magnet:\?|https?:\/\/|ftps?:\/\/|sftp:\/\/)/i;
const KEYS = [
  "gid",
  "status",
  "totalLength",
  "completedLength",
  "downloadSpeed",
  "errorMessage",
  "dir",
  "files",
  "bittorrent",
  "followedBy",
];
const STOPPED = new Set(["complete", "error", "removed"]);
const KNOWN = new Set([...STOPPED, "active", "paused", "waiting"]);

type Row = Record<string, unknown>;

/** aria2 over JSON-RPC as a DownloadProvider. The RPC secret never leaves this class. */
export class Aria2DownloadProvider implements DownloadProvider {
  readonly service = DIRECT_ENGINE;
  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly options: {
      baseUrl: string;
      secret?: string;
      fetch?: typeof fetch;
    }
  ) {
    const base = options.baseUrl
      .trim()
      .replace(/\/+$/, "")
      .replace(/\/jsonrpc$/i, "");
    this.endpoint = `${base}/jsonrpc`;
    this.fetchImpl = options.fetch ?? fetch;
  }

  private async rpc(method: string, params: unknown[] = []): Promise<unknown> {
    const secret = this.options.secret;
    const response = await this.fetchImpl(this.endpoint, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "thebe",
        method,
        params: [...(secret ? [`token:${secret}`] : []), ...params],
      }),
    });
    if (response.status === 401 || response.status === 403)
      throw new ProviderError("UNAUTHORIZED", "aria2 denied access");
    const payload = (await response.json().catch((error) => {
      if (error instanceof SyntaxError) return undefined;
      throw error;
    })) as { result?: unknown; error?: { message?: unknown } } | undefined;
    if (payload?.error) {
      const message = String(payload.error.message ?? "request failed");
      throw new ProviderError(
        /unauthorized/i.test(message) ? "UNAUTHORIZED" : "UNKNOWN",
        `aria2: ${message.slice(0, 200)}`
      );
    }
    if (!response.ok || payload?.result == null)
      throw new ProviderError(
        response.ok && method.startsWith("aria2.tell")
          ? "CONTRACT_DRIFT"
          : "UNKNOWN",
        `aria2 request failed (${response.status})`
      );
    return payload.result;
  }

  async add(input: {
    urls: string[];
    savePath?: string;
    category?: string;
    paused?: boolean;
  }): Promise<{ submitted: number; engine: string }> {
    const urls = input.urls.map((url) => url.trim()).filter(Boolean);
    if (urls.length === 0)
      throw new ProviderError("UNKNOWN", "At least one URL is required");
    for (const url of urls) {
      if (!LINK.test(url))
        throw new ProviderError(
          "UNKNOWN",
          `Unsupported download source: ${url.slice(0, 40)}`
        );
    }
    const options: Record<string, string> = {};
    if (input.savePath) options.dir = input.savePath;
    if (input.paused) options.pause = "true";
    // Several URIs in one call are mirrors of one file, so each link is its own download.
    for (const url of urls) await this.rpc("aria2.addUri", [[url], options]);
    return { submitted: urls.length, engine: this.service };
  }

  /** aria2 reports an unknown gid as an error, so check first rather than report a false success. */
  private async knownGids(
    ids: string[],
    guard?: DownloadWriteGuard
  ): Promise<Map<string, string>> {
    const unique = [...new Set(ids.map((id) => id.trim().toLowerCase()))];
    if (unique.length === 0 || unique.length > 20)
      throw new ProviderError("UNKNOWN", "Provide between 1 and 20 aria2 ids");
    if (unique.some((id) => !DIRECT_ID.test(id)))
      throw new ProviderError("UNKNOWN", "Invalid aria2 id");
    const statuses = new Map<string, string>();
    for (const gid of unique) {
      guard?.();
      const row = await this.status(gid, guard ? KEYS : ["gid", "status"]);
      if (!row)
        throw new ProviderError(
          "UNKNOWN",
          `Unknown download: ${gid.slice(0, 8)}`
        );
      guard?.([toItem(row)!]);
      statuses.set(gid, String(row.status));
    }
    return statuses;
  }

  private async status(gid: string, keys: string[]): Promise<Row | undefined> {
    try {
      const result = await this.rpc("aria2.tellStatus", [gid, keys]);
      const row =
        result && typeof result === "object" ? (result as Row) : undefined;
      if (
        typeof row?.gid !== "string" ||
        row.gid.toLowerCase() !== gid ||
        typeof row.status !== "string" ||
        !KNOWN.has(row.status)
      )
        throw new ProviderError(
          "UNKNOWN",
          "aria2 returned an invalid download status"
        );
      return row;
    } catch (error) {
      if (
        error instanceof ProviderError &&
        /^aria2: GID #?([0-9a-f]{16}) is not found\.?$/i
          .exec(error.message)?.[1]
          ?.toLowerCase() === gid
      )
        return undefined;
      throw error;
    }
  }

  private async control(
    ids: string[],
    method: string,
    guard?: DownloadWriteGuard
  ) {
    const known = await this.knownGids(ids, guard);
    for (const gid of known.keys()) {
      if (guard && known.size > 1) await this.checkTarget(gid, guard);
      guard?.();
      await this.rpc(method, [gid]);
    }
  }

  private async checkTarget(gid: string, guard: DownloadWriteGuard) {
    const item = await this.get(gid);
    if (!item) throw new ProviderError("UNKNOWN", "Unknown download");
    guard([item]);
  }

  pause(ids: string[], guard?: DownloadWriteGuard): Promise<void> {
    return this.control(ids, "aria2.pause", guard);
  }

  resume(ids: string[], guard?: DownloadWriteGuard): Promise<void> {
    return this.control(ids, "aria2.unpause", guard);
  }

  /**
   * aria2's RPC cannot delete files. Removing an unfinished task is what makes the owner's `on-download-stop`
   * script clean its files up, so `deleteFiles` only chooses whether that is asked for: a finished task has no
   * such script run, and its files cannot be deleted through aria2 at all.
   */
  async remove(
    ids: string[],
    deleteFiles: boolean,
    guard?: DownloadWriteGuard
  ): Promise<void> {
    const known = await this.knownGids(ids, guard);
    if (deleteFiles) {
      const finished = [...known].filter(([, status]) => STOPPED.has(status));
      if (finished.length > 0)
        throw new ProviderError(
          "UNKNOWN",
          "aria2 cannot delete the files of a finished download; remove only the task (deleteFiles: false)"
        );
    }
    for (const [gid, status] of known) {
      if (guard && known.size > 1) await this.checkTarget(gid, guard);
      if (!STOPPED.has(status) && (!guard || deleteFiles)) {
        guard?.();
        await this.rpc("aria2.forceRemove", [gid]);
      }
      // A running download becomes "removed" in the stopped list; forget that record as well.
      guard?.();
      await this.rpc("aria2.removeDownloadResult", [gid]);
    }
  }

  async list(input: DownloadListInput): Promise<DownloadItem[]> {
    const limit = Math.min(Math.max(input.limit ?? 30, 1), 100);
    const pages = await Promise.all([
      this.rpc("aria2.tellActive", [KEYS]),
      this.rpc("aria2.tellWaiting", [0, ARIA2_INSPECTION_WINDOW.waiting, KEYS]),
      // A negative offset counts from the most recently stopped, and lists them newest first.
      this.rpc("aria2.tellStopped", [
        -1,
        input.inspection ? ARIA2_INSPECTION_WINDOW.recentStopped : limit,
        KEYS,
      ]),
    ]);
    const wanted = (
      {
        downloading: "downloading",
        completed: "completed",
        paused: "paused",
        errored: "error",
      } as Record<string, string>
    )[input.filter ?? ""];
    const items: DownloadItem[] = [];
    for (const page of pages) {
      if (!Array.isArray(page)) {
        if (input.inspection)
          throw new ProviderError(
            "CONTRACT_DRIFT",
            "aria2 returned an invalid task list"
          );
        continue;
      }
      for (const row of page) {
        const item = row && typeof row === "object" ? toItem(row) : undefined;
        if (input.inspection && (!item || !KNOWN.has(row.status)))
          throw new ProviderError(
            "CONTRACT_DRIFT",
            "aria2 returned an invalid task"
          );
        // A completed magnet metadata transfer points at the actual download.
        if (
          input.inspection &&
          row.status === "complete" &&
          Array.isArray(row.followedBy) &&
          row.followedBy.length
        )
          continue;
        if (item && (!wanted || item.phase === wanted)) items.push(item);
      }
    }
    if (input.inspection && input.onInspectionWindow) {
      const [active, waiting, recentStopped] = pages;
      if (
        Array.isArray(active) &&
        Array.isArray(waiting) &&
        Array.isArray(recentStopped)
      )
        input.onInspectionWindow({
          ...ARIA2_INSPECTION_WINDOW,
          observed: {
            active: active.length,
            waiting: waiting.length,
            recentStopped: recentStopped.length,
          },
        });
    }
    return input.inspection ? items : items.slice(0, limit);
  }

  async get(id: string): Promise<DownloadItem | undefined> {
    if (!DIRECT_ID.test(id.trim()))
      throw new ProviderError("UNKNOWN", "Invalid aria2 id");
    const row = await this.status(id.trim().toLowerCase(), KEYS);
    return row ? toItem(row) : undefined;
  }
}

const number = (value: unknown) => {
  const parsed = typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
};
const text = (value: unknown, max = 500) =>
  typeof value === "string" && value ? value.slice(0, max) : undefined;

function toItem(row: Row): DownloadItem | undefined {
  if (typeof row.gid !== "string" || !DIRECT_ID.test(row.gid)) return undefined;
  const status = typeof row.status === "string" ? row.status : "";
  const described = describeDirect(status);
  const total = number(row.totalLength) ?? 0;
  const done = number(row.completedLength) ?? 0;
  const speed = number(row.downloadSpeed);
  const progress =
    total > 0 ? Math.min(1, done / total) : status === "complete" ? 1 : 0;
  const files = Array.isArray(row.files) ? (row.files as Row[]) : [];
  const firstPath = text(files[0]?.path, 1000);
  const torrentName = text(
    ((row.bittorrent as Row | undefined)?.info as Row | undefined)?.name,
    500
  );
  const dir = text(row.dir, 1000);
  return {
    hash: row.gid.toLowerCase(),
    id: row.gid.toLowerCase(),
    engine: DIRECT_ENGINE,
    ...described,
    name: torrentName ?? firstPath?.split("/").filter(Boolean).pop() ?? row.gid,
    // Every aria2 phase is also a DownloadState, so the older field cannot drift from the phase.
    state: described.phase,
    progress,
    sizeBytes: total > 0 ? total : undefined,
    downloadSpeedBytes: speed,
    etaSeconds:
      status === "active" && speed && speed > 0 && total > done
        ? Math.ceil((total - done) / speed)
        : undefined,
    savePath: dir,
    contentPath: torrentName && dir ? `${dir}/${torrentName}` : firstPath,
    message: status === "error" ? text(row.errorMessage, 300) : undefined,
  };
}

export function createAria2DownloadProviderFromEnv(
  env: Record<string, string | undefined> = process.env
): Aria2DownloadProvider | undefined {
  const baseUrl = env.THEBE_ARIA2_URL?.trim();
  return baseUrl
    ? new Aria2DownloadProvider({
        baseUrl,
        secret: env.THEBE_ARIA2_SECRET?.trim() || undefined,
      })
    : undefined;
}

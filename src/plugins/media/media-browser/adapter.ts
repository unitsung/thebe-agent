import { ProviderError } from "../../../agent/capabilities/containers.ts";
import {
  LibraryConnectionError,
  mapMediaItemDetail,
  mapMediaItems,
  mapMediaLibraries,
  mapMediaSearch,
  summarizeSeason,
  mapMediaSessions,
  mediaItemPathSegment,
  mediaLibrarySearchQuery,
  type MediaItem,
  type MediaItemDetail,
  type MediaLibrary,
  type MediaLibraryProvider,
  type MediaSearchPage,
  type MediaSearchQuery,
  type MediaSession,
} from "../../../agent/capabilities/media.ts";
import { probeVideo } from "./stream-probe.ts";
import { inspectSidecars } from "./subtitle-probe.ts";

/**
 * Emby and Jellyfin speak the same MediaBrowser REST API: the same Views, Items/Latest, Sessions and Items
 * calls with the same JSON. They differ only in the path prefix and in how the key is sent, so there is one
 * adapter and these two rows.
 */
export const MEDIA_BROWSER_FLAVORS = {
  emby: {
    label: "Emby",
    /** Official REST: http[s]://host:port/emby/{apipath}. */
    pathPrefix: "/emby",
    authHeaders: (apiKey: string) => ({ "X-Emby-Token": apiKey }),
  },
  jellyfin: {
    label: "Jellyfin",
    /** No /emby prefix (removed in 12.0). */
    pathPrefix: "",
    authHeaders: (apiKey: string) => ({
      Authorization: `MediaBrowser Token="${apiKey}"`,
    }),
  },
} as const;

export type MediaBrowserFlavor = keyof typeof MEDIA_BROWSER_FLAVORS;

export type MediaBrowserAdapterOptions = {
  baseUrl: string;
  apiKey: string;
  userId: string;
  streamPort?: number;
  streamHosts?: readonly string[];
  fetch?: typeof fetch;
};

type Json = Record<string, unknown>;

// Fetch also rejects redirects and TLS errors. Only transport outages permit recovery.
function connectionFailed(error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined;
  if (!(cause instanceof Error) || !("code" in cause)) return false;
  return (
    typeof cause.code === "string" &&
    [
      "ECONNREFUSED",
      "ECONNRESET",
      "ETIMEDOUT",
      "ENETUNREACH",
      "EHOSTUNREACH",
      "EAI_AGAIN",
      "ENOTFOUND",
      "UND_ERR_CONNECT_TIMEOUT",
    ].includes(cause.code)
  );
}

/** The server's own address, without a trailing slash or an API suffix someone pasted along with it. */
function cleanBaseUrl(raw: string): string {
  let value = raw.trim().replace(/\/+$/, "");
  for (const suffix of ["/api/v2.0", "/api/v2", "/api"]) {
    if (value.toLowerCase().endsWith(suffix)) {
      value = value.slice(0, -suffix.length);
      break;
    }
  }
  return value.replace(/\/+$/, "");
}

export class MediaBrowserAdapter implements MediaLibraryProvider {
  private readonly flavor: (typeof MEDIA_BROWSER_FLAVORS)[MediaBrowserFlavor];
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly userId: string;
  private readonly streamBase: string;
  private readonly streamHosts: ReadonlySet<string>;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly flavorId: MediaBrowserFlavor,
    options: MediaBrowserAdapterOptions
  ) {
    this.flavor = MEDIA_BROWSER_FLAVORS[flavorId];
    this.baseUrl = cleanBaseUrl(options.baseUrl);
    this.apiKey = options.apiKey;
    this.userId = options.userId;
    const stream = new URL(this.baseUrl);
    if (options.streamPort !== undefined)
      stream.port = String(options.streamPort);
    this.streamBase = stream.toString().replace(/\/+$/, "");
    this.streamHosts = new Set(
      options.streamHosts?.map((host) => host.toLowerCase())
    );
    this.fetchImpl = options.fetch ?? fetch;
  }

  async listLibraries(): Promise<MediaLibrary[]> {
    const body = await this.requestJson(`/Users/${this.userId}/Views`);
    if (!Array.isArray(body) && !Array.isArray(body.Items))
      throw new ProviderError("CONTRACT_DRIFT", "Invalid library response");
    return mapMediaLibraries(body);
  }

  async listRecent(): Promise<MediaItem[]> {
    const body = await this.requestJson(
      `/Users/${this.userId}/Items/Latest?Limit=20`
    );
    if (!Array.isArray(body) && !Array.isArray(body.Items))
      throw new ProviderError("CONTRACT_DRIFT", "Invalid recent response");
    return mapMediaItems(body);
  }

  async listSessions(): Promise<MediaSession[]> {
    const body = await this.requestJson("/Sessions");
    return mapMediaSessions(body);
  }

  async searchItems(
    query: MediaSearchQuery,
    signal?: AbortSignal
  ): Promise<MediaSearchPage> {
    const body = await this.requestJson(
      `/Users/${this.userId}/Items?${mediaLibrarySearchQuery(query, this.flavorId)}`,
      signal
    );
    return mapMediaSearch(body);
  }

  async getItem(id: string): Promise<MediaItemDetail | undefined> {
    try {
      const body = await this.requestJson(
        `/Users/${this.userId}/Items/${mediaItemPathSegment(id)}`
      );
      return mapMediaItemDetail(body);
    } catch (error) {
      if (error instanceof ProviderError && error.code === "NOT_FOUND")
        return undefined;
      throw error;
    }
  }

  async inspectMovie(id: string) {
    if (this.flavorId !== "emby") return;
    const data = await this.requestJson(
      `/Users/${this.userId}/Items/${mediaItemPathSegment(id)}?Fields=MediaSources,ProviderIds`
    );
    if (
      Array.isArray(data) ||
      data.Id !== id ||
      data.IsMissing === true ||
      data.LocationType === "Virtual" ||
      (data.Type !== "Movie" && data.Type !== "Video")
    )
      return;
    const item = mapMediaItemDetail(data);
    if (!item) return;
    const sources = data.MediaSources;
    // Movie cards open the default source. A probe of one version cannot
    // establish which one the client will use when several are available.
    if (
      !Array.isArray(sources) ||
      sources.length !== 1 ||
      typeof sources[0]?.Id !== "string" ||
      !/^[\w.:-]{1,256}$/.test(sources[0].Id)
    )
      return { ...item, stream: "unconfirmed" };
    const stream = await this.probeSource(
      id,
      sources[0].Id,
      sources[0].Size,
      AbortSignal.timeout(12000)
    );
    return { ...item, stream };
  }

  private probeSource(
    itemId: string,
    sourceId: string,
    size: unknown,
    signal: AbortSignal
  ) {
    return probeVideo({
      fetchImpl: this.fetchImpl,
      url: `${this.streamBase}${this.flavor.pathPrefix}/Videos/${mediaItemPathSegment(itemId)}/stream`,
      sourceId,
      size,
      streamHosts: this.streamHosts,
      headers: this.flavor.authHeaders(this.apiKey),
      signal,
    });
  }

  async inspectSeason(
    id: string,
    season: number,
    episode?: number,
    verifyStream = false,
    subtitles?: { sourceId?: string; compareTiming?: boolean }
  ) {
    const path = `/Shows/${mediaItemPathSegment(id)}/Episodes?UserId=${encodeURIComponent(this.userId)}&Season=${season}&Fields=MediaSources,MediaStreams&Limit=500`;
    const report = summarizeSeason(
      await this.requestJson(path),
      season,
      episode
    );
    if (
      this.flavorId !== "emby" ||
      episode === undefined ||
      report.partial ||
      !report.listed
    )
      return report;
    if (!report.itemId) return { ...report, partial: true };

    // Emby's season listing can omit alternate sources even with Fields=MediaSources.
    const detail = await this.requestJson(
      `/Users/${encodeURIComponent(this.userId)}/Items/${mediaItemPathSegment(report.itemId)}?Fields=MediaSources,MediaStreams`
    );
    if (
      Array.isArray(detail) ||
      detail.Type !== "Episode" ||
      detail.Id !== report.itemId ||
      typeof detail.SeriesId !== "string" ||
      !(await this.sameSeries(id, detail.SeriesId))
    )
      return { ...report, partial: true };
    const verified = summarizeSeason(
      { Items: [detail], TotalRecordCount: 1 },
      season,
      episode
    );
    if (!verified.listed || verified.partial || !verified.versionCount)
      return { ...report, partial: true };
    const versions = verified.versions ?? [];
    const result = {
      ...report,
      versions,
      versionCount: verified.versionCount,
    };
    if (
      (!verifyStream && !subtitles) ||
      versions.length !== verified.versionCount
    )
      return result;
    const sources = detail.MediaSources;
    const ids = new Set(versions.map((v) => v.sourceId));
    if (!Array.isArray(sources) || ids.size !== versions.length || ids.has(""))
      return { ...result, partial: true };
    const signal = AbortSignal.timeout(12_000);
    const target =
      subtitles?.sourceId === undefined
        ? versions.length === 1
          ? 0
          : -1
        : versions.findIndex((v) => v.sourceId === subtitles.sourceId);
    const selected = versions[target];
    const sidecars =
      subtitles &&
      selected &&
      /^[A-Za-z0-9_-]+$/.test(selected.sourceId) &&
      /^[0-9]+$/.test(report.itemId)
        ? await inspectSidecars({
            fetchImpl: this.fetchImpl,
            headers: this.flavor.authHeaders(this.apiKey),
            url:
              this.baseUrl +
              this.flavor.pathPrefix +
              "/Videos/" +
              report.itemId +
              "/" +
              selected.sourceId +
              "/Subtitles",
            sourceId: selected.sourceId,
            durationTicks:
              sources[target]?.RunTimeTicks ??
              (versions.length === 1 ? detail.RunTimeTicks : undefined),
            tracks: selected.subtitles,
            compareTiming: subtitles.compareTiming,
            signal,
          })
        : undefined;
    if (!verifyStream) return { ...result, sidecars };
    // Waiting for Emby to extract an embedded track can exhaust the subtitle budget.
    const streamSignal = subtitles?.compareTiming
      ? AbortSignal.timeout(12_000)
      : signal;
    const checked = [];
    for (const [index, version] of versions.entries()) {
      const stream = await this.probeSource(
        report.itemId,
        version.sourceId,
        sources[index]?.Size,
        streamSignal
      );
      checked.push({ ...version, stream });
    }
    return { ...result, versions: checked, ...(sidecars ? { sidecars } : {}) };
  }

  private async sameSeries(
    requested: string,
    actual: string
  ): Promise<boolean> {
    if (requested === actual) return true;
    if (!/^\d+$/.test(actual)) return false;
    // A merged Emby season can reference episodes from a second library.
    const read = async (id: string) =>
      mapMediaItemDetail(
        await this.requestJson(
          `/Users/${encodeURIComponent(this.userId)}/Items/${mediaItemPathSegment(id)}?Fields=ProviderIds`
        )
      );
    const [a, b] = await Promise.all([read(requested), read(actual)]);
    if (
      a?.id !== requested ||
      b?.id !== actual ||
      a.type !== "Series" ||
      b.type !== "Series" ||
      a.title !== b.title ||
      (a.year && b.year && a.year !== b.year)
    )
      return false;
    let matched = false;
    for (const key of ["Tmdb", "Tvdb", "Imdb"]) {
      const left = a.providerIds?.[key];
      const right = b.providerIds?.[key];
      if (!left || !right) continue;
      if (left !== right) return false;
      if (key === "Imdb" ? /^tt\d+$/.test(left) : /^[1-9]\d*$/.test(left))
        matched = true;
    }
    return matched;
  }

  private async requestJson(
    path: string,
    signal?: AbortSignal
  ): Promise<Json | unknown[]> {
    const { label, pathPrefix, authHeaders } = this.flavor;
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${pathPrefix}${path}`, {
        method: "GET",
        redirect: "error",
        signal,
        headers: { Accept: "application/json", ...authHeaders(this.apiKey) },
      });
    } catch (cause) {
      if (
        connectionFailed(cause) ||
        (signal?.aborted && signal.reason?.name === "TimeoutError")
      )
        throw new LibraryConnectionError(`${label} is unreachable`, cause);
      throw new ProviderError("UNREACHABLE", `${label} is unreachable`, cause);
    }
    if (!response.ok) {
      throw new ProviderError(
        response.status === 401 || response.status === 403
          ? "UNAUTHORIZED"
          : response.status === 404
            ? "NOT_FOUND"
            : "UNKNOWN",
        `${label} HTTP ${response.status}`
      );
    }
    return (await response.json()) as Json | unknown[];
  }
}

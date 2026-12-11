export type ArrServiceKind = "radarr" | "sonarr" | "seerr";

export type ArrSearchItem = {
  id: number;
  title: string;
  year?: number;
  mediaType: "movie" | "tv";
  overview?: string;
  posterUrl?: string;
  tmdbId?: number;
  tvdbId?: number;
  inLibrary?: boolean;
  raw?: unknown;
};

export type ArrOptions = {
  rootFolders: Array<{ id: number; path: string }>;
  qualityProfiles: Array<{ id: number; name: string }>;
};

export class ArrAdapter {
  private readonly kind: ArrServiceKind;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    kind: ArrServiceKind;
    baseUrl: string;
    apiKey?: string;
    fetch?: typeof fetch;
  }) {
    this.kind = options.kind;
    this.baseUrl = options.baseUrl.trim().replace(/\/+$/, "");
    this.apiKey = options.apiKey?.trim() ?? "";
    this.fetchImpl = options.fetch ?? fetch;
  }

  private async request<T>(
    path: string,
    init: { method?: string; body?: unknown } = {}
  ): Promise<T> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: init.method ?? "GET",
      headers: {
        ...(this.apiKey ? { "X-Api-Key": this.apiKey } : {}),
        accept: "application/json",
        ...(init.body !== undefined
          ? { "content-type": "application/json" }
          : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(25_000),
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error(`${this.kind} rejected API key`);
    }
    if (!res.ok) {
      throw new Error(`${this.kind} HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  }

  async search(query: string): Promise<ArrSearchItem[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    if (this.kind === "radarr") {
      const rows = await this.request<Array<Record<string, unknown>>>(
        `/api/v3/movie/lookup?term=${encodeURIComponent(trimmed)}`
      );
      return (Array.isArray(rows) ? rows : []).slice(0, 25).map((r) => ({
        id: Number(r.tmdbId ?? r.id ?? 0),
        title: String(r.title ?? ""),
        ...(typeof r.year === "number" ? { year: r.year } : {}),
        mediaType: "movie" as const,
        ...(typeof r.overview === "string" ? { overview: r.overview } : {}),
        ...(typeof r.remotePoster === "string"
          ? { posterUrl: r.remotePoster }
          : {}),
        ...(typeof r.tmdbId === "number" ? { tmdbId: r.tmdbId } : {}),
        inLibrary: Boolean(r.id && Number(r.id) > 0),
        raw: r,
      }));
    }
    if (this.kind === "sonarr") {
      const rows = await this.request<Array<Record<string, unknown>>>(
        `/api/v3/series/lookup?term=${encodeURIComponent(trimmed)}`
      );
      return (Array.isArray(rows) ? rows : []).slice(0, 25).map((r) => ({
        id: Number(r.tvdbId ?? r.id ?? 0),
        title: String(r.title ?? ""),
        ...(typeof r.year === "number" ? { year: r.year } : {}),
        mediaType: "tv" as const,
        ...(typeof r.overview === "string" ? { overview: r.overview } : {}),
        ...(typeof r.remotePoster === "string"
          ? { posterUrl: r.remotePoster }
          : {}),
        ...(typeof r.tvdbId === "number" ? { tvdbId: r.tvdbId } : {}),
        inLibrary: Boolean(r.id && Number(r.id) > 0),
        raw: r,
      }));
    }

    const payload = await this.request<{
      results?: Array<Record<string, unknown>>;
    }>(`/api/v1/search?query=${encodeURIComponent(trimmed)}&page=1`);
    const results = Array.isArray(payload?.results) ? payload.results : [];
    return results
      .filter((r) => r.mediaType === "movie" || r.mediaType === "tv")
      .slice(0, 25)
      .map((r) => {
        const mediaInfo = r.mediaInfo as { status?: number } | undefined;
        return {
          id: Number(r.id ?? 0),
          title: String(r.title ?? r.name ?? ""),
          mediaType: (r.mediaType === "tv" ? "tv" : "movie") as "movie" | "tv",
          ...(typeof r.overview === "string" ? { overview: r.overview } : {}),
          tmdbId: Number(r.id ?? 0),
          inLibrary: Boolean(mediaInfo?.status && mediaInfo.status >= 3),
        };
      });
  }

  async options(): Promise<ArrOptions> {
    if (this.kind === "seerr") {
      return { rootFolders: [], qualityProfiles: [] };
    }
    const [roots, profiles] = await Promise.all([
      this.request<Array<Record<string, unknown>>>("/api/v3/rootfolder"),
      this.request<Array<Record<string, unknown>>>("/api/v3/qualityprofile"),
    ]);
    return {
      rootFolders: (Array.isArray(roots) ? roots : []).map((r) => ({
        id: Number(r.id ?? 0),
        path: String(r.path ?? ""),
      })),
      qualityProfiles: (Array.isArray(profiles) ? profiles : []).map((p) => ({
        id: Number(p.id ?? 0),
        name: String(p.name ?? ""),
      })),
    };
  }

  async submitRequest(input: {
    mediaType: "movie" | "tv";
    item: Record<string, unknown>;
    rootFolderPath?: string;
    qualityProfileId?: number;
  }): Promise<unknown> {
    if (this.kind === "seerr") {
      const mediaId = Number(input.item.tmdbId ?? input.item.id ?? 0);
      if (!mediaId) throw new Error("mediaId is required for Seerr request");
      return this.request("/api/v1/request", {
        method: "POST",
        body: {
          mediaType: input.mediaType,
          mediaId,
          ...(input.mediaType === "tv" ? { seasons: "all" } : {}),
        },
      });
    }
    if (!input.rootFolderPath || !input.qualityProfileId) {
      throw new Error("rootFolderPath and qualityProfileId are required");
    }
    if (this.kind === "radarr") {
      return this.request("/api/v3/movie", {
        method: "POST",
        body: {
          ...input.item,
          qualityProfileId: input.qualityProfileId,
          rootFolderPath: input.rootFolderPath,
          monitored: true,
          addOptions: { searchForMovie: true },
        },
      });
    }
    return this.request("/api/v3/series", {
      method: "POST",
      body: {
        ...input.item,
        qualityProfileId: input.qualityProfileId,
        rootFolderPath: input.rootFolderPath,
        monitored: true,
        seasonFolder: true,
        addOptions: { searchForMissingEpisodes: true },
      },
    });
  }
}

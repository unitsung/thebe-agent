/**
 * 巡影 (Mediary Scout) client. Search, detail and posters are its Web API,
 * which asks for a session once the instance has an access password. Library
 * and acquisition are its Agent API with the MEDIA_TRACK_AGENT_TOKEN bearer.
 */

export type MediaryTitle = {
  tmdbId: number;
  type: "movie" | "tv";
  title: string;
  year?: number;
  overview: string;
  /** TMDB file name only, served through the poster route. */
  poster: string | null;
  inLibrary: boolean;
  /** Why it cannot be ordered, or how far the library has it. */
  status: string;
  orderable: boolean;
  seasons: number[];
};

export const MEDIARY_POSTER_SIZES = ["w342", "w500"] as const;
const POSTER_FILE = /^[A-Za-z0-9_-]{1,120}\.(?:jpg|jpeg|png|webp)$/i;
const POSTER_LOOKUPS = 60;

export class MediaryError extends Error {
  constructor(
    message: string,
    readonly status = 502
  ) {
    super(message);
    this.name = "MediaryError";
  }
}

// Adapters are rebuilt per request, so sessions and poster names live here.
const sessions = new Map<string, string>();
const posters = new Map<string, string | null>();

type Row = Record<string, unknown>;
const row = (value: unknown): Row =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Row)
    : {};
const rows = (value: unknown): Row[] =>
  Array.isArray(value) ? value.map(row) : [];
const text = (value: unknown) =>
  typeof value === "string" ? value.slice(0, 1000) : "";
const positive = (value: unknown) =>
  Number.isSafeInteger(Number(value)) && Number(value) > 0
    ? Number(value)
    : undefined;

export function posterFile(value: unknown): string | null {
  const file = text(value).replace(/^\//, "");
  return POSTER_FILE.test(file) ? file : null;
}

export class MediaryAdapter {
  private readonly base: string;
  private readonly token?: string;
  private readonly password?: string;
  private readonly fetch: typeof fetch;

  constructor(options: {
    baseUrl: string;
    token?: string;
    password?: string;
    fetch?: typeof fetch;
  }) {
    this.base = options.baseUrl.replace(/\/+$/, "");
    this.token = options.token;
    this.password = options.password;
    this.fetch = options.fetch ?? fetch;
  }

  private send(path: string, init: RequestInit = {}) {
    return this.fetch(this.base + path, {
      redirect: "manual",
      signal: AbortSignal.timeout(30000),
      ...init,
    });
  }

  private async login(): Promise<string> {
    if (!this.password) {
      throw new MediaryError("巡影要求访问密码，请在服务连接中填写", 401);
    }
    const response = await this.send("/api/auth/login", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: new URL(this.base).origin,
      },
      body: JSON.stringify({ password: this.password, remember: false }),
    });
    const cookie = response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    if (!response.ok || !cookie) {
      throw new MediaryError("巡影访问密码未通过", 401);
    }
    sessions.set(this.base + "\n" + this.password, cookie);
    return cookie;
  }

  /** A Web API read, signing in only when 巡影 asks for it. */
  private async web(path: string): Promise<Response> {
    const key = this.base + "\n" + this.password;
    const attempt = (cookie?: string) =>
      this.send(path, { headers: cookie ? { cookie } : {} });
    let response = await attempt(sessions.get(key));
    if (response.status === 401 || isRedirect(response.status)) {
      sessions.delete(key);
      response = await attempt(await this.login());
    }
    if (!response.ok) {
      throw new MediaryError(`巡影返回 HTTP ${response.status}`);
    }
    return response;
  }

  private async agent(path: string, body?: unknown): Promise<Row> {
    if (!this.token) {
      throw new MediaryError("请在服务连接中填写巡影的代理令牌", 401);
    }
    const response = await this.send("/api/agent/" + path, {
      method: body ? "POST" : "GET",
      headers: {
        authorization: "Bearer " + this.token,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = row(await response.json().catch(() => null));
    if (response.status === 401) {
      throw new MediaryError("巡影代理令牌未通过", 401);
    }
    if (response.status === 404 && !data.status) {
      throw new MediaryError("巡影未开启代理接口（MEDIA_TRACK_AGENT_TOKEN）");
    }
    if (!response.ok) {
      throw new MediaryError(
        text(data.message) ||
          text(data.error) ||
          `巡影返回 HTTP ${response.status}`,
        response.status === 409 ? 409 : 502
      );
    }
    return data;
  }

  async search(query: string): Promise<{
    items: MediaryTitle[];
    warning: string;
  }> {
    const data = row(
      await (
        await this.web("/api/search?q=" + encodeURIComponent(query))
      ).json()
    );
    const items = rows(data.external).flatMap((item): MediaryTitle[] => {
      const tmdbId = positive(item.tmdbId);
      const title = text(item.title);
      if (!tmdbId || !title) return [];
      const inLibrary = item.inLibrary === true;
      return [
        {
          tmdbId,
          type: item.mediaType === "movie" ? "movie" : "tv",
          title,
          year: positive(item.year),
          overview: text(item.overview),
          poster: posterFile(item.posterPath),
          inLibrary,
          status: inLibrary
            ? "已在库"
            : item.acquiring === true
              ? "获取中"
              : item.actionDisabled === true
                ? text(item.actionLabel)
                : "",
          orderable:
            !inLibrary &&
            item.acquiring !== true &&
            item.actionDisabled !== true,
          seasons: Array.isArray(item.seasonNumbers)
            ? item.seasonNumbers.flatMap((n) => positive(n) ?? [])
            : [],
        },
      ];
    });
    return { items, warning: text(data.providerError) };
  }

  /** Tracked works, one card per title. */
  async library(): Promise<{ items: MediaryTitle[] }> {
    const data = await this.agent("library");
    const works = new Map<
      string,
      MediaryTitle & { obtained: number; missing: number }
    >();
    for (const item of rows(data.items)) {
      const tmdbId = positive(item.tmdbId);
      const title = text(item.title);
      if (!tmdbId || !title) continue;
      const type = item.type === "movie" ? "movie" : "tv";
      const key = type + ":" + tmdbId;
      const work = works.get(key) ?? {
        tmdbId,
        type,
        title,
        year: positive(item.year),
        overview: "",
        poster: null,
        inLibrary: true,
        status: "",
        orderable: false,
        seasons: [],
        obtained: 0,
        missing: 0,
      };
      const season = positive(item.seasonNumber);
      if (type === "tv" && season) work.seasons.push(season);
      work.obtained += Number(item.obtainedCount) || 0;
      work.missing += Array.isArray(item.missingAired)
        ? item.missingAired.length
        : 0;
      works.set(key, work);
    }
    const items = [...works.values()].map(
      ({ obtained, missing, ...work }): MediaryTitle => ({
        ...work,
        status: missing
          ? `缺 ${missing} 集`
          : work.type === "tv"
            ? `已收 ${obtained} 集`
            : obtained
              ? "已入库"
              : "等待资源",
      })
    );
    await this.fillPosters(items);
    return { items };
  }

  // The library listing carries no artwork, so read it from each title once.
  private async fillPosters(items: MediaryTitle[]): Promise<void> {
    const key = (item: MediaryTitle) =>
      this.base + "\n" + item.type + ":" + item.tmdbId;
    const queue = items
      .filter((item) => !posters.has(key(item)))
      .slice(0, POSTER_LOOKUPS);
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        try {
          const detail = row(
            await (
              await this.web(`/api/media/${item.tmdbId}?t=${item.type}`)
            ).json()
          );
          posters.set(key(item), posterFile(detail.posterPath));
        } catch {
          // A card without artwork is still usable; try again next time.
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    for (const item of items) item.poster = posters.get(key(item)) ?? null;
  }

  async poster(
    size: string,
    file: string
  ): Promise<{ data: ArrayBuffer; contentType: string }> {
    if (
      !(MEDIARY_POSTER_SIZES as readonly string[]).includes(size) ||
      posterFile(file) !== file
    ) {
      throw new MediaryError("Unknown poster", 404);
    }
    const response = await this.web(`/api/tmdb-image/${size}/${file}`);
    const contentType = response.headers.get("content-type") ?? "";
    if (!/^image\/(jpeg|png|webp)$/.test(contentType)) {
      throw new MediaryError("巡影未返回图片");
    }
    return { data: await response.arrayBuffer(), contentType };
  }

  async acquire(work: {
    tmdbId: number;
    type: "movie" | "tv";
    title: string;
    season?: number;
  }): Promise<{ status: string; message: string }> {
    const data = await this.agent("acquire", {
      query: work.title,
      tmdbId: work.tmdbId,
      type: work.type,
      ...(work.season ? { season: work.season } : {}),
    });
    return { status: text(data.status), message: text(data.message) };
  }
}

function isRedirect(status: number) {
  return status >= 300 && status < 400;
}

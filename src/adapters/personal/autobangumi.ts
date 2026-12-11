export type AutoBangumiStatus = {
  version?: string;
  status?: boolean;
};

export type AutoBangumiSubscription = {
  id: number;
  title: string;
  season?: number;
  groupName?: string;
  archived: boolean;
  posterLink?: string;
  rssLink?: string;
};

export type AutoBangumiFeed = {
  id: number;
  name: string;
  url: string;
  enabled: boolean;
  parser?: string;
};

export type AutoBangumiSearchResult = {
  title: string;
  rssLink: string;
  groupName?: string;
  subtitle?: string;
  raw?: unknown;
};

export class AutoBangumiAdapter {
  private readonly baseUrl: string;
  private readonly apiToken: string;
  private sessionCookie: string;
  private readonly username?: string;
  private readonly password?: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    baseUrl: string;
    token?: string;
    username?: string;
    password?: string;
    fetch?: typeof fetch;
  }) {
    this.baseUrl = options.baseUrl.trim().replace(/\/+$/, "");
    this.apiToken = options.token?.trim() ?? "";
    this.sessionCookie = "";
    this.username = options.username?.trim();
    this.password = options.password;
    this.fetchImpl = options.fetch ?? fetch;
  }

  private async login(): Promise<string> {
    if (!this.username || !this.password) {
      throw new Error("AutoBangumi token or username/password is required");
    }
    const body = new URLSearchParams({
      username: this.username,
      password: this.password,
    }).toString();
    const res = await this.fetchImpl(`${this.baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error("AutoBangumi rejected credentials");
    }
    if (!res.ok) {
      throw new Error(`AutoBangumi login failed (${res.status})`);
    }
    const setCookie = res.headers.get("set-cookie") ?? "";
    const match = setCookie.match(/(?:^|;\s*)token=([^;]+)/);
    const cookieToken = match?.[1]?.trim();
    if (!cookieToken) {
      throw new Error("AutoBangumi login did not return a session cookie");
    }
    this.sessionCookie = cookieToken;
    return cookieToken;
  }

  private async authHeaders(): Promise<Record<string, string>> {
    if (this.apiToken) {
      return { authorization: `Bearer ${this.apiToken}` };
    }
    const cookie = this.sessionCookie || (await this.login());
    return { cookie: `token=${cookie}` };
  }

  private async request(
    path: string,
    init: { method?: string; body?: unknown; timeoutMs?: number } = {},
    retry = true
  ): Promise<Response> {
    const headers = await this.authHeaders();
    const res = await this.fetchImpl(`${this.baseUrl}/api/v1${path}`, {
      method: init.method ?? "GET",
      headers: {
        ...headers,
        ...(init.body !== undefined
          ? { "content-type": "application/json" }
          : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
    });
    if (
      retry &&
      !this.apiToken &&
      (res.status === 401 || res.status === 403) &&
      this.username &&
      this.password
    ) {
      this.sessionCookie = "";
      return this.request(path, init, false);
    }
    if (!res.ok) {
      throw new Error(`AutoBangumi HTTP ${res.status}`);
    }
    return res;
  }

  async status(): Promise<AutoBangumiStatus> {
    const res = await this.request("/status");
    const json = (await res.json()) as { version?: string; status?: boolean };
    return {
      ...(json.version ? { version: json.version } : {}),
      ...(typeof json.status === "boolean" ? { status: json.status } : {}),
    };
  }

  async listBangumi(): Promise<AutoBangumiSubscription[]> {
    const res = await this.request("/bangumi/get/all");
    const rows = (await res.json()) as unknown;
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r): r is Record<string, unknown> =>
        Boolean(r && typeof r === "object")
      )
      .map((r) => ({
        id: Number(r.id ?? 0),
        title: String(r.official_title ?? r.title_raw ?? r.name ?? ""),
        ...(typeof r.season === "number" ? { season: r.season } : {}),
        ...(typeof r.group_name === "string"
          ? { groupName: r.group_name }
          : {}),
        archived: Boolean(r.deleted),
        ...(typeof r.poster_link === "string"
          ? { posterLink: r.poster_link }
          : {}),
        ...(typeof r.rss_link === "string" ? { rssLink: r.rss_link } : {}),
      }))
      .filter((item) => item.id > 0);
  }

  async listRss(): Promise<AutoBangumiFeed[]> {
    const res = await this.request("/rss");
    const rows = (await res.json()) as unknown;
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r): r is Record<string, unknown> =>
        Boolean(r && typeof r === "object")
      )
      .map((r) => ({
        id: Number(r.id ?? 0),
        name: String(r.name ?? ""),
        url: String(r.url ?? ""),
        enabled: r.enabled !== false,
        ...(typeof r.parser === "string" ? { parser: r.parser } : {}),
      }))
      .filter((item) => item.url.length > 0);
  }

  async addRss(input: {
    url: string;
    name?: string;
    parser?: string;
  }): Promise<{ ok: true }> {
    await this.request("/rss/add", {
      method: "POST",
      body: {
        url: input.url.trim(),
        name: input.name?.trim() || "",
        aggregate: false,
        parser: input.parser?.trim() || "mikan",
      },
    });
    return { ok: true };
  }

  async toggleBangumi(id: number, archived: boolean): Promise<{ ok: true }> {
    await this.request(`/bangumi/${archived ? "archive" : "unarchive"}/${id}`, {
      method: "PATCH",
    });
    return { ok: true };
  }

  async refreshAll(): Promise<{ ok: true }> {
    await this.request("/rss/refresh/all", {
      method: "POST",
      timeoutMs: 60_000,
    });
    return { ok: true };
  }

  async searchBangumi(
    keywords: string,
    site = "mikan",
    limit = 25
  ): Promise<AutoBangumiSearchResult[]> {
    const trimmed = keywords.trim();
    if (!trimmed) return [];
    const params = new URLSearchParams({ site, keywords: trimmed });
    const res = await this.request(`/search/bangumi?${params.toString()}`, {
      timeoutMs: 30_000,
    });
    const text = await res.text();
    const results: AutoBangumiSearchResult[] = [];
    for (const block of text.split(/\r?\n\r?\n/)) {
      const dataLine = block
        .split(/\r?\n/)
        .find((line) => line.startsWith("data:"));
      if (!dataLine) continue;
      const payloadRaw = dataLine.slice(5).trim();
      if (!payloadRaw) continue;
      try {
        const parsed = JSON.parse(payloadRaw) as Record<string, unknown>;
        const title = String(
          parsed.official_title ?? parsed.title_raw ?? parsed.title ?? ""
        ).trim();
        const rssLink = String(parsed.rss_link ?? "").trim();
        if (!title || !rssLink) continue;
        results.push({
          title,
          rssLink,
          ...(typeof parsed.group_name === "string"
            ? { groupName: parsed.group_name }
            : {}),
          ...(typeof parsed.subtitle === "string"
            ? { subtitle: parsed.subtitle }
            : {}),
          raw: parsed,
        });
        if (results.length >= limit) break;
      } catch {
        // skip non-JSON SSE heartbeat/event
      }
    }
    return results;
  }
}

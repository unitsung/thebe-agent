export type QMediaSyncAccount = {
  id: number;
  name: string;
  sourceType?: string;
};

export type QMediaSyncPath = {
  id: number;
  sourcePath: string;
  localPath: string;
  sourceType?: string;
  enableCron?: boolean;
};

export type QMediaSyncRun = {
  id: number;
  status?: string;
  createdAt?: string;
  finishedAt?: string;
  message?: string;
};

export class QMediaSyncAdapter {
  private readonly baseUrl: string;
  private token: string;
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
    this.token = options.token?.trim() ?? "";
    this.username = options.username?.trim();
    this.password = options.password;
    this.fetchImpl = options.fetch ?? fetch;
  }

  private async login(): Promise<string> {
    if (!this.username || !this.password) {
      throw new Error("QMediaSync token or username/password is required");
    }
    const res = await this.fetchImpl(`${this.baseUrl}/api/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        username: this.username,
        password: this.password,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error("QMediaSync rejected credentials");
    }
    if (!res.ok) {
      throw new Error(`QMediaSync login failed (${res.status})`);
    }
    const json = (await res.json()) as {
      code?: number;
      message?: string;
      data?: { token?: string };
      token?: string;
    };
    const jwt = (json.data?.token ?? json.token ?? "").trim();
    if (!jwt) {
      throw new Error(json.message || "QMediaSync login returned no token");
    }
    this.token = jwt;
    return jwt;
  }

  private async request(
    path: string,
    init: { method?: string; body?: unknown } = {},
    retry = true
  ): Promise<Record<string, unknown>> {
    const authToken = this.token || (await this.login());
    const res = await this.fetchImpl(`${this.baseUrl}/api${path}`, {
      method: init.method ?? "GET",
      headers: {
        authorization: `Bearer ${authToken}`,
        ...(init.body !== undefined
          ? { "content-type": "application/json" }
          : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    if (
      retry &&
      (res.status === 401 || res.status === 403) &&
      this.username &&
      this.password
    ) {
      this.token = "";
      return this.request(path, init, false);
    }
    if (!res.ok) {
      throw new Error(`QMediaSync HTTP ${res.status}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  async listAccounts(): Promise<QMediaSyncAccount[]> {
    const payload = await this.request("/account/list");
    const rows = extractList(payload.data);
    return rows.map((row) => ({
      id: Number(row.id ?? 0),
      name: String(row.name ?? row.username ?? row.id ?? ""),
      ...(row.source_type ? { sourceType: String(row.source_type) } : {}),
    }));
  }

  async listSyncPaths(): Promise<QMediaSyncPath[]> {
    const payload = await this.request("/sync/path-list?page=1&page_size=100");
    const rows = extractList(payload.data);
    return rows.map((row) => ({
      id: Number(row.id ?? 0),
      sourcePath: String(row.source_path ?? row.remote_path ?? ""),
      localPath: String(row.local_path ?? ""),
      ...(row.source_type ? { sourceType: String(row.source_type) } : {}),
      ...(typeof row.enable_cron === "boolean"
        ? { enableCron: row.enable_cron }
        : {}),
    }));
  }

  async recentRuns(limit = 20): Promise<QMediaSyncRun[]> {
    const payload = await this.request(
      `/sync/records?page=1&page_size=${Math.max(1, Math.min(50, limit))}`
    );
    const rows = extractList(payload.data);
    return rows.map((row) => ({
      id: Number(row.id ?? 0),
      ...(row.status ? { status: String(row.status) } : {}),
      ...(row.created_at ? { createdAt: String(row.created_at) } : {}),
      ...(row.finished_at ? { finishedAt: String(row.finished_at) } : {}),
      ...(row.message ? { message: String(row.message) } : {}),
    }));
  }

  async triggerSync(pathId: number): Promise<{ taskId?: number }> {
    const payload = await this.request("/sync/path/start", {
      method: "POST",
      body: { id: pathId },
    });
    if (
      payload.code !== undefined &&
      payload.code !== 200 &&
      payload.code !== 0
    ) {
      throw new Error(
        String(payload.message || "QMediaSync refused to start sync")
      );
    }
    const data = payload.data as { task_id?: number; id?: number } | undefined;
    const taskId = data?.task_id ?? data?.id;
    return typeof taskId === "number" ? { taskId } : {};
  }
}

function extractList(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) {
    return data.filter((r): r is Record<string, unknown> =>
      Boolean(r && typeof r === "object")
    );
  }
  if (data && typeof data === "object") {
    const rec = data as Record<string, unknown>;
    const inner = rec.list ?? rec.records ?? rec.items;
    if (Array.isArray(inner)) {
      return inner.filter((r): r is Record<string, unknown> =>
        Boolean(r && typeof r === "object")
      );
    }
  }
  return [];
}

export type QuarkAutoSaveTask = {
  taskname: string;
  shareurl: string;
  savepath: string;
  pattern?: string;
  replace?: string;
  runWeek?: number[];
  raw?: unknown;
};

export class QuarkAutoSaveAdapter {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: {
    baseUrl: string;
    token?: string;
    fetch?: typeof fetch;
  }) {
    this.baseUrl = options.baseUrl.trim().replace(/\/+$/, "");
    this.token = options.token?.trim() ?? "";
    this.fetchImpl = options.fetch ?? fetch;
  }

  private url(path: string): string {
    if (!this.token) return `${this.baseUrl}${path}`;
    const sep = path.includes("?") ? "&" : "?";
    return `${this.baseUrl}${path}${sep}token=${encodeURIComponent(this.token)}`;
  }

  async listTasks(): Promise<{ tasks: QuarkAutoSaveTask[]; crontab?: string }> {
    const res = await this.fetchImpl(this.url("/data"), {
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`Quark Auto Save HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      success?: boolean;
      message?: string;
      data?: {
        tasklist?: Array<Record<string, unknown>>;
        crontab?: string;
      };
      tasklist?: Array<Record<string, unknown>>;
      crontab?: string;
    };
    if (json.success === false) {
      throw new Error(json.message || "Quark Auto Save rejected token");
    }
    const rawList = json.data?.tasklist ?? json.tasklist ?? [];
    const tasks: QuarkAutoSaveTask[] = rawList
      .filter((r): r is Record<string, unknown> =>
        Boolean(r && typeof r === "object")
      )
      .map((r) => ({
        taskname: String(r.taskname ?? ""),
        shareurl: String(r.shareurl ?? ""),
        savepath: String(r.savepath ?? ""),
        ...(typeof r.pattern === "string" && r.pattern
          ? { pattern: r.pattern }
          : {}),
        ...(typeof r.replace === "string" && r.replace
          ? { replace: r.replace }
          : {}),
        ...(Array.isArray(r.run_week)
          ? { runWeek: r.run_week.map(Number).filter(Number.isFinite) }
          : {}),
        raw: r,
      }))
      .filter((t) => t.taskname || t.shareurl);
    return {
      tasks,
      ...(json.data?.crontab || json.crontab
        ? { crontab: json.data?.crontab ?? json.crontab }
        : {}),
    };
  }

  async addTask(input: {
    taskname: string;
    shareurl: string;
    savepath: string;
    pattern?: string;
    replace?: string;
    run_week?: number[];
  }): Promise<{ ok: true }> {
    const res = await this.fetchImpl(this.url("/api/add_task"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        taskname: input.taskname.trim(),
        shareurl: input.shareurl.trim(),
        savepath: input.savepath.trim(),
        ...(input.pattern?.trim() ? { pattern: input.pattern.trim() } : {}),
        ...(input.replace?.trim() ? { replace: input.replace.trim() } : {}),
        ...(input.run_week ? { run_week: input.run_week } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`Quark Auto Save HTTP ${res.status}`);
    }
    const json = (await res.json()) as { success?: boolean; message?: string };
    if (json.success === false) {
      throw new Error(json.message || "Failed to add Quark Auto Save task");
    }
    return { ok: true };
  }

  async runTasks(): Promise<{ ok: true; output: string }> {
    const res = await this.fetchImpl(this.url("/run_script_now"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tasklist: [] }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      throw new Error(`Quark Auto Save HTTP ${res.status}`);
    }
    const text = await res.text();
    return { ok: true, output: text.slice(0, 8000) };
  }
}

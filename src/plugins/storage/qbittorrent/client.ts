import { fetchWithTimeout } from "../../integrations/http-probe.ts";
import { ProviderError } from "../../../agent/capabilities/containers.ts";
import type { DownloadWriteGuard } from "../../../agent/capabilities/pipeline/interface.ts";

export type QBittorrentOptions = {
  baseUrl: string;
  username: string;
  password: string;
  fetch?: typeof fetch;
};

export function qbittorrentOptionsFromEnv(
  env: Record<string, string | undefined>
): QBittorrentOptions | undefined {
  const baseUrl = env.THEBE_QBITTORRENT_URL?.trim();
  const username = env.THEBE_QBITTORRENT_USERNAME?.trim();
  const password = env.THEBE_QBITTORRENT_PASSWORD;
  return baseUrl && username && password
    ? { baseUrl, username, password }
    : undefined;
}

export async function loginToQBittorrent(
  { baseUrl, username, password, fetch: fetchImpl = fetch }: QBittorrentOptions,
  purpose: "session" | "probe"
) {
  const body = new URLSearchParams({ username, password });
  const url = `${baseUrl}/api/v2/auth/login`;
  const response =
    purpose === "probe"
      ? await fetchWithTimeout(
          url,
          {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: body.toString(),
          },
          fetchImpl
        )
      : await fetchImpl(url, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
          headers: {
            Referer: `${baseUrl}/`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body,
        });
  const accepted = response.ok && (await response.text()).trim() === "Ok.";
  const cookie = response.headers
    .get("set-cookie")
    ?.match(/(?:^|[,;]\s*)(SID=[^;\s,]+)/)?.[1];
  return { status: response.status, ok: response.ok, accepted, cookie };
}

export class QBittorrentClient {
  private readonly options: QBittorrentOptions;
  private readonly fetchImpl: typeof fetch;
  private session?: Promise<string>;

  constructor(
    options: QBittorrentOptions,
    private readonly usage: "downloads" | "tasks"
  ) {
    this.fetchImpl = options.fetch ?? fetch;
    this.options = {
      ...options,
      baseUrl: options.baseUrl.trim().replace(/\/+$/, ""),
      fetch: this.fetchImpl,
    };
  }

  private async login(): Promise<string> {
    const result = await loginToQBittorrent(this.options, "session");
    if (result.accepted && result.cookie) return result.cookie;
    if (
      this.usage === "downloads" &&
      (result.status >= 500 || result.status === 429)
    )
      throw new ProviderError("UNREACHABLE", "qBittorrent login unavailable");
    throw new ProviderError("UNAUTHORIZED", "qBittorrent login failed");
  }

  async request(
    path: string,
    body?: URLSearchParams,
    guard?: DownloadWriteGuard,
    retry = true
  ): Promise<Response> {
    const session = (this.session ??= this.login().catch((error: unknown) => {
      this.session = undefined;
      throw error;
    }));
    const cookie = await session;
    const base = this.options.baseUrl;
    guard?.();
    const response = await this.fetchImpl(`${base}/api/v2/${path}`, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(this.usage === "downloads" ? 20_000 : 15_000),
      headers: {
        Referer: `${base}/`,
        Cookie: cookie,
        ...(body
          ? { "Content-Type": "application/x-www-form-urlencoded" }
          : {}),
      },
      body,
    });
    if ((response.status === 401 || response.status === 403) && retry) {
      if (this.session === session) this.session = undefined;
      // A guarded write requires a fresh authorization decision before another dispatch.
      if (!guard) return this.request(path, body, undefined, false);
    }
    if (!response.ok)
      throw new ProviderError(
        response.status === 403 ||
          (this.usage === "downloads" && response.status === 401)
          ? "UNAUTHORIZED"
          : "UNKNOWN",
        `qBittorrent request failed (${response.status})`
      );
    return response;
  }
}

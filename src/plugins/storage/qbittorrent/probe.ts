import {
  probeHttp,
  safeErrorMessage,
  type ProbeResult,
} from "../../integrations/http-probe.ts";
import type { PasswordServiceIntegration } from "../../integrations/connections.ts";
import { loginToQBittorrent } from "./client.ts";

export async function probeQBittorrent(
  cfg: PasswordServiceIntegration,
  fetchImpl: typeof fetch
): Promise<ProbeResult> {
  const service = "qbittorrent";
  const { baseUrl, username, password } = cfg;
  if (!username || !password)
    return probeHttp(service, `${baseUrl}/api/v2/app/version`, {}, fetchImpl);
  try {
    const login = await loginToQBittorrent(
      { baseUrl, username, password, fetch: fetchImpl },
      "probe"
    );
    if (!login.ok)
      return {
        ok: false,
        service,
        status: `http_${login.status}`,
        detail: `HTTP ${login.status} from qBittorrent login`,
      };
    if (!login.accepted)
      return {
        ok: false,
        service,
        status: "unauthorized",
        detail: "qBittorrent rejected credentials",
      };
    return {
      ok: true,
      service,
      status: "online",
      detail: "qBittorrent authenticated",
    };
  } catch (error) {
    return {
      ok: false,
      service,
      status: "offline",
      detail: safeErrorMessage(error),
    };
  }
}

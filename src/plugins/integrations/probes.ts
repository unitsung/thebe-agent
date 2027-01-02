import { z } from "zod";
import { probeQBittorrent } from "../storage/qbittorrent/probe.ts";
import type {
  IntegrationsConfigData,
  ServiceApiIntegration,
} from "./connections.ts";
import {
  probeHttp,
  fetchWithTimeout,
  safeErrorMessage,
  type ProbeResult,
} from "./http-probe.ts";

const ariaVersion = z.union([
  z.object({ error: z.object({ message: z.string().optional() }) }),
  z.object({
    result: z.object({ version: z.string().trim().min(1) }),
    error: z.null().optional(),
  }),
]);

const cloudSaverSession = z.object({
  success: z.boolean().optional(),
  message: z.string().nullish(),
  data: z.object({ token: z.string().nullish() }).nullish(),
});

export function probeServiceApi(
  service: string,
  api: ServiceApiIntegration,
  fetchImpl: typeof fetch
): Promise<ProbeResult> {
  const target =
    api.openapiURL ?? `${api.baseURL}${api.openapiPath ?? "/openapi.json"}`;
  return probeHttp(service, target, { headers: api.headers }, fetchImpl);
}

export async function probeConfiguredService(
  services: IntegrationsConfigData,
  service: keyof IntegrationsConfigData,
  fetchImpl: typeof fetch
): Promise<ProbeResult> {
  switch (service) {
    case "mediary": {
      const cfg = services.mediary;
      if (!cfg) return unconfigured(service);
      // With a token, check it against the Agent API; otherwise reachability.
      return probeHttp(
        service,
        `${cfg.baseUrl}${cfg.token ? "/api/agent/library" : "/api/health"}`,
        {
          headers: cfg.token
            ? { Authorization: `Bearer ${cfg.token}` }
            : undefined,
        },
        fetchImpl
      );
    }
    case "qbittorrent":
      return services.qbittorrent
        ? probeQBittorrent(services.qbittorrent, fetchImpl)
        : unconfigured(service);
    case "aria2": {
      const cfg = services.aria2;
      if (!cfg) return unconfigured(service);
      const endpoint = cfg.baseUrl.endsWith("/jsonrpc")
        ? cfg.baseUrl
        : `${cfg.baseUrl}/jsonrpc`;
      try {
        const res = await fetchWithTimeout(
          endpoint,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: "thebe-probe",
              method: "aria2.getVersion",
              params: cfg.secret ? [`token:${cfg.secret}`] : [],
            }),
          },
          fetchImpl
        );
        if (!res.ok) {
          return {
            ok: false,
            service,
            status: `http_${res.status}`,
            detail: `HTTP ${res.status} from aria2`,
          };
        }
        const parsed = ariaVersion.safeParse(
          await res.json().catch(() => null)
        );
        if (!parsed.success) {
          return {
            ok: false,
            service,
            status: "error",
            detail: "Invalid aria2 version response",
          };
        }
        const payload = parsed.data;
        if (payload.error) {
          return {
            ok: false,
            service,
            status: "error",
            detail: payload.error.message ?? "aria2 returned an error",
          };
        }
        return {
          ok: true,
          service,
          status: "online",
          detail: `aria2 ${payload.result.version}`,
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
    case "prowlarr": {
      const cfg = services.prowlarr;
      if (!cfg) return unconfigured(service);
      return probeHttp(
        service,
        `${cfg.baseUrl}/api/v1/system/status`,
        { headers: cfg.apiKey ? { "X-Api-Key": cfg.apiKey } : undefined },
        fetchImpl
      );
    }
    case "radarr":
    case "sonarr": {
      const cfg = services[service];
      if (!cfg) return unconfigured(service);
      return probeHttp(
        service,
        `${cfg.baseUrl}/api/v3/system/status`,
        { headers: cfg.apiKey ? { "X-Api-Key": cfg.apiKey } : undefined },
        fetchImpl
      );
    }
    case "seerr": {
      const cfg = services.seerr;
      if (!cfg) return unconfigured(service);
      return probeHttp(
        service,
        `${cfg.baseUrl}/api/v1/status`,
        { headers: cfg.apiKey ? { "X-Api-Key": cfg.apiKey } : undefined },
        fetchImpl
      );
    }
    case "proxmox": {
      const cfg = services.proxmox;
      if (!cfg) return unconfigured(service);
      const auth =
        cfg.tokenId && cfg.apiKey
          ? `PVEAPIToken=${cfg.tokenId}=${cfg.apiKey}`
          : cfg.apiKey
            ? `PVEAPIToken=${cfg.apiKey}`
            : undefined;
      return probeHttp(
        service,
        `${cfg.baseUrl}/api2/json/version`,
        { headers: auth ? { Authorization: auth } : undefined },
        fetchImpl
      );
    }
    case "portainer": {
      const cfg = services.portainer;
      if (!cfg) return unconfigured(service);
      return probeHttp(
        service,
        `${cfg.baseUrl}/api/system/status`,
        { headers: cfg.apiKey ? { "X-API-Key": cfg.apiKey } : undefined },
        fetchImpl
      );
    }
    case "beszel": {
      const cfg = services.beszel;
      if (!cfg) return unconfigured(service);
      return probeHttp(
        service,
        `${cfg.baseUrl}/api/health`,
        { headers: cfg.apiKey ? { Authorization: cfg.apiKey } : undefined },
        fetchImpl
      );
    }
    case "unifi": {
      const cfg = services.unifi;
      if (!cfg) return unconfigured(service);
      return probeHttp(
        service,
        `${cfg.baseUrl}/api/s/default/stat/health`,
        { headers: cfg.apiKey ? { "X-API-KEY": cfg.apiKey } : undefined },
        fetchImpl
      );
    }
    case "pihole": {
      const cfg = services.pihole;
      if (!cfg) return unconfigured(service);
      return probeHttp(
        service,
        `${cfg.baseUrl}/api/dns/blocking`,
        { headers: cfg.apiKey ? { "X-FTL-SID": cfg.apiKey } : undefined },
        fetchImpl
      );
    }
    case "adguard": {
      const cfg = services.adguard;
      if (!cfg) return unconfigured(service);
      const auth =
        cfg.username || cfg.password
          ? `Basic ${Buffer.from(`${cfg.username ?? ""}:${cfg.password ?? ""}`).toString("base64")}`
          : undefined;
      return probeHttp(
        service,
        `${cfg.baseUrl}/control/status`,
        { headers: auth ? { Authorization: auth } : undefined },
        fetchImpl
      );
    }
    case "cloudsaver": {
      const cfg = services.cloudsaver;
      if (!cfg) return unconfigured(service);
      const url = `${cfg.baseUrl}/api/douban/hot?type=${encodeURIComponent("全部")}&category=${encodeURIComponent("热门")}&api=movie&limit=1`;
      const canLogin = Boolean(cfg.username && cfg.password);
      let token = cfg.token?.trim() ?? "";
      if (!token && canLogin) {
        const login = await cloudSaverLogin(cfg, fetchImpl);
        if (!login.ok) {
          return {
            ok: false,
            service,
            status: login.status,
            detail: login.detail,
          };
        }
        token = login.token;
      }
      if (!token) {
        return {
          ok: false,
          service,
          status: "unauthorized",
          detail: "CloudSaver needs an access token or username/password",
        };
      }
      const probe = await probeHttp(
        service,
        url,
        { headers: { Authorization: `Bearer ${token}` } },
        fetchImpl
      );
      // A saved JWT may have expired; re-login once with the saved credentials,
      // matching how the CloudSaver adapter retries authenticated requests.
      if (probe.status !== "unauthorized" || !canLogin || !cfg.token) {
        return probe;
      }
      const login = await cloudSaverLogin(cfg, fetchImpl);
      if (!login.ok) {
        return {
          ok: false,
          service,
          status: login.status,
          detail: login.detail,
        };
      }
      return probeHttp(
        service,
        url,
        { headers: { Authorization: `Bearer ${login.token}` } },
        fetchImpl
      );
    }
    case "webSearch": {
      const cfg = services.webSearch;
      if (!cfg) return unconfigured(service);
      const base = cfg.endpoint.replace(/\/search$/, "");
      return probeHttp(
        service,
        `${base}/search?q=thebe&format=json`,
        {},
        fetchImpl
      );
    }
    case "sqmusic": {
      const cfg = services.sqmusic;
      if (!cfg) return unconfigured(service);
      return probeHttp(
        service,
        `${cfg.baseUrl}/api/set/getSearchType`,
        {},
        fetchImpl
      );
    }
    case "netease": {
      const cfg = services.netease;
      if (!cfg) return unconfigured(service);
      return probeHttp(service, `${cfg.baseUrl}/toplist`, {}, fetchImpl);
    }
    case "autobangumi": {
      const cfg = services.autobangumi;
      if (!cfg) return unconfigured(service);
      return probeHttp(
        service,
        `${cfg.baseUrl}/api/v1/status`,
        {
          headers: cfg.token
            ? { Authorization: `Bearer ${cfg.token}` }
            : undefined,
        },
        fetchImpl
      );
    }
    case "qmediasync": {
      const cfg = services.qmediasync;
      if (!cfg) return unconfigured(service);
      return probeHttp(
        service,
        `${cfg.baseUrl}/api/sync/path-list?page=1&page_size=1`,
        {
          headers: cfg.token
            ? { Authorization: `Bearer ${cfg.token}` }
            : undefined,
        },
        fetchImpl
      );
    }
    case "quarkAutoSave": {
      const cfg = services.quarkAutoSave;
      if (!cfg) return unconfigured(service);
      const suffix = cfg.token ? `?token=${encodeURIComponent(cfg.token)}` : "";
      return probeHttp(service, `${cfg.baseUrl}/data${suffix}`, {}, fetchImpl);
    }
    case "serviceApis": {
      const first = services.serviceApis?.[0];
      if (!first) return unconfigured(service);
      return probeServiceApi(service, first, fetchImpl);
    }
  }
}

function unconfigured(service: string) {
  return {
    ok: false,
    service,
    status: "unconfigured",
    detail: `${service} is not configured.`,
  };
}

type CloudSaverLoginResult =
  | { ok: true; token: string }
  | { ok: false; status: string; detail: string };

async function cloudSaverLogin(
  cfg: { baseUrl: string; username?: string; password?: string },
  fetchImpl: typeof fetch
): Promise<CloudSaverLoginResult> {
  if (!cfg.username || !cfg.password) {
    return {
      ok: false,
      status: "unauthorized",
      detail: "CloudSaver username/password are not configured",
    };
  }
  let response: Response;
  try {
    response = await fetchWithTimeout(
      `${cfg.baseUrl}/api/user/login`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          username: cfg.username,
          password: cfg.password,
        }),
      },
      fetchImpl
    );
  } catch (error) {
    return { ok: false, status: "offline", detail: safeErrorMessage(error) };
  }
  if (response.status === 401 || response.status === 403) {
    return {
      ok: false,
      status: "unauthorized",
      detail: "CloudSaver rejected the saved credentials",
    };
  }
  if (!response.ok) {
    return {
      ok: false,
      status: `http_${response.status}`,
      detail: `HTTP ${response.status} from CloudSaver login`,
    };
  }
  const parsed = cloudSaverSession.safeParse(
    await response.json().catch(() => null)
  );
  if (!parsed.success) {
    return {
      ok: false,
      status: "error",
      detail: "Invalid CloudSaver login response",
    };
  }
  const envelope = parsed.data;
  const token = envelope.data?.token?.trim() ?? "";
  if (envelope.success === false || !token) {
    return {
      ok: false,
      status: "unauthorized",
      detail: envelope.message || "CloudSaver rejected the saved credentials",
    };
  }
  return { ok: true, token };
}

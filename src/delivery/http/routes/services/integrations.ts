import {
  INTEGRATION_SERVICE_IDS,
  IntegrationsRevisionError,
  IntegrationsValidationError,
  integrationsConfigView,
  loadIntegrationsConfig,
  saveIntegrationsConfig,
  type IntegrationServiceId,
  type LoadedIntegrationsConfig,
} from "../../../../app/config/integrations-config.ts";
import { quiescedWrite, type ThebeHttpContext } from "../../context.ts";
import { json, PRODUCT_HTTP_PATH, readJson } from "../../http-helpers.ts";
import { invalidBody } from "../../protocol/parsing.ts";

const PROBE_TIMEOUT_MS = 5_000;

export async function handleIntegrationsRoutes(
  context: ThebeHttpContext,
  options: {
    configPath?: string;
    env?: Record<string, string | undefined>;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<Response | undefined> {
  const testPath = `${PRODUCT_HTTP_PATH.integrationsSettings}/test`;
  if (
    context.path !== PRODUCT_HTTP_PATH.integrationsSettings &&
    context.path !== testPath
  ) {
    return undefined;
  }

  const { request } = context;
  const configOpts = {
    ...(options.configPath ? { path: options.configPath } : {}),
    ...(options.env ? { env: options.env } : {}),
  };

  if (context.path === testPath) {
    if (request.method !== "POST") {
      return json({ ok: false, error: "method not allowed" }, 405);
    }
    const body = await readJson(request);
    const service = typeof body.service === "string" ? body.service.trim() : "";
    if (!service) {
      return invalidBody("service is required");
    }
    const loaded = loadIntegrationsConfig(configOpts);
    const probe = await probeIntegrationService(
      loaded,
      service,
      options.fetchImpl ?? fetch
    );
    return json(probe);
  }

  if (request.method === "GET") {
    return json(integrationsConfigView(configOpts));
  }

  if (request.method !== "PUT") {
    return json({ ok: false, error: "method not allowed" }, 405);
  }

  const blocked = quiescedWrite(context);
  if (blocked) return blocked;

  const body = await readJson(request);
  const revision =
    typeof body.revision === "string" ? body.revision : undefined;
  try {
    const view = saveIntegrationsConfig(body, {
      ...configOpts,
      ...(revision !== undefined ? { revision } : {}),
    });
    return json(view);
  } catch (error) {
    if (error instanceof IntegrationsRevisionError) {
      return json({ ok: false, code: error.code, error: error.message }, 409);
    }
    if (error instanceof IntegrationsValidationError) {
      return invalidBody(error.message);
    }
    throw error;
  }
}

export async function probeIntegrationService(
  loaded: LoadedIntegrationsConfig,
  service: string,
  fetchImpl: typeof fetch
): Promise<{
  ok: boolean;
  service: string;
  status: string;
  detail: string;
}> {
  const { services } = loaded;
  if (service.startsWith("serviceApis:")) {
    const apiId = service.slice("serviceApis:".length);
    const api = services.serviceApis?.find((entry) => entry.id === apiId);
    if (!api) {
      return {
        ok: false,
        service,
        status: "unconfigured",
        detail: `OpenAPI service '${apiId}' is not configured.`,
      };
    }
    const target =
      api.openapiURL ?? `${api.baseURL}${api.openapiPath ?? "/openapi.json"}`;
    return probeHttp(service, target, { headers: api.headers }, fetchImpl);
  }

  if (!(INTEGRATION_SERVICE_IDS as readonly string[]).includes(service)) {
    return {
      ok: false,
      service,
      status: "unknown",
      detail: `Unknown integration service: ${service}`,
    };
  }

  const id = service as IntegrationServiceId;
  switch (id) {
    case "qbittorrent": {
      const cfg = services.qbittorrent;
      if (!cfg) return unconfigured(service);
      if (cfg.username && cfg.password) {
        try {
          const loginRes = await fetchWithTimeout(
            `${cfg.baseUrl}/api/v2/auth/login`,
            {
              method: "POST",
              headers: { "content-type": "application/x-www-form-urlencoded" },
              body: new URLSearchParams({
                username: cfg.username,
                password: cfg.password,
              }).toString(),
            },
            fetchImpl
          );
          if (!loginRes.ok) {
            return {
              ok: false,
              service,
              status: `http_${loginRes.status}`,
              detail: `HTTP ${loginRes.status} from qBittorrent login`,
            };
          }
          const text = (await loginRes.text()).trim();
          if (text !== "Ok.") {
            return {
              ok: false,
              service,
              status: "unauthorized",
              detail: "qBittorrent rejected credentials",
            };
          }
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
      return probeHttp(
        service,
        `${cfg.baseUrl}/api/v2/app/version`,
        {},
        fetchImpl
      );
    }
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
        const payload = (await res.json()) as {
          result?: { version?: string };
          error?: { message?: string };
        };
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
          detail: payload.result?.version
            ? `aria2 ${payload.result.version}`
            : "aria2 reachable",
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
    case "radarr": {
      const cfg = services.radarr;
      if (!cfg) return unconfigured(service);
      return probeHttp(
        service,
        `${cfg.baseUrl}/api/v3/system/status`,
        { headers: cfg.apiKey ? { "X-Api-Key": cfg.apiKey } : undefined },
        fetchImpl
      );
    }
    case "sonarr": {
      const cfg = services.sonarr;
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
      const target =
        first.openapiURL ??
        `${first.baseURL}${first.openapiPath ?? "/openapi.json"}`;
      return probeHttp(service, target, { headers: first.headers }, fetchImpl);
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
  const envelope = (await response.json().catch(() => null)) as {
    success?: boolean;
    message?: string;
    data?: { token?: string };
  } | null;
  const token = envelope?.data?.token?.trim() ?? "";
  if (envelope?.success === false || !token) {
    return {
      ok: false,
      status: "unauthorized",
      detail: envelope?.message || "CloudSaver rejected the saved credentials",
    };
  }
  return { ok: true, token };
}

async function probeHttp(
  service: string,
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch
): Promise<{ ok: boolean; service: string; status: string; detail: string }> {
  try {
    const response = await fetchWithTimeout(url, init, fetchImpl);
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        service,
        status: "unauthorized",
        detail: `HTTP ${response.status}`,
      };
    }
    if (!response.ok) {
      return {
        ok: false,
        service,
        status: `http_${response.status}`,
        detail: `HTTP ${response.status}`,
      };
    }
    return {
      ok: true,
      service,
      status: "online",
      detail: `HTTP ${response.status}`,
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

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function safeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(
    /([?&](?:token|apikey|api_key|secret|password)=)[^&\s]+/gi,
    "$1***"
  );
}

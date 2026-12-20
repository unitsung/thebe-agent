import type {
  BeszelProvider,
  BeszelSystem,
  DnsBlockerProvider,
  DnsBlockerStatus,
  HomelabProviders,
  PortainerOverview,
  PortainerProvider,
  PortainerStack,
  ProxmoxGuest,
  ProxmoxNode,
  ProxmoxProvider,
  UnifiOverview,
  UnifiProvider,
} from "../../../agent/capabilities/homelab.ts";

function cleanUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

async function fetchJson(
  fetchImpl: typeof fetch,
  url: string,
  init?: RequestInit
): Promise<unknown> {
  const res = await fetchImpl(url, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}`);
  }
  return res.json();
}

export function createProxmoxProvider(options: {
  baseUrl: string;
  tokenId?: string;
  tokenSecret?: string;
  fetch?: typeof fetch;
}): ProxmoxProvider {
  const baseUrl = cleanUrl(options.baseUrl);
  const fetchImpl = options.fetch ?? fetch;
  const authHeader =
    options.tokenId && options.tokenSecret
      ? `PVEAPIToken=${options.tokenId}=${options.tokenSecret}`
      : options.tokenSecret
        ? `PVEAPIToken=${options.tokenSecret}`
        : "";
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(authHeader ? { Authorization: authHeader } : {}),
  };

  return {
    async overview(opts) {
      const [nodesBody, resBody] = (await Promise.all([
        opts?.inspection
          ? { data: [] }
          : fetchJson(fetchImpl, `${baseUrl}/api2/json/nodes`, { headers }),
        fetchJson(fetchImpl, `${baseUrl}/api2/json/cluster/resources`, {
          headers,
        }),
      ])) as [
        { data?: ProxmoxNode[] },
        { data?: Array<Record<string, unknown>> },
      ];

      if (opts?.inspection && !Array.isArray(resBody.data))
        throw new Error("Invalid Proxmox inventory");
      const nodes = Array.isArray(nodesBody.data) ? nodesBody.data : [];
      const resources = Array.isArray(resBody.data) ? resBody.data : [];
      let guests: ProxmoxGuest[] = resources
        .filter((r) => r.type === "qemu" || r.type === "lxc")
        .filter((r) => !opts?.inspection || Number(r.template) !== 1)
        .map((r) => ({
          vmid: Number(r.vmid ?? 0),
          name: String(r.name ?? `vm-${r.vmid ?? "?"}`),
          type: r.type === "lxc" ? "lxc" : "qemu",
          node: String(r.node ?? ""),
          status: String(r.status ?? "unknown"),
          ...(typeof r.cpu === "number" ? { cpu: r.cpu } : {}),
          ...(typeof r.mem === "number" ? { mem: r.mem } : {}),
          ...(typeof r.maxmem === "number" ? { maxmem: r.maxmem } : {}),
          ...(typeof r.uptime === "number" ? { uptime: r.uptime } : {}),
        }));
      if (opts?.status) {
        guests = guests.filter((g) => g.status === opts.status);
      }
      if (opts?.query?.trim()) {
        const q = opts.query.trim().toLowerCase();
        guests = guests.filter((g) => g.name.toLowerCase().includes(q));
      }
      const limit = Math.min(100, Math.max(1, opts?.limit ?? 40));
      return {
        nodes,
        guests: opts?.inspection ? guests : guests.slice(0, limit),
      };
    },
  };
}

export function createPortainerProvider(options: {
  baseUrl: string;
  apiKey: string;
  fetch?: typeof fetch;
}): PortainerProvider {
  const baseUrl = cleanUrl(options.baseUrl);
  const fetchImpl = options.fetch ?? fetch;
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-API-Key": options.apiKey,
  };

  return {
    async overview(): Promise<PortainerOverview> {
      const [endpointsRaw, stacksRaw] = (await Promise.all([
        fetchJson(fetchImpl, `${baseUrl}/api/endpoints`, { headers }),
        fetchJson(fetchImpl, `${baseUrl}/api/stacks`, { headers }).catch(
          () => []
        ),
      ])) as [
        Array<{
          Id?: number;
          Snapshots?: Array<{
            RunningContainerCount?: number;
            TotalContainerCount?: number;
          }>;
        }>,
        Array<{
          Id?: number;
          Name?: string;
          Status?: number;
          EndpointId?: number;
        }>,
      ];

      const endpoints = Array.isArray(endpointsRaw) ? endpointsRaw : [];
      const stacksArr = Array.isArray(stacksRaw) ? stacksRaw : [];
      let runningContainers = 0;
      let totalContainers = 0;
      for (const ep of endpoints) {
        const snap = ep.Snapshots?.[0];
        if (snap) {
          runningContainers += Number(snap.RunningContainerCount ?? 0);
          totalContainers += Number(snap.TotalContainerCount ?? 0);
        }
      }
      const stacks: PortainerStack[] = stacksArr.map((s) => ({
        id: s.Id ?? "",
        name: s.Name ?? `stack-${s.Id ?? "?"}`,
        status: s.Status === 1 ? "active" : "inactive",
        endpointId: s.EndpointId ?? 1,
      }));
      return {
        endpointsCount: endpoints.length,
        stacks,
        runningContainers,
        totalContainers,
      };
    },
    async stackAction(input) {
      const ov = await this.overview();
      const target = ov.stacks.find(
        (s) =>
          String(s.id) === String(input.idOrName) ||
          s.name.toLowerCase() === input.idOrName.toLowerCase()
      );
      if (!target) {
        throw new Error(`Portainer stack "${input.idOrName}" not found`);
      }
      await fetchJson(
        fetchImpl,
        `${baseUrl}/api/stacks/${encodeURIComponent(String(target.id))}/${input.action}?endpointId=${encodeURIComponent(String(target.endpointId))}`,
        { method: "POST", headers }
      );
      return {
        ok: true,
        name: target.name,
        status: input.action === "start" ? "active" : "inactive",
      };
    },
  };
}

export function createBeszelProvider(options: {
  baseUrl: string;
  token?: string;
  fetch?: typeof fetch;
}): BeszelProvider {
  const baseUrl = cleanUrl(options.baseUrl);
  const fetchImpl = options.fetch ?? fetch;
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(options.token ? { Authorization: options.token } : {}),
  };

  async function page(inspection = false) {
    const body = (await fetchJson(
      fetchImpl,
      `${baseUrl}/api/collections/systems/records?perPage=100${inspection ? "&sort=-updated" : ""}`,
      { headers }
    )) as {
      items?: Array<Record<string, unknown>>;
      totalItems?: number;
      perPage?: number;
    };
    if (!Array.isArray(body.items)) throw new Error("Invalid Beszel inventory");
    const items: BeszelSystem[] = body.items.map((row) => {
      const info = (row.info ?? {}) as Record<string, unknown>;
      return {
        id: String(row.id ?? ""),
        name: String(row.name ?? row.host ?? "unknown"),
        status: String(row.status ?? "unknown"),
        ...(typeof row.host === "string" ? { host: row.host } : {}),
        ...(typeof info.cpu === "number" ? { cpuPercent: info.cpu } : {}),
        ...(typeof info.mp === "number" ? { memPercent: info.mp } : {}),
        ...(typeof info.dp === "number" ? { diskPercent: info.dp } : {}),
        ...(typeof info.t === "number" ? { temperatureC: info.t } : {}),
        ...(typeof info.u === "number" ? { uptimeSeconds: info.u } : {}),
      };
    });
    const limited =
      typeof body.totalItems === "number"
        ? body.totalItems > items.length
        : items.length >= (body.perPage ?? 100);
    return { items, limited };
  }
  return {
    inspectSystems: () => page(true),
    async listSystems(query?: string): Promise<BeszelSystem[]> {
      let { items } = await page();
      if (query?.trim()) {
        const q = query.trim().toLowerCase();
        items = items.filter((s) => s.name.toLowerCase().includes(q));
      }
      items.sort((a, b) => (b.cpuPercent ?? 0) - (a.cpuPercent ?? 0));
      return items;
    },
  };
}

export function createUnifiProvider(options: {
  baseUrl: string;
  apiKey?: string;
  fetch?: typeof fetch;
}): UnifiProvider {
  const baseUrl = cleanUrl(options.baseUrl);
  const fetchImpl = options.fetch ?? fetch;
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(options.apiKey ? { "X-API-KEY": options.apiKey } : {}),
  };

  return {
    async overview(): Promise<UnifiOverview> {
      const [healthBody, devicesBody] = (await Promise.all([
        fetchJson(fetchImpl, `${baseUrl}/api/s/default/stat/health`, {
          headers,
        }).catch(() => ({ data: [] })),
        fetchJson(fetchImpl, `${baseUrl}/api/s/default/stat/device`, {
          headers,
        }).catch(() => ({ data: [] })),
      ])) as [
        { data?: Array<Record<string, unknown>> },
        { data?: Array<Record<string, unknown>> },
      ];

      const healthRows = Array.isArray(healthBody.data) ? healthBody.data : [];
      const wan = healthRows.find((r) => r.subsystem === "wan");
      const devices = Array.isArray(devicesBody.data) ? devicesBody.data : [];
      let offline = 0;
      let upgradable = 0;
      let clients = 0;
      for (const d of devices) {
        if (d.state !== 1) offline += 1;
        if (d.upgradable === true) upgradable += 1;
        clients += Number(d.num_sta ?? 0);
      }
      return {
        wanStatus: String(wan?.status ?? "unknown"),
        devicesTotal: devices.length,
        devicesOffline: offline,
        devicesUpgradable: upgradable,
        clientsTotal: clients,
      };
    },
  };
}

export function createPiholeProvider(options: {
  baseUrl: string;
  apiKey?: string;
  fetch?: typeof fetch;
}): DnsBlockerProvider {
  const baseUrl = cleanUrl(options.baseUrl);
  const fetchImpl = options.fetch ?? fetch;
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(options.apiKey ? { "X-FTL-SID": options.apiKey } : {}),
  };

  return {
    service: "pihole",
    async status(): Promise<DnsBlockerStatus> {
      const data = (await fetchJson(fetchImpl, `${baseUrl}/api/dns/blocking`, {
        headers,
      })) as { blocking?: string; timer?: number | null };
      if (data.blocking !== "enabled" && data.blocking !== "disabled")
        throw new Error("Unknown Pi-hole blocking status");
      return {
        service: "pihole",
        enabled: data.blocking === "enabled",
        ...(typeof data.timer === "number" ? { timerSeconds: data.timer } : {}),
      };
    },
    async pause(durationSeconds: number): Promise<DnsBlockerStatus> {
      const clamped = Math.max(
        10,
        Math.min(86_400, Math.round(durationSeconds))
      );
      await fetchJson(fetchImpl, `${baseUrl}/api/dns/blocking`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ blocking: false, timer: clamped }),
      });
      return this.status();
    },
  };
}

export function createAdguardProvider(options: {
  baseUrl: string;
  username?: string;
  password?: string;
  fetch?: typeof fetch;
}): DnsBlockerProvider {
  const baseUrl = cleanUrl(options.baseUrl);
  const fetchImpl = options.fetch ?? fetch;
  const basic =
    options.username || options.password
      ? `Basic ${Buffer.from(`${options.username ?? ""}:${options.password ?? ""}`).toString("base64")}`
      : "";
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(basic ? { Authorization: basic } : {}),
  };

  return {
    service: "adguard",
    async status(): Promise<DnsBlockerStatus> {
      const data = (await fetchJson(fetchImpl, `${baseUrl}/control/status`, {
        headers,
      })) as { protection_enabled?: boolean };
      if (typeof data.protection_enabled !== "boolean")
        throw new Error("Unknown AdGuard protection status");
      return {
        service: "adguard",
        enabled: data.protection_enabled === true,
      };
    },
    async pause(durationSeconds: number): Promise<DnsBlockerStatus> {
      const clamped = Math.max(
        10,
        Math.min(86_400, Math.round(durationSeconds))
      );
      await fetchJson(fetchImpl, `${baseUrl}/control/protection`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ enabled: false, duration: clamped * 1000 }),
      });
      return this.status();
    },
  };
}

export function createHomelabProvidersFromEnv(
  env: NodeJS.ProcessEnv = process.env
): HomelabProviders {
  const proxmoxUrl = env.PROXMOX_BASE_URL?.trim();
  const portainerUrl = env.PORTAINER_BASE_URL?.trim();
  const portainerKey = env.PORTAINER_API_KEY?.trim();
  const beszelUrl = env.BESZEL_BASE_URL?.trim();
  const unifiUrl = env.UNIFI_BASE_URL?.trim();
  const piholeUrl = env.PIHOLE_BASE_URL?.trim();
  const adguardUrl = env.ADGUARD_BASE_URL?.trim();

  return {
    ...(proxmoxUrl
      ? {
          proxmox: createProxmoxProvider({
            baseUrl: proxmoxUrl,
            tokenId: env.PROXMOX_TOKEN_ID?.trim(),
            tokenSecret: env.PROXMOX_API_KEY?.trim(),
          }),
        }
      : {}),
    ...(portainerUrl && portainerKey
      ? {
          portainer: createPortainerProvider({
            baseUrl: portainerUrl,
            apiKey: portainerKey,
          }),
        }
      : {}),
    ...(beszelUrl
      ? {
          beszel: createBeszelProvider({
            baseUrl: beszelUrl,
            token: env.BESZEL_API_KEY?.trim(),
          }),
        }
      : {}),
    ...(unifiUrl
      ? {
          unifi: createUnifiProvider({
            baseUrl: unifiUrl,
            apiKey: env.UNIFI_API_KEY?.trim(),
          }),
        }
      : {}),
    ...(piholeUrl
      ? {
          pihole: createPiholeProvider({
            baseUrl: piholeUrl,
            apiKey: env.PIHOLE_API_KEY?.trim(),
          }),
        }
      : {}),
    ...(adguardUrl
      ? {
          adguard: createAdguardProvider({
            baseUrl: adguardUrl,
            username: env.ADGUARD_USERNAME?.trim(),
            password: env.ADGUARD_PASSWORD?.trim(),
          }),
        }
      : {}),
  };
}

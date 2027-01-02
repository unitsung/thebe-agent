/**
 * Finds the media services Thebe can connect to on the owner's private
 * network. It only reads public landing pages: no credentials are sent and
 * nothing is configured.
 */
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import type { IntegrationServiceId } from "../config/integrations-config.ts";

export type DiscoveredService = {
  service: IntegrationServiceId;
  url: string;
};

type Fingerprint = {
  service: IntegrationServiceId;
  /** Default ports. A host found on one is then swept for remapped ports. */
  ports: number[];
  title?: RegExp;
};

const FINGERPRINTS: Fingerprint[] = [
  { service: "mediary", ports: [3000], title: /巡影|Mediary/i },
  { service: "cloudsaver", ports: [8008], title: /CloudSaver/i },
  { service: "qbittorrent", ports: [8080], title: /qBittorrent/i },
  // The RPC port serves no page; it is recognised by its JSON-RPC answer.
  { service: "aria2", ports: [6800] },
  { service: "prowlarr", ports: [9696], title: /Prowlarr/i },
  { service: "radarr", ports: [7878], title: /Radarr/i },
  { service: "sonarr", ports: [8989], title: /Sonarr/i },
  { service: "seerr", ports: [5055], title: /Seerr|Jellyseerr|Overseerr/i },
  { service: "sqmusic", ports: [8099, 8996], title: /SQ ?Music/i },
  { service: "netease", ports: [], title: /网易云音乐 API/i },
  { service: "autobangumi", ports: [7892], title: /AutoBangumi/i },
  { service: "beszel", ports: [8090], title: /^Beszel/i },
  { service: "portainer", ports: [9000], title: /Portainer/i },
  { service: "adguard", ports: [], title: /AdGuard Home/i },
  { service: "pihole", ports: [], title: /Pi-hole/i },
];

// Servers and NAS boxes answer on at least one of these.
const COMMON_PORTS = [22, 80, 443, 445, 5000, 8080];
const SWEEP_LIMIT = 20000;
// Nothing listens here. TUN proxies and tarpits accept it for any address.
const CANARY_PORT = 47981;

async function identify(
  url: string,
  fetchImpl: typeof fetch
): Promise<IntegrationServiceId | undefined> {
  // A sign-in redirect stays on the same service, never another host.
  let target = url + "/";
  for (let hop = 0; hop < 3; hop++) {
    const response = await fetchImpl(target, {
      redirect: "manual",
      signal: AbortSignal.timeout(2500),
    });
    const next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) {
      const resolved = new URL(next, target);
      if (resolved.origin !== new URL(url).origin) return;
      target = resolved.href;
      continue;
    }
    const html = (await response.text()).slice(0, 20000);
    const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim();
    if (title) return FINGERPRINTS.find((p) => p.title?.test(title))?.service;
    if (response.status !== 404 && response.status !== 400) return;
    const rpc = await fetchImpl(url + "/jsonrpc", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "thebe",
        method: "aria2.getVersion",
      }),
      redirect: "manual",
      signal: AbortSignal.timeout(2500),
    });
    return (await rpc.text()).includes('"jsonrpc"') ? "aria2" : undefined;
  }
  return;
}

const PRIVATE_IPV4 =
  /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;

export function privateIpv4(value: string): boolean {
  const parts = value.split(".");
  return (
    parts.length === 4 &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255) &&
    PRIVATE_IPV4.test(value)
  );
}

/** This machine plus each real private /24 it sits on. */
export function localHosts(interfaces = networkInterfaces()): string[] {
  const hosts = new Set(["127.0.0.1"]);
  for (const [name, entries] of Object.entries(interfaces)) {
    // Virtual switches and container bridges hold no household services.
    if (/vEthernet|docker|^br-|veth|virbr|vmnet|VirtualBox|WSL/i.test(name))
      continue;
    for (const entry of entries ?? []) {
      if (
        entry.internal ||
        entry.family !== "IPv4" ||
        !privateIpv4(entry.address) ||
        entry.address.startsWith("169.254.") ||
        // Point-to-point links (VPNs) have no neighbours to sweep.
        entry.netmask === "255.255.255.255"
      )
        continue;
      const prefix = entry.address.slice(0, entry.address.lastIndexOf("."));
      for (let i = 1; i < 255; i++) hosts.add(prefix + "." + i);
    }
  }
  return [...hosts].slice(0, 1 + 254 * 4);
}

function open(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (result: boolean) => {
      socket.destroy();
      resolve(result);
    };
    // LAN peers answer in milliseconds; absent hosts only cost this wait.
    socket.setTimeout(500, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

async function pool<T>(
  items: T[],
  size: number,
  run: (item: T) => Promise<void>
): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) await run(items[next++]!);
    })
  );
}

export async function discoverServices(
  options: {
    hosts?: string[];
    /** Sweep every port of the given hosts, as for one the owner named. */
    thorough?: boolean;
    fetchImpl?: typeof fetch;
    isOpen?: typeof open;
  } = {}
): Promise<{ found: DiscoveredService[]; scanned: number }> {
  const hosts = options.hosts ?? localHosts();
  const fetchImpl = options.fetchImpl ?? fetch;
  const isOpen = options.isOpen ?? open;
  const defaults = [...new Set(FINGERPRINTS.flatMap((p) => p.ports))];
  const found: DiscoveredService[] = [];
  const probe = async (
    targets: { host: string; port: number }[],
    size: number
  ) => {
    const opened: { host: string; port: number }[] = [];
    await pool(targets, size, async (target) => {
      if (await isOpen(target.host, target.port)) opened.push(target);
    });
    return opened;
  };
  const inspect = (targets: { host: string; port: number }[]) =>
    pool(targets, 32, async ({ host, port }) => {
      const url = `http://${host}:${port}`;
      const service = await identify(url, fetchImpl).catch(() => undefined);
      if (service) found.push({ service, url });
    });

  const fake = new Set(
    (
      await probe(
        hosts.map((host) => ({ host, port: CANARY_PORT })),
        256
      )
    ).map((target) => target.host)
  );
  const real = hosts.filter((host) => !fake.has(host));
  const first = await probe(
    real.flatMap((host) =>
      [...new Set([...COMMON_PORTS, ...defaults])].map((port) => ({
        host,
        port,
      }))
    ),
    256
  );
  await inspect(first);

  // People remap ports, so look at every port of a host that runs something.
  const sweep = options.thorough
    ? real
    : [...new Set(found.map((item) => new URL(item.url).hostname))];
  const seen = new Set(first.map(({ host, port }) => host + ":" + port));
  for (const host of sweep) {
    const opened = await probe(
      Array.from({ length: SWEEP_LIMIT }, (_, i) => ({ host, port: i + 1 })),
      400
    );
    await inspect(opened.filter((t) => !seen.has(t.host + ":" + t.port)));
  }

  // A service on this machine also answers on its LAN address. Keep the LAN
  // one, which still works for other devices.
  const local = (item: DiscoveredService) => item.url.includes("//127.0.0.1:");
  const result = found.filter(
    (item) =>
      !local(item) ||
      !found.some(
        (other) =>
          !local(other) &&
          other.service === item.service &&
          new URL(other.url).port === new URL(item.url).port
      )
  );
  const rank = (item: DiscoveredService) =>
    FINGERPRINTS.findIndex((p) => p.service === item.service);
  result.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      a.url.localeCompare(b.url, undefined, { numeric: true })
  );
  return { found: result, scanned: hosts.length };
}

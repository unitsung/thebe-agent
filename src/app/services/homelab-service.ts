import { inspectionRead } from "./inspection-read.ts";
import type {
  ContainerImageSummary,
  ContainerInfoProvider,
  ContainerStatsSummary,
  ContainerSummary,
  HostStatusSummary,
} from "../../agent/capabilities/containers.ts";
import type {
  BeszelSystem,
  DnsBlockerStatus,
  HomelabProviders,
  PortainerOverview,
  ProxmoxOverview,
  UnifiOverview,
} from "../../agent/capabilities/homelab.ts";

export type HomelabOverviewResponse = {
  configured: {
    proxmox: boolean;
    portainer: boolean;
    beszel: boolean;
    unifi: boolean;
    pihole: boolean;
    adguard: boolean;
  };
  proxmox?: ProxmoxOverview;
  portainer?: PortainerOverview;
  beszel?: BeszelSystem[];
  unifi?: UnifiOverview;
  pihole?: DnsBlockerStatus;
  adguard?: DnsBlockerStatus;
  errors: Record<string, string>;
};

type CheckScope = "dns" | "proxmox" | "beszel" | "disks" | "media";
type MediaSources = Partial<
  Record<
    "emby" | "jellyfin",
    Pick<
      import("../../agent/capabilities/media.ts").MediaLibraryProvider,
      "listLibraries" | "listRecent"
    >
  >
>;
type ServiceCheck =
  | {
      service: "emby" | "jellyfin";
      libraries: number | null;
      recent: string[] | null;
    }
  | {
      service: "disks";
      limited: boolean;
      hosts: { name: string; percent: number | null }[];
    }
  | { service: "pihole" | "adguard"; enabled: boolean }
  | {
      service: "proxmox" | "beszel";
      total: number;
      active: number;
      inactive: number;
      other: number;
      limited: boolean;
      examples: string[];
    }
  | {
      service: Exclude<CheckScope, "dns"> | "pihole" | "adguard";
      unavailable: true;
    };

async function inspectServices(
  services: HomelabProviders,
  scope: CheckScope,
  media: MediaSources
): Promise<ServiceCheck[]> {
  if (scope === "media") {
    return Promise.all(
      (["emby", "jellyfin"] as const)
        .filter((name) => media[name])
        .map(async (service) => {
          const provider = media[service]!;
          const [libraries, recent] = await Promise.all([
            inspectionRead(() => provider.listLibraries())
              .then((list) => list.length)
              .catch(() => null),
            inspectionRead(() => provider.listRecent())
              .then((list) =>
                list.slice(0, 5).map((item) => item.title.slice(0, 100))
              )
              .catch(() => null),
          ]);
          return { service, libraries, recent };
        })
    );
  }
  if (scope === "disks") {
    if (!services.beszel) return [];
    try {
      const { items, limited } = await inspectionRead(() =>
        services.beszel!.inspectSystems()
      );
      return [
        {
          service: "disks",
          limited,
          hosts: items.map((row) => ({
            name: row.name.slice(0, 80),
            percent: row.status === "up" ? (row.diskPercent ?? null) : null,
          })),
        },
      ];
    } catch {
      return [{ service: "disks", unavailable: true }];
    }
  }
  if (scope === "dns") {
    const checks = (["pihole", "adguard"] as const).filter(
      (service) => services[service]
    );
    return Promise.all(
      checks.map(async (service): Promise<ServiceCheck> => {
        try {
          const { enabled } = await inspectionRead(() =>
            services[service]!.status()
          );
          if (typeof enabled === "boolean") return { service, enabled };
        } catch {
          /* Keep the other DNS provider's answer. */
        }
        return { service, unavailable: true };
      })
    );
  }
  if (!services[scope]) return [];
  try {
    const hosts = scope === "beszel";
    const { items: rows, limited } = hosts
      ? await services.beszel!.inspectSystems()
      : {
          items: (await services.proxmox!.overview({ inspection: true }))
            .guests,
          limited: false,
        };
    const active = rows.filter(
      (row) => row.status === (hosts ? "up" : "running")
    ).length;
    const inactive = rows.filter(
      (row) => row.status === (hosts ? "down" : "stopped")
    );
    return [
      {
        service: scope,
        total: rows.length,
        active,
        inactive: inactive.length,
        other: rows.length - active - inactive.length,
        limited,
        examples: inactive.slice(0, 3).map((row) => row.name.slice(0, 60)),
      },
    ];
  } catch {
    return [{ service: scope, unavailable: true }];
  }
}

export interface HomelabService {
  inspectServices(scope: CheckScope): Promise<ServiceCheck[]>;
  overview(): Promise<HomelabOverviewResponse>;
  inspectContainers(): Promise<ContainerSummary[]>;
  listContainers(): Promise<{
    containers: ContainerSummary[];
    summary: HostStatusSummary;
    images?: ContainerImageSummary[];
    capabilities: {
      canStartStop: boolean;
      canStats: boolean;
      canImages: boolean;
      canPrune: boolean;
    };
  }>;
  containerStats(id: string): Promise<ContainerStatsSummary>;
  containerLogs(id: string, tail?: number): Promise<string>;
  containerAction(
    id: string,
    action: "start" | "stop" | "restart"
  ): Promise<void>;
  pruneImages(
    danglingOnly?: boolean
  ): Promise<{ deletedCount: number; spaceReclaimedBytes: number }>;
  portainerStackAction(
    idOrName: string,
    action: "start" | "stop"
  ): Promise<{ ok: boolean; name: string; status: string }>;
  pauseDns(
    service: "pihole" | "adguard",
    durationSeconds: number
  ): Promise<DnsBlockerStatus>;
}

export function createHomelabService(options: {
  containers: () => ContainerInfoProvider;
  homelab: () => HomelabProviders;
  media?: MediaSources;
}): HomelabService {
  return {
    inspectServices(scope) {
      return inspectServices(options.homelab(), scope, options.media ?? {});
    },
    async overview() {
      const hl = options.homelab();
      const errors: Record<string, string> = {};
      const safe = async <T>(
        key: string,
        fn: (() => Promise<T>) | undefined
      ): Promise<T | undefined> => {
        if (!fn) return undefined;
        try {
          return await fn();
        } catch (err) {
          errors[key] = err instanceof Error ? err.message : String(err);
          return undefined;
        }
      };
      const [proxmox, portainer, beszel, unifi, pihole, adguard] =
        await Promise.all([
          safe(
            "proxmox",
            hl.proxmox ? () => hl.proxmox!.overview() : undefined
          ),
          safe(
            "portainer",
            hl.portainer ? () => hl.portainer!.overview() : undefined
          ),
          safe(
            "beszel",
            hl.beszel ? () => hl.beszel!.listSystems() : undefined
          ),
          safe("unifi", hl.unifi ? () => hl.unifi!.overview() : undefined),
          safe("pihole", hl.pihole ? () => hl.pihole!.status() : undefined),
          safe("adguard", hl.adguard ? () => hl.adguard!.status() : undefined),
        ]);
      return {
        configured: {
          proxmox: Boolean(hl.proxmox),
          portainer: Boolean(hl.portainer),
          beszel: Boolean(hl.beszel),
          unifi: Boolean(hl.unifi),
          pihole: Boolean(hl.pihole),
          adguard: Boolean(hl.adguard),
        },
        ...(proxmox ? { proxmox } : {}),
        ...(portainer ? { portainer } : {}),
        ...(beszel ? { beszel } : {}),
        ...(unifi ? { unifi } : {}),
        ...(pihole ? { pihole } : {}),
        ...(adguard ? { adguard } : {}),
        errors,
      };
    },
    inspectContainers() {
      return options.containers().listContainers({ inspection: true });
    },
    async listContainers() {
      const c = options.containers();
      const [containers, summary, images] = await Promise.all([
        c.listContainers(),
        c.getStatusSummary(),
        c.listImages
          ? c.listImages().catch(() => undefined)
          : Promise.resolve(undefined),
      ]);
      return {
        containers,
        summary,
        ...(images ? { images } : {}),
        capabilities: {
          canStartStop: Boolean(c.startContainer && c.stopContainer),
          canStats: Boolean(c.getContainerStats),
          canImages: Boolean(c.listImages),
          canPrune: Boolean(c.pruneImages),
        },
      };
    },
    async containerStats(id: string) {
      const c = options.containers();
      if (!c.getContainerStats) {
        throw new Error("Container stats are not supported by this provider");
      }
      return c.getContainerStats(id);
    },
    async containerLogs(id: string, tail = 100) {
      return options.containers().getContainerLogs(id, tail);
    },
    async containerAction(id: string, action: "start" | "stop" | "restart") {
      const c = options.containers();
      if (action === "start" && c.startContainer) return c.startContainer(id);
      if (action === "stop" && c.stopContainer) return c.stopContainer(id);
      if (action === "restart" && c.restartContainer)
        return c.restartContainer(id);
      throw new Error(`Container ${action} is not supported by this provider`);
    },
    async pruneImages(danglingOnly = true) {
      const c = options.containers();
      if (!c.pruneImages) {
        throw new Error("Image pruning is not supported by this provider");
      }
      return c.pruneImages(danglingOnly);
    },
    async portainerStackAction(idOrName: string, action: "start" | "stop") {
      const p = options.homelab().portainer;
      if (!p) throw new Error("Portainer is not configured");
      return p.stackAction({ idOrName, action });
    },
    async pauseDns(service: "pihole" | "adguard", durationSeconds: number) {
      const hl = options.homelab();
      const target = service === "adguard" ? hl.adguard : hl.pihole;
      if (!target) throw new Error(`${service} is not configured`);
      return target.pause(durationSeconds);
    },
  };
}

import type {
  ContainerImageSummary,
  ContainerInfoProvider,
  ContainerStatsSummary,
  ContainerSummary,
  HostStatusSummary,
} from "../agent/capabilities/containers.ts";
import type {
  BeszelSystem,
  DnsBlockerStatus,
  HomelabProviders,
  PortainerOverview,
  ProxmoxOverview,
  UnifiOverview,
} from "../agent/capabilities/homelab.ts";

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

export interface HomelabService {
  overview(): Promise<HomelabOverviewResponse>;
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
}): HomelabService {
  return {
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

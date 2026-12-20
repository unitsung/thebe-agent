export type ProxmoxGuest = {
  vmid: number;
  name: string;
  type: "qemu" | "lxc";
  node: string;
  status: string;
  cpu?: number;
  maxmem?: number;
  mem?: number;
  uptime?: number;
};

export type ProxmoxNode = {
  node: string;
  status: string;
  cpu?: number;
  maxcpu?: number;
  mem?: number;
  maxmem?: number;
  uptime?: number;
};

export type ProxmoxOverview = {
  nodes: ProxmoxNode[];
  guests: ProxmoxGuest[];
};

export type PortainerStack = {
  id: number | string;
  name: string;
  status: string;
  endpointId: number | string;
};

export type PortainerOverview = {
  endpointsCount: number;
  stacks: PortainerStack[];
  runningContainers: number;
  totalContainers: number;
};

export type BeszelSystem = {
  id: string;
  name: string;
  status: string;
  host?: string;
  cpuPercent?: number;
  memPercent?: number;
  diskPercent?: number;
  temperatureC?: number;
  uptimeSeconds?: number;
};

export type UnifiOverview = {
  wanStatus: string;
  devicesTotal: number;
  devicesOffline: number;
  devicesUpgradable: number;
  clientsTotal: number;
};

export type DnsBlockerStatus = {
  service: "pihole" | "adguard";
  enabled: boolean;
  timerSeconds?: number;
};

export interface ProxmoxProvider {
  overview(options?: {
    inspection?: true;
    status?: "running" | "stopped";
    query?: string;
    limit?: number;
  }): Promise<ProxmoxOverview>;
}

export interface PortainerProvider {
  overview(): Promise<PortainerOverview>;
  stackAction(input: {
    idOrName: string;
    action: "start" | "stop";
  }): Promise<{ ok: boolean; name: string; status: string }>;
}

export interface BeszelProvider {
  listSystems(query?: string): Promise<BeszelSystem[]>;
  inspectSystems(): Promise<{ items: BeszelSystem[]; limited: boolean }>;
}

export interface UnifiProvider {
  overview(): Promise<UnifiOverview>;
}

export interface DnsBlockerProvider {
  readonly service: "pihole" | "adguard";
  status(): Promise<DnsBlockerStatus>;
  pause(durationSeconds: number): Promise<DnsBlockerStatus>;
}

export type HomelabProviders = {
  proxmox?: ProxmoxProvider;
  portainer?: PortainerProvider;
  beszel?: BeszelProvider;
  unifi?: UnifiProvider;
  pihole?: DnsBlockerProvider;
  adguard?: DnsBlockerProvider;
};

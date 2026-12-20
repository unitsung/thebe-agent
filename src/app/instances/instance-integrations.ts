import type { HomelabProviders } from "../../agent/capabilities/homelab.ts";
import {
  NETEASE_TOOL_NAME,
  SQMUSIC_DOWNLOAD_TOOL_NAME,
  SQMUSIC_TOOL_NAME,
} from "../../agent/capabilities/music-sources.ts";
import { RESOURCE_SEARCH_TOOL_NAME } from "../../agent/capabilities/pipeline/interface.ts";
import {
  INTEGRATION_SERVICE_DESCRIPTORS,
  INTEGRATION_SERVICE_IDS,
  type IntegrationServiceId,
  type LoadedIntegrationsConfig,
} from "../config/integrations-config.ts";
import type { InstanceTarget } from "./instances.ts";

export type IntegrationProbe = (
  config: LoadedIntegrationsConfig,
  id: IntegrationServiceId
) => Promise<{ status: string }>;
export type IntegrationProviders = {
  homelab?: () => HomelabProviders;
  webSearch: boolean;
  sqmusic: boolean;
  netease: boolean;
  prowlarr: boolean;
};

function capabilities(
  providers?: IntegrationProviders
): Partial<Record<IntegrationServiceId, string[]>> {
  const home = providers?.homelab?.();
  return {
    proxmox: home?.proxmox ? ["proxmox_overview"] : [],
    portainer: home?.portainer
      ? ["portainer_overview", "portainer_stack_action"]
      : [],
    unifi: home?.unifi ? ["unifi_overview"] : [],
    beszel: home?.beszel ? ["beszel_systems"] : [],
    pihole: home?.pihole ? ["dns_blocker_status", "dns_blocker_pause"] : [],
    adguard: home?.adguard ? ["dns_blocker_status", "dns_blocker_pause"] : [],
    prowlarr: providers?.prowlarr ? [RESOURCE_SEARCH_TOOL_NAME] : [],
    netease: providers?.netease ? [NETEASE_TOOL_NAME] : [],
    sqmusic: providers?.sqmusic
      ? [SQMUSIC_TOOL_NAME, SQMUSIC_DOWNLOAD_TOOL_NAME]
      : [],
    webSearch: providers?.webSearch ? ["web_search"] : [],
  };
}

export function integrationInstances(
  config: LoadedIntegrationsConfig,
  startup: LoadedIntegrationsConfig,
  providers: IntegrationProviders | undefined,
  probe: IntegrationProbe
): InstanceTarget[] {
  const rows: InstanceTarget[] = [];
  const tools = capabilities(providers);
  for (const id of INTEGRATION_SERVICE_IDS) {
    if (id === "serviceApis" || id === "qbittorrent" || id === "aria2")
      continue;
    const source = config.serviceSources[id];
    const connection = config.services[id];
    if (!connection || source === "none") continue;
    const active =
      INTEGRATION_SERVICE_DESCRIPTORS[id].hotReload ||
      JSON.stringify(connection) === JSON.stringify(startup.services[id]);
    rows.push({
      id: `integration:${id}`,
      serviceType: id,
      displayName: id,
      connection,
      source,
      capabilities: active ? (tools[id] ?? []) : [],
      check: async () => {
        const { status } = await probe(config, id);
        if (
          status === "online" ||
          status === "offline" ||
          status === "unauthorized"
        )
          return { status };
        if (status === "http_401" || status === "http_403")
          return { status: "unauthorized" };
        return { status: "error" };
      },
    });
  }
  return rows;
}

/** The Agent snapshots its OpenAPI adapters at startup. Never check a previous URL on behalf of a new one. */
export function configuredAPIs(
  providers: InstanceTarget[],
  config: LoadedIntegrationsConfig,
  startup: LoadedIntegrationsConfig,
  env: NodeJS.ProcessEnv
) {
  const declared = new Map(
    config.services.serviceApis?.map((api) => [api.id, api])
  );
  const original = new Map(
    startup.services.serviceApis?.map((api) => [api.id, api])
  );
  const rows: InstanceTarget[] = [];
  for (const provider of providers) {
    if (
      !declared.has(provider.displayName) &&
      !original.has(provider.displayName)
    ) {
      const key = provider.displayName.toUpperCase();
      rows.push({
        ...provider,
        connection: [
          env[`THEBE_${key}_BASE_URL`],
          env[`${key}_BASE_URL`],
          env[`THEBE_${key}_TOKEN`],
          env[`${key}_TOKEN`],
        ],
      });
    }
  }
  for (const [id, api] of declared) {
    const active =
      JSON.stringify(original.get(id)) === JSON.stringify(api)
        ? providers.find((provider) => provider.displayName === id)
        : undefined;
    rows.push({
      id: `openapi:${id}`,
      displayName: id,
      serviceType: "openapi",
      source: config.serviceSources.serviceApis === "config" ? "config" : "env",
      connection: [
        api,
        Object.values(api.headersEnv ?? {}).map((name) => env[name]),
      ],
      check: active?.check,
      capabilities: active?.capabilities ?? [],
    });
  }
  return rows;
}

import type { ContainerInfoProvider } from "../capabilities/containers.ts";
import type { HomelabProviders } from "../capabilities/homelab.ts";
import type { MediaLibraryProvider } from "../capabilities/media.ts";
import type { MusicSourcesProvider } from "../capabilities/music-sources.ts";
import type { NavidromeProvider } from "../capabilities/navidrome.ts";
import type { CustomToolDefinition } from "../runtime/interface.ts";

function textResult(value: unknown): {
  content: [{ type: "text"; text: string }];
} {
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
  };
}

function asObj(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

export function createHomelabTools(options: {
  containers?: ContainerInfoProvider;
  homelab?: () => HomelabProviders;
  emby?: MediaLibraryProvider;
  jellyfin?: MediaLibraryProvider;
  navidrome?: NavidromeProvider;
  musicSources?: MusicSourcesProvider;
}): CustomToolDefinition[] {
  const tools: CustomToolDefinition[] = [];
  const getHomelab = () => options.homelab?.() ?? {};

  tools.push(
    {
      name: "container_power",
      label: "Container Power",
      description:
        "Start, stop, or restart one container on the configured container provider (requires approval).",
      requiresApproval: true,
      parameters: {
        type: "object",
        properties: {
          id: { type: "string", description: "Container ID" },
          action: {
            type: "string",
            enum: ["start", "stop", "restart"],
            description: "Power action",
          },
        },
        required: ["id", "action"],
      },
      async execute(_id, raw) {
        const args = asObj(raw);
        const id = typeof args.id === "string" ? args.id.trim() : "";
        const action = args.action;
        if (!id) throw new Error("id is required");
        if (!options.containers)
          throw new Error("Container provider unavailable");
        if (action === "start" && options.containers.startContainer) {
          await options.containers.startContainer(id);
        } else if (action === "stop" && options.containers.stopContainer) {
          await options.containers.stopContainer(id);
        } else if (
          action === "restart" &&
          options.containers.restartContainer
        ) {
          await options.containers.restartContainer(id);
        } else {
          throw new Error(
            `Unsupported container power action: ${String(action)}`
          );
        }
        return textResult({ ok: true, id, action });
      },
    },
    {
      name: "container_stats",
      label: "Container Stats",
      description: "Read live CPU, memory, and network stats for a container.",
      parameters: {
        type: "object",
        properties: { id: { type: "string", description: "Container ID" } },
        required: ["id"],
      },
      async execute(_id, raw) {
        const id = String(asObj(raw).id ?? "").trim();
        if (!id) throw new Error("id is required");
        if (!options.containers?.getContainerStats) {
          throw new Error("Container stats are not supported by this provider");
        }
        return textResult(await options.containers.getContainerStats(id));
      },
    },
    {
      name: "container_images",
      label: "Container Images",
      description: "List Docker/OCI images and update availability.",
      parameters: {
        type: "object",
        properties: { updatesOnly: { type: "boolean" } },
      },
      async execute(_id, raw) {
        if (!options.containers?.listImages) {
          throw new Error("Image listing is not supported by this provider");
        }
        return textResult({
          images: await options.containers.listImages(
            asObj(raw).updatesOnly === true
          ),
        });
      },
    },
    {
      name: "container_prune_images",
      label: "Prune Images",
      description:
        "Delete unused or dangling container images and reclaim disk space (requires approval).",
      requiresApproval: true,
      parameters: {
        type: "object",
        properties: {
          danglingOnly: {
            type: "boolean",
            description: "Default true (untagged layers only)",
          },
        },
      },
      async execute(_id, raw) {
        if (!options.containers?.pruneImages) {
          throw new Error("Image pruning is not supported by this provider");
        }
        const danglingOnly = asObj(raw).danglingOnly !== false;
        return textResult(await options.containers.pruneImages(danglingOnly));
      },
    },
    {
      name: "proxmox_overview",
      label: "Proxmox Overview",
      description:
        "Read Proxmox VE cluster nodes, QEMU VMs, and LXC containers status.",
      parameters: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["running", "stopped"] },
          query: { type: "string" },
          limit: { type: "number" },
        },
      },
      async execute(_id, raw) {
        const pve = getHomelab().proxmox;
        if (!pve) throw new Error("Proxmox VE is not configured");
        const args = asObj(raw);
        return textResult(
          await pve.overview({
            ...(args.status === "running" || args.status === "stopped"
              ? { status: args.status }
              : {}),
            ...(typeof args.query === "string" ? { query: args.query } : {}),
            ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
          })
        );
      },
    },
    {
      name: "portainer_overview",
      label: "Portainer Overview",
      description: "List Portainer endpoints, stacks, and container counts.",
      parameters: { type: "object", properties: {} },
      async execute() {
        const portainer = getHomelab().portainer;
        if (!portainer) throw new Error("Portainer is not configured");
        return textResult(await portainer.overview());
      },
    },
    {
      name: "portainer_stack_action",
      label: "Portainer Stack Action",
      description:
        "Start or stop a Portainer Compose stack (requires approval).",
      requiresApproval: true,
      parameters: {
        type: "object",
        properties: {
          idOrName: { type: "string" },
          action: { type: "string", enum: ["start", "stop"] },
        },
        required: ["idOrName", "action"],
      },
      async execute(_id, raw) {
        const portainer = getHomelab().portainer;
        if (!portainer) throw new Error("Portainer is not configured");
        const args = asObj(raw);
        const action = args.action === "stop" ? "stop" : "start";
        return textResult(
          await portainer.stackAction({
            idOrName: String(args.idOrName ?? ""),
            action,
          })
        );
      },
    },
    {
      name: "beszel_systems",
      label: "Beszel Host Telemetry",
      description:
        "Read CPU, memory, disk, and temperature metrics from Beszel.",
      parameters: {
        type: "object",
        properties: { query: { type: "string" } },
      },
      async execute(_id, raw) {
        const beszel = getHomelab().beszel;
        if (!beszel) throw new Error("Beszel is not configured");
        const q =
          typeof asObj(raw).query === "string"
            ? String(asObj(raw).query)
            : undefined;
        return textResult({ systems: await beszel.listSystems(q) });
      },
    },
    {
      name: "unifi_overview",
      label: "UniFi Network Overview",
      description:
        "Read UniFi WAN status, access points/switches, and client counts.",
      parameters: { type: "object", properties: {} },
      async execute() {
        const unifi = getHomelab().unifi;
        if (!unifi) throw new Error("UniFi is not configured");
        return textResult(await unifi.overview());
      },
    },
    {
      name: "dns_blocker_status",
      label: "DNS Blocker Status",
      description: "Read Pi-hole / AdGuard Home DNS filtering state.",
      parameters: {
        type: "object",
        properties: {
          service: { type: "string", enum: ["pihole", "adguard"] },
        },
      },
      async execute(_id, raw) {
        const hl = getHomelab();
        const svc = asObj(raw).service;
        const target =
          svc === "adguard"
            ? hl.adguard
            : svc === "pihole"
              ? hl.pihole
              : (hl.pihole ?? hl.adguard);
        if (!target)
          throw new Error("Neither Pi-hole nor AdGuard Home is configured");
        return textResult(await target.status());
      },
    },
    {
      name: "dns_blocker_pause",
      label: "Pause DNS Blocker",
      description:
        "Temporarily pause Pi-hole or AdGuard Home filtering (10-86400s, requires approval).",
      requiresApproval: true,
      parameters: {
        type: "object",
        properties: {
          service: { type: "string", enum: ["pihole", "adguard"] },
          durationSeconds: { type: "number" },
        },
        required: ["durationSeconds"],
      },
      async execute(_id, raw) {
        const hl = getHomelab();
        const args = asObj(raw);
        const svc = args.service;
        const target =
          svc === "adguard"
            ? hl.adguard
            : svc === "pihole"
              ? hl.pihole
              : (hl.pihole ?? hl.adguard);
        if (!target)
          throw new Error("Neither Pi-hole nor AdGuard Home is configured");
        const sec = Number(args.durationSeconds ?? 300);
        return textResult(await target.pause(Number.isFinite(sec) ? sec : 300));
      },
    },
    {
      name: "media_subtitle_tracks",
      label: "Media Subtitle Tracks",
      description:
        "Inspect audio and subtitle stream tracks for an Emby or Jellyfin media item.",
      parameters: {
        type: "object",
        properties: {
          service: { type: "string", enum: ["emby", "jellyfin"] },
          itemId: { type: "string", description: "Media item ID" },
        },
        required: ["itemId"],
      },
      async execute(_id, raw) {
        const args = asObj(raw);
        const itemId = String(args.itemId ?? "").trim();
        if (!itemId) throw new Error("itemId is required");
        const svc =
          args.service === "jellyfin"
            ? options.jellyfin
            : args.service === "emby"
              ? options.emby
              : (options.emby ?? options.jellyfin);
        if (!svc) throw new Error("Neither Emby nor Jellyfin is configured");
        const detail = await svc.getItem(itemId);
        return textResult(detail);
      },
    },
    {
      name: "navidrome_lyrics_search",
      label: "Navidrome Lyrics Search",
      description:
        "Fetch a Navidrome track's metadata and search external music sources for matching lyrics.",
      parameters: {
        type: "object",
        properties: {
          songId: { type: "string" },
          query: { type: "string" },
        },
        required: ["query"],
      },
      async execute(_id, raw) {
        const args = asObj(raw);
        const query = String(args.query ?? "").trim();
        const songId =
          typeof args.songId === "string" ? args.songId.trim() : "";
        if (!query && !songId) throw new Error("query or songId is required");
        const lyrics =
          songId && options.navidrome
            ? await options.navidrome.getLyrics(songId).catch(() => undefined)
            : undefined;
        const matches =
          query && options.navidrome
            ? await options.navidrome.search(query, 5).catch(() => undefined)
            : undefined;
        return textResult({
          ...(lyrics ? { lyrics } : {}),
          ...(matches ? { matches } : {}),
        });
      },
    }
  );

  return tools;
}

import { describe, expect, it, vi } from "vitest";
import { createHomelabTools } from "../../../src/agent/tools/homelab-tools.ts";

describe("createHomelabTools", () => {
  it("registers lifecycle, infra, media subtitle, and navidrome lyrics tools", async () => {
    const startContainer = vi.fn(async (_id: string): Promise<void> => {});
    const getContainerStats = vi.fn(async () => ({
      id: "c1",
      cpuPercent: 12.5,
      memUsageBytes: 1024,
      memLimitBytes: 4096,
      memPercent: 25,
      pids: 4,
    }));
    const overview = vi.fn(async () => ({
      nodes: [{ node: "pve1", status: "online", cpu: 0.1 }],
      guests: [],
    }));
    const pauseDns = vi.fn(async (durationSeconds: number) => ({
      service: "pihole" as const,
      enabled: false,
      blocking: false,
      pausedSeconds: durationSeconds,
    }));
    const getLyrics = vi.fn(async (songId: string) => ({
      id: songId,
      title: "Track One",
      artist: "Artist",
      synced: false,
      lines: [{ text: "[00:01.00]Hello" }],
    }));

    const tools = createHomelabTools({
      containers: {
        listContainers: async () => [],
        inspectContainer: async () => {
          throw new Error("unused");
        },
        getContainerLogs: async () => "",
        getStatusSummary: async () => ({
          totalContainers: 1,
          runningContainers: 1,
          pausedContainers: 0,
          exitedContainers: 0,
          lastUpdated: 1,
        }),
        startContainer,
        getContainerStats,
      },
      homelab: () => ({
        proxmox: { overview },
        pihole: {
          service: "pihole" as const,
          status: async () => ({
            service: "pihole" as const,
            enabled: true,
            blocking: true,
            queriesToday: 100,
            blockedToday: 10,
            percentBlocked: 10,
          }),
          pause: pauseDns,
        },
      }),
      navidrome: {
        service: "navidrome",
        listLibrary: async () => {
          throw new Error("unused");
        },
        search: async () => ({ artists: [], albums: [], songs: [] }),
        getArtist: async () => undefined,
        getLyrics,
        getPlaybackQueue: async () => {
          throw new Error("unused");
        },
        createPlaylist: async () => undefined,
        updatePlaylist: async () => {},
        deletePlaylist: async () => {},
      },
    });

    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(byName.has("container_power")).toBe(true);
    expect(byName.has("container_stats")).toBe(true);
    expect(byName.has("proxmox_overview")).toBe(true);
    expect(byName.has("dns_blocker_pause")).toBe(true);
    expect(byName.has("media_subtitle_tracks")).toBe(true);
    expect(byName.has("navidrome_lyrics_search")).toBe(true);

    const powerOut = await byName
      .get("container_power")!
      .execute("tc-1", { id: "c1", action: "start" });
    expect(startContainer).toHaveBeenCalledWith("c1");
    expect(JSON.parse(powerOut.content[0]!.text)).toMatchObject({
      ok: true,
      action: "start",
    });

    const pveOut = await byName.get("proxmox_overview")!.execute("tc-2", {});
    expect(overview).toHaveBeenCalledTimes(1);
    expect(JSON.parse(pveOut.content[0]!.text)).toMatchObject({
      nodes: [{ node: "pve1" }],
    });

    const dnsOut = await byName
      .get("dns_blocker_pause")!
      .execute("tc-3", { service: "pihole", durationSeconds: 300 });
    expect(pauseDns).toHaveBeenCalledWith(300);
    expect(JSON.parse(dnsOut.content[0]!.text)).toMatchObject({
      blocking: false,
    });

    const lyricsOut = await byName
      .get("navidrome_lyrics_search")!
      .execute("tc-4", { songId: "song-1", query: "Track" });
    expect(getLyrics).toHaveBeenCalledWith("song-1");
    expect(JSON.parse(lyricsOut.content[0]!.text)).toMatchObject({
      lyrics: { lines: [{ text: "[00:01.00]Hello" }] },
    });
  });
});

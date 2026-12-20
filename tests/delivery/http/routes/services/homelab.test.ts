import { describe, expect, it, vi } from "vitest";
import type { ContainerInfoProvider } from "../../../../../src/agent/capabilities/containers.ts";
import { createThebeApp } from "../../../../../src/app/create.ts";
import { createHomelabService } from "../../../../../src/app/services/homelab-service.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";

describe("Homelab HTTP routes", () => {
  it("lists containers, stats, logs, runs power/prune/stack/dns actions, and checks quiesce", async () => {
    const startContainer = vi.fn(async () => {});
    const stopContainer = vi.fn(async () => {});
    const restartContainer = vi.fn(async () => {});
    const pruneImages = vi.fn(async () => ({
      deletedCount: 2,
      spaceReclaimedBytes: 1024 * 1024,
    }));
    const provider: ContainerInfoProvider = {
      listContainers: async () => [
        {
          id: "c1",
          name: "jellyfin",
          image: "jellyfin/jellyfin:latest",
          state: "running",
          status: "Up 2 hours",
          created: 1,
        },
      ],
      inspectContainer: async () => {
        throw new Error("unused");
      },
      getContainerLogs: async () => "server listening on 8096",
      getStatusSummary: async () => ({
        totalContainers: 1,
        runningContainers: 1,
        pausedContainers: 0,
        exitedContainers: 0,
        lastUpdated: 1,
      }),
      startContainer,
      stopContainer,
      restartContainer,
      getContainerStats: async () => ({
        cpuPercent: 4.5,
        memoryBytes: 256 * 1024 * 1024,
      }),
      pruneImages,
    };

    const pauseFn = vi.fn(async () => ({
      service: "pihole" as const,
      enabled: false,
    }));
    const stackFn = vi.fn(async () => ({
      ok: true,
      name: "media",
      status: "active",
    }));

    const homelabService = createHomelabService({
      containers: () => provider,
      homelab: () => ({
        proxmox: {
          overview: async () => ({
            nodes: [{ node: "pve1", status: "online", cpu: 0.12 }],
            guests: [
              {
                vmid: 101,
                name: "nas-vm",
                type: "qemu",
                node: "pve1",
                status: "running",
              },
            ],
          }),
        },
        portainer: {
          overview: async () => ({
            endpointsCount: 1,
            runningContainers: 5,
            totalContainers: 6,
            stacks: [{ id: 1, name: "media", status: "active", endpointId: 1 }],
          }),
          stackAction: stackFn,
        },
        pihole: {
          service: "pihole",
          status: async () => ({ service: "pihole", enabled: true }),
          pause: pauseFn,
        },
      }),
    });

    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider,
      homelabService,
    });

    const ovRes = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/homelab/overview")
    );
    expect(ovRes.status).toBe(200);
    const ov = (await ovRes.json()) as {
      configured: { proxmox: boolean; portainer: boolean; pihole: boolean };
      proxmox: { guests: Array<{ name: string }> };
    };
    expect(ov.configured.proxmox).toBe(true);
    expect(ov.proxmox.guests[0]?.name).toBe("nas-vm");

    const cRes = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/homelab/containers")
    );
    expect(cRes.status).toBe(200);
    const cBody = (await cRes.json()) as {
      containers: Array<{ name: string }>;
      capabilities: {
        canStartStop: boolean;
        canStats: boolean;
        canPrune: boolean;
      };
    };
    expect(cBody.containers[0]?.name).toBe("jellyfin");
    expect(cBody.capabilities.canStartStop).toBe(true);

    const inspect = vi.spyOn(provider, "listContainers");
    const requestInspection = () =>
      app.handler.handle(
        new Request(
          "http://127.0.0.1:8787/v1/homelab/containers?view=inspection"
        )
      );
    expect(await (await requestInspection()).json()).toEqual({
      ok: true,
      inspection: true,
      containers: [{ name: "jellyfin", state: "running" }],
    });
    expect(inspect).toHaveBeenCalledWith({ inspection: true });
    const compact = await app.handler.handle(
      new Request(
        "http://127.0.0.1:8787/v1/homelab/containers?view=inspection&format=summary"
      )
    );
    const summary = await compact.json();
    expect(summary).toMatchObject({
      inspection: true,
      summary: { total: 1, unknown: 1, stopped: 0, unhealthy: 0 },
    });
    expect(summary).not.toHaveProperty("containers");
    expect(JSON.stringify(summary)).not.toContain("jellyfin");
    inspect.mockRejectedValueOnce(new Error("partial list"));
    expect((await requestInspection()).ok).toBe(false);

    const statsRes = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/homelab/containers/c1/stats")
    );
    expect(statsRes.status).toBe(200);

    const actRes = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/homelab/containers/c1/action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "stop" }),
      })
    );
    expect(actRes.status).toBe(200);
    expect(stopContainer).toHaveBeenCalledWith("c1");

    const pruneRes = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/homelab/containers/prune-images", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ danglingOnly: true }),
      })
    );
    expect(pruneRes.status).toBe(200);
    expect(pruneImages).toHaveBeenCalledWith(true);

    const stackRes = await app.handler.handle(
      new Request(
        "http://127.0.0.1:8787/v1/homelab/portainer/stacks/1/action",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "start" }),
        }
      )
    );
    expect(stackRes.status).toBe(200);
    expect(stackFn).toHaveBeenCalledWith({ idOrName: "1", action: "start" });

    const dnsRes = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/homelab/dns/pihole/pause", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ durationSeconds: 300 }),
      })
    );
    expect(dnsRes.status).toBe(200);
    expect(pauseFn).toHaveBeenCalledWith(300);

    await app.agent.quiesce();
    const qRes = await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/homelab/dns/pihole/pause", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ durationSeconds: 300 }),
      })
    );
    expect(qRes.status).toBe(503);
  });
});

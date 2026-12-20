import { expect, it, vi } from "vitest";
import {
  createAdguardProvider,
  createBeszelProvider,
  createPiholeProvider,
  createProxmoxProvider,
} from "../../../src/plugins/infrastructure/homelab/infra.ts";
import { createFakeRuntime } from "../../support/runtime/index.ts";
import { createThebeApp } from "../../../src/app/create.ts";
import { createHomelabService } from "../../../src/app/services/homelab-service.ts";

function fixture(totalItems?: number) {
  const hosts = Array.from({ length: 100 }, (_, i) => ({
    name: "host-" + i,
    id: i,
    status: i < 98 ? "up" : i === 98 ? "paused" : "down",
    host: "private",
    info: { dp: 92 },
  }));
  const guests = Array.from({ length: 110 }, (_, i) => ({
    type: "qemu",
    vmid: i + 100,
    status: i === 109 ? "stopped" : "running",
    name: "vm-" + i,
  }));
  const read = vi.fn(
    async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      if (init?.method && init.method !== "GET") throw Error("write");
      switch (path) {
        case "/api/dns/blocking":
          return Response.json({ blocking: "unknown" });
        case "/control/status":
          return Response.json({ protection_enabled: false });
        case "/api/collections/systems/records":
          return Response.json({ items: hosts, totalItems });
        case "/api2/json/nodes":
          return Response.json({ data: [] });
        case "/api2/json/cluster/resources":
          return Response.json({
            data: [...guests, { type: "lxc", status: "stopped", template: 1 }],
          });
        default:
          throw Error("unexpected provider read");
      }
    }
  );
  const options = { baseUrl: "https://private.invalid", fetch: read };
  const provider = {
    listContainers: async () => [],
    inspectContainer: async () => {
      throw Error();
    },
    getContainerLogs: async () => "",
    getStatusSummary: async () => {
      throw Error();
    },
  };
  const homelabService = createHomelabService({
    containers: () => provider,
    media: {
      emby: {
        listLibraries: async () => [{ id: "private", title: "private" }],
        listRecent: async () => {
          throw Error("private");
        },
      },
      jellyfin: {
        listLibraries: async () => [],
        listRecent: async () =>
          Array.from({ length: 10 }, (_, i) => ({
            id: "private",
            title: "film" + i,
          })),
      },
    },
    homelab: () => ({
      proxmox: createProxmoxProvider(options),
      beszel: createBeszelProvider(options),
      adguard: createAdguardProvider(options),
      pihole: createPiholeProvider(options),
    }),
  });
  const runtime = createFakeRuntime().runtime;
  const create = vi.spyOn(runtime, "createSession");
  const app = createThebeApp({ runtime, provider, homelabService });
  const get = (scope: string) =>
    app.handler.handle(
      new Request("http://localhost/v1/homelab/inspection?scope=" + scope)
    );
  return { get, read, create };
}

it("keeps partial media reads, strips ids and ignores stale disk readings", async () => {
  const { get, create, read } = fixture();
  expect(await (await get("media")).json()).toEqual({
    checks: [
      { service: "emby", libraries: 1, recent: null },
      {
        service: "jellyfin",
        libraries: 0,
        recent: ["film0", "film1", "film2", "film3", "film4"],
      },
    ],
  });
  expect(read).not.toHaveBeenCalled();
  const result = await (await get("disks")).json();
  expect(result).toMatchObject({
    checks: [
      {
        limited: true,
        hosts: expect.arrayContaining([
          { name: "host-0", percent: 92 },
          { name: "host-99", percent: null },
        ]),
      },
    ],
  });
  expect(create).not.toHaveBeenCalled();
});

it("scopes DNS reads and preserves a valid disabled result alongside an unknown one", async () => {
  const { get, read, create } = fixture();
  expect((await get("all")).status).toBe(400);
  expect(await (await get("dns")).json()).toEqual({
    checks: [
      { service: "pihole", unavailable: true },
      { service: "adguard", enabled: false },
    ],
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(create).not.toHaveBeenCalled();
});

it("counts the last guest beyond the regular cap and excludes templates", async () => {
  const { get, read } = fixture();
  expect(await (await get("proxmox")).json()).toEqual({
    checks: [
      {
        service: "proxmox",
        total: 110,
        active: 109,
        inactive: 1,
        other: 0,
        limited: false,
        examples: ["vm-109"],
      },
    ],
  });
  expect(read).toHaveBeenCalledTimes(1);
});

it("uses the reported total when exactly one full page exists", async () => {
  const { get } = fixture(100);
  expect(await (await get("beszel")).json()).toMatchObject({
    checks: [{ limited: false }],
  });
});

it("signals a full Beszel page and separates ambiguous statuses from outages", async () => {
  const { get, read } = fixture();
  expect(await (await get("beszel")).json()).toEqual({
    checks: [
      {
        service: "beszel",
        total: 100,
        active: 98,
        inactive: 1,
        other: 1,
        limited: true,
        examples: ["host-99"],
      },
    ],
  });
  expect(read).toHaveBeenCalledTimes(1);
});

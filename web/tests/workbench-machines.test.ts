import { describe, expect, it } from "vitest";
import { AdminApiError } from "../admin/shared/api.ts";
import type { AdminApi, Json } from "../admin/shared/types.ts";
import {
  Changed,
  UnknownResult,
  containerBase,
  controls,
  failure,
  host,
  logLines,
  machineBase,
  power,
  prune,
  saveMachine,
  services,
} from "../admin/pages/resources/MachinesData.ts";
import {
  applyConfig,
  configPatch,
  configuration,
  testConfig,
} from "../admin/pages/resources/MachinesConfig.ts";

function fixture() {
  const target = {
    instanceId: "a",
    serviceType: "docker_proxy",
    status: "online",
    connectionRevision: "r",
    capabilities: ["container_list", "container_restart"],
  };
  const instances = [target];
  const row = {
    id: "abc",
    name: "db",
    state: "running",
    image: "db:1",
    created: 3,
  };
  const inventory = {
    ok: true,
    containers: [row],
    capabilities: { canStartStop: true, canPrune: true },
    images: [{ id: "d1", sizeBytes: 42 }],
  };
  const writes: Json[] = [];
  const api: AdminApi = async (path, method, body) => {
    if (path === "/v1/instances") return { instances };
    if (path === containerBase) return inventory;
    if (method === "POST") {
      writes.push({ path, body });
      if (path === "/v1/action")
        return {
          ...(body as Json),
          receiptId: "r",
          action: { status: "succeeded" },
          verification: { status: "passed" },
        };
      if (path === containerBase + "/prune-images")
        return { ok: true, deletedCount: 1, spaceReclaimedBytes: 42 };
      if (path === containerBase + "/abc/action") {
        row.state = "exited";
        return { ok: true, id: "abc", action: "stop" };
      }
    }
    return {};
  };
  return { api, target, instances, row, writes, inventory };
}
const active = () => true;
describe("machine action safeguards", () => {
  it("requires a single online instance and the advertised capabilities", async () => {
    const { api, target, instances, inventory } = fixture();
    const data = await host(api);
    const row = data.inventory!.rows[0]!;
    expect(controls(data, row)).toEqual(["stop", "restart"]);
    inventory.capabilities.canStartStop = false;
    expect(controls(await host(api), row)).toEqual(["restart"]);
    instances.push({ ...target, instanceId: "b" });
    expect(controls(await host(api), row)).toEqual([]);
    instances.pop();
    target.status = "offline";
    expect(controls(await host(api), row)).toEqual([]);
  });
  it("aborts before writing on pause, instance revision change, container replacement, or lost permissions", async () => {
    const { api, target, row, writes, inventory } = fixture();
    const data = await host(api),
      selected = data.inventory!.rows[0]!;
    await expect(
      power(api, data, selected, "stop", () => false)
    ).rejects.toThrow(Changed);
    target.connectionRevision = "r2";
    await expect(power(api, data, selected, "stop", active)).rejects.toThrow(
      Changed
    );
    target.connectionRevision = "r";
    row.created++;
    await expect(power(api, data, selected, "stop", active)).rejects.toThrow(
      Changed
    );
    row.created--;
    inventory.capabilities.canStartStop = false;
    await expect(power(api, data, selected, "stop", active)).rejects.toThrow(
      Changed
    );
    expect(writes).toEqual([]);
  });
  it("matches approval, receipt and target for restart and verifies direct stop by reading state", async () => {
    const { api, writes } = fixture();
    const data = await host(api),
      row = data.inventory!.rows[0]!;
    await expect(power(api, data, row, "restart", active)).rejects.toThrow(
      Changed
    );
    await expect(power(api, data, row, "restart", active, "k")).resolves.toBe(
      true
    );
    expect(writes).toMatchObject([
      {
        path: "/v1/action",
        body: {
          actionId: "container_restart",
          idempotencyKey: "k",
          resource: { id: row.id, instanceId: "a" },
          approval: { client: "web", approved: true },
        },
      },
    ]);
    const wrong: AdminApi = async (...args) =>
      args[0] === "/v1/action"
        ? { ...(await api(...args)), idempotencyKey: "other" }
        : api(...args);
    await expect(
      power(wrong, data, row, "restart", active, "k2")
    ).rejects.toThrow(UnknownResult);
    await expect(power(api, data, row, "stop", active)).resolves.toBe(true);
  });
  it("requests only dangling images from a stable inventory and never retries a timeout", async () => {
    const { api, writes, inventory } = fixture();
    const data = await host(api);
    inventory.images.push({ id: "d2", sizeBytes: 24 });
    await expect(prune(api, data, active)).rejects.toThrow(Changed);
    inventory.images.pop();
    const offline: AdminApi = async (...args) => {
      const response = await api(...args);
      if (args[1] === "POST") throw new Error("timeout");
      return response;
    };
    await expect(prune(offline, data, active)).rejects.toThrow("timeout");
    expect(writes).toEqual([
      { path: containerBase + "/prune-images", body: { danglingOnly: true } },
    ]);
  });
  it("checks the prior machine label and reads back a confirmed reassignment", async () => {
    const row = { id: "mcp:a", machine: "host", via: "mcp" };
    const api: AdminApi = async (path, method, data) => {
      if (method === "PATCH") {
        expect(path).toBe(machineBase + "/mcp%3Aa");
        row.machine = String((data as Json).machine);
        return { ok: true };
      }
      return { services: [row] };
    };
    const [before] = await services(api);
    await saveMachine(api, before!, "new", active);
    await expect(saveMachine(api, before!, "stale", active)).rejects.toThrow(
      Changed
    );
    expect(row.machine).toBe("new");
  });
});
describe("revisioned machine settings", () => {
  it("preserves unrelated storage, never echoes secrets, and requires fresh credentials on a URL change", async () => {
    const initial = {
      source: "config",
      revision: "r",
      issues: [],
      default: "d",
      backends: [
        {
          id: "d",
          type: "webdav",
          url: "https://dav",
          hasPassword: true,
          password: "raw",
        },
        { id: "s", type: "local", roots: ["/data"] },
      ],
    };
    const config = await configuration(async () => initial, "storage");
    expect(JSON.stringify(config)).not.toContain("raw");
    const d = config.items[0]!,
      next = { ...d, address: "https://new" };
    expect(() => configPatch(config, next, "save")).toThrow(Changed);
    expect(configPatch(config, next, "save", { password: "fresh" })).toEqual({
      revision: "r",
      backends: [
        { id: "d", type: "webdav", url: "https://new", password: "fresh" },
        initial.backends[1],
      ],
    });
    expect(configPatch(config, d, "delete")).toEqual({
      revision: "r",
      backends: [initial.backends[1]],
      default: null,
    });
    for (const data of [
      { source: "env" },
      { revision: "" },
      { issues: ["bad"] },
    ]) {
      const blocked = await configuration(
        async () => ({ ...initial, ...data }),
        "storage"
      );
      expect(() => configPatch(blocked, d, "delete")).toThrow(Changed);
    }
  });
  it("patches a single integration and refuses environment writes or incomplete responses", async () => {
    const config = await configuration(
      async () => ({
        revision: "v",
        issues: [],
        hotReload: { aria2: false },
        serviceSources: { aria2: "config", qbittorrent: "env" },
        services: {
          aria2: { baseUrl: "https://rpc", hasSecret: true, secret: "private" },
        },
      }),
      "integrations"
    );
    const rpc = config.items.find((item) => item.id === "aria2")!;
    expect(configPatch(config, rpc, "save")).toEqual({
      revision: "v",
      services: { aria2: { baseUrl: "https://rpc" } },
    });
    expect(() =>
      configPatch(config, { ...rpc, address: "https://other" }, "save")
    ).toThrow(Changed);
    expect(() =>
      configPatch(
        config,
        config.items.find((item) => item.id === "qbittorrent")!,
        "delete"
      )
    ).toThrow(Changed);
    await expect(
      applyConfig(
        async () => ({ revision: "v2" }),
        config,
        rpc,
        "delete",
        {},
        false
      )
    ).rejects.toThrow(UnknownResult);
    await expect(
      testConfig(async () => ({ service: "other", ok: true }), config, rpc)
    ).rejects.toThrow(UnknownResult);
  });
  it("filters credential-shaped logs and reports only a local summary for server failures", () => {
    expect(
      logLines(
        "healthy\npassword=raw\nAuthorization: Bearer raw\nhttps://user:raw@host/\n"
      )
    ).toContain("healthy");
    expect(
      logLines(
        "password=raw\nAuthorization: Bearer raw\nhttps://user:raw@host/"
      )
    ).not.toContain("raw");
    expect(logLines("-----BEGIN PRIVATE KEY-----\nraw")).not.toContain("raw");
    expect(failure(new AdminApiError(403, "raw"), (_, en) => en)).toBe(
      "Owner access required."
    );
  });
});

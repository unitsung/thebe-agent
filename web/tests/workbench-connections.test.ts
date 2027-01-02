import type { AdminApi } from "../admin/shared/types.ts";
import { describe, expect, it } from "vitest";
import { AdminApiError } from "../admin/shared/api.ts";
import {
  applyConfig,
  addServices,
  configPatch,
  configuration,
  testConfig,
} from "../admin/pages/connections/config.ts";
import {
  Changed,
  UnknownResult,
  failure,
} from "../admin/pages/connections/errors.ts";
describe("revisioned connection settings", () => {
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
  it("reports only a local summary for server failures", () => {
    expect(failure(new AdminApiError(403, "raw"), (_, en) => en)).toBe(
      "Owner access required."
    );
  });
});

describe("one-click add", () => {
  it("saves only the address of services that are not configured", async () => {
    const calls: unknown[] = [];
    const api: AdminApi = async (path, method, body) => {
      calls.push([path, method, body]);
      return method === "PUT"
        ? { revision: "b", serviceSources: { mediary: "config" } }
        : {
            revision: "a",
            issues: [],
            services: { cloudsaver: { baseUrl: "http://192.168.1.9:8008" } },
            serviceSources: { mediary: "none", cloudsaver: "config" },
            hotReload: { mediary: true, cloudsaver: true },
          };
    };
    const config = await configuration(api, "integrations");
    await addServices(api, config, [
      { service: "mediary", url: "http://192.168.1.5:3000" },
      { service: "cloudsaver", url: "http://192.168.1.5:8008" },
    ]);
    expect(calls.at(-1)).toEqual([
      "/v1/settings/integrations",
      "PUT",
      {
        revision: "a",
        services: { mediary: { baseUrl: "http://192.168.1.5:3000" } },
      },
    ]);
  });
});

import { describe, expect, it } from "vitest";
import {
  discoverServices,
  localHosts,
  privateIpv4,
} from "../../../src/app/services/service-discovery.ts";

const html = (title: string) => new Response(`<title>${title}</title>`);

describe("service discovery", () => {
  it("names services by their landing page and prefers the LAN address", async () => {
    const result = await discoverServices({
      hosts: ["127.0.0.1", "192.168.1.5"],
      isOpen: async (_host, port) => port === 8008 || port === 13000,
      fetchImpl: async (input, init) => {
        expect(new Headers(init?.headers).has("authorization")).toBe(false);
        const url = new URL(String(input));
        if (url.port === "13000") return html("巡影 · Mediary");
        return url.hostname === "192.168.1.5"
          ? html("CloudSaver")
          : html("Something else");
      },
    });
    expect(result.found).toEqual([
      { service: "mediary", url: "http://192.168.1.5:13000" },
      { service: "cloudsaver", url: "http://192.168.1.5:8008" },
    ]);
  });

  it("drops addresses where a proxy accepts every port", async () => {
    const result = await discoverServices({
      hosts: ["192.168.1.9"],
      isOpen: async () => true,
      fetchImpl: async () => {
        throw new Error("must not be requested");
      },
    });
    expect(result.found).toEqual([]);
  });

  it("does not follow a redirect to another host", async () => {
    const seen: string[] = [];
    const result = await discoverServices({
      hosts: ["192.168.1.5"],
      isOpen: async (_host, port) => port === 8080,
      fetchImpl: async (input) => {
        seen.push(String(input));
        return new Response(null, {
          status: 302,
          headers: { location: "http://example.com/" },
        });
      },
    });
    expect(result.found).toEqual([]);
    expect(seen).toEqual(["http://192.168.1.5:8080/"]);
  });

  it("scans only private networks and skips virtual adapters", () => {
    expect(privateIpv4("192.168.1.35")).toBe(true);
    expect(privateIpv4("8.8.8.8")).toBe(false);
    expect(privateIpv4("192.168.1.999")).toBe(false);
    const address = (value: string) => [
      { address: value, family: "IPv4", internal: false } as never,
    ];
    const hosts = localHosts({
      Ethernet: address("192.168.1.20"),
      "vEthernet (WSL)": address("172.20.0.1"),
      Public: address("1.2.3.4"),
    });
    expect(hosts).toHaveLength(255);
    expect(hosts).toContain("192.168.1.35");
  });
});

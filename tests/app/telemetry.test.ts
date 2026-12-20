import { describe, expect, it } from "vitest";
import {
  computeCpuPercent,
  parseDarwinGpuUtilization,
  parseDarwinMemoryUsedBytes,
  parseDarwinNetBytes,
  parseLinuxNetBytes,
  sampleHostTelemetry,
} from "../../src/app/telemetry.ts";

describe("host telemetry parsers", () => {
  it("computes CPU utilization percent from tick deltas", () => {
    expect(
      computeCpuPercent({ idle: 100, total: 200 }, { idle: 150, total: 300 })
    ).toBe(50);
    expect(
      computeCpuPercent({ idle: 100, total: 200 }, { idle: 100, total: 200 })
    ).toBe(0);
  });

  it("parses macOS IOAccelerator GPU utilization", () => {
    const sample =
      '    "PerformanceStatistics" = {"Device Utilization %"=35,"Renderer Utilization %"=21}\n' +
      '    "PerformanceStatistics" = {"Device Utilization %"=12}';
    expect(parseDarwinGpuUtilization(sample)).toBe(35);
    expect(parseDarwinGpuUtilization("no gpu here")).toBeNull();
  });

  it("parses macOS netstat -ibn and Linux /proc/net/dev byte totals excluding loopback", () => {
    const darwin = [
      "Name  Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll",
      "lo0   16384 <Link#1>                       5456322     0 2671062524  5456322     0 2671062524     0",
      "en0   1500  <Link#4>    32:af:ef:ea:02:b1     1000     0     500000      800     0     120000     0",
      "en1   1500  <Link#5>    36:0a:23:05:f9:c0      200     0      50000      100     0      10000     0",
    ].join("\n");
    expect(parseDarwinNetBytes(darwin)).toEqual({
      rxBytes: 550000,
      txBytes: 130000,
    });

    const linux = [
      "Inter-|   Receive                                                |  Transmit",
      " face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed",
      "    lo: 9999999   1000    0    0    0     0          0         0  9999999   1000    0    0    0     0       0          0",
      "  eth0:  400000    500    0    0    0     0          0         0   250000    300    0    0    0     0       0          0",
    ].join("\n");
    expect(parseLinuxNetBytes(linux)).toEqual({
      rxBytes: 400000,
      txBytes: 250000,
    });
  });

  it("parses macOS vm_stat used memory matching Activity Monitor", () => {
    const sample = [
      "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
      "Pages wired down:                             100.",
      "Pages purgeable:                               10.",
      "Anonymous pages:                              210.",
      "Pages occupied by compressor:                  50.",
    ].join("\n");
    expect(parseDarwinMemoryUsedBytes(sample)).toBe(350 * 16384);
  });

  it("samples live host telemetry cleanly", async () => {
    const sample = await sampleHostTelemetry();
    expect(sample.hostname.length).toBeGreaterThan(0);
    expect(sample.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(sample.cpuPercent).toBeGreaterThanOrEqual(0);
    expect(sample.cpuPercent).toBeLessThanOrEqual(100);
    expect(sample.memoryTotalBytes).toBeGreaterThan(0);
    expect(sample.diskTotalBytes).toBeGreaterThan(0);
    expect(sample.rxBytesPerSec).toBeGreaterThanOrEqual(0);
    expect(sample.txBytesPerSec).toBeGreaterThanOrEqual(0);
  });
});

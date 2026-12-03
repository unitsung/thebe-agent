import { execFile } from "node:child_process";
import { readFile, statfs } from "node:fs/promises";
import os from "node:os";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface HostTelemetry {
  hostname: string;
  uptimeSeconds: number;
  cpuPercent: number;
  memoryPercent: number;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  diskPercent: number | null;
  diskUsedBytes: number | null;
  diskTotalBytes: number | null;
  gpuPercent: number | null;
  rxBytesPerSec: number;
  txBytesPerSec: number;
  sampledAt: string;
}

interface CpuTotals {
  idle: number;
  total: number;
}

interface NetTotals {
  rxBytes: number;
  txBytes: number;
}

function readCpuTotals(): CpuTotals {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

export function computeCpuPercent(prev: CpuTotals, next: CpuTotals): number {
  const totalDelta = next.total - prev.total;
  const idleDelta = next.idle - prev.idle;
  if (totalDelta <= 0) return 0;
  const busy = Math.max(0, totalDelta - idleDelta);
  return Math.min(100, Math.round((busy / totalDelta) * 1000) / 10);
}

export function parseDarwinMemoryUsedBytes(stdout: string): number | null {
  const pageMatch = stdout.match(/page size of (\d+) bytes/i);
  const pageSize = pageMatch ? Number(pageMatch[1]) : 4096;
  if (!Number.isFinite(pageSize) || pageSize <= 0) return null;

  const readPages = (label: string): number => {
    const match = stdout.match(new RegExp(`${label}:\\s+(\\d+)\\.`));
    return match ? Number(match[1]) : 0;
  };

  const anonymous = readPages("Anonymous pages");
  const purgeable = readPages("Pages purgeable");
  const wired = readPages("Pages wired down");
  const compressed = readPages("Pages occupied by compressor");
  if (anonymous === 0 && wired === 0 && compressed === 0) return null;

  const usedPages = Math.max(0, anonymous - purgeable) + wired + compressed;
  return usedPages * pageSize;
}

export function parseDarwinGpuUtilization(stdout: string): number | null {
  const matches = stdout.matchAll(/"Device Utilization %"\s*=\s*(\d+)/g);
  let maxVal: number | null = null;
  for (const match of matches) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
      maxVal = maxVal === null ? parsed : Math.max(maxVal, parsed);
    }
  }
  return maxVal;
}

export function parseDarwinNetBytes(stdout: string): NetTotals {
  let rxBytes = 0;
  let txBytes = 0;
  const seen = new Set<string>();
  for (const rawLine of stdout.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("Name")) continue;
    const cols = line.split(/\s+/);
    if (cols.length < 10) continue;
    const iface = cols[0] ?? "";
    const network = cols[2] ?? "";
    if (!network.startsWith("<Link#") || iface.startsWith("lo")) continue;
    if (seen.has(iface)) continue;
    seen.add(iface);
    // Columns with Address present: Name Mtu Network Address Ipkts Ierrs Ibytes Opkts Oerrs Obytes [Coll]
    // Columns without Address:      Name Mtu Network         Ipkts Ierrs Ibytes Opkts Oerrs Obytes [Coll]
    const hasAddress = cols.length >= 11;
    const ibytesIdx = hasAddress ? 6 : 5;
    const obytesIdx = hasAddress ? 9 : 8;
    const rx = Number(cols[ibytesIdx]);
    const tx = Number(cols[obytesIdx]);
    if (Number.isFinite(rx) && rx >= 0) rxBytes += rx;
    if (Number.isFinite(tx) && tx >= 0) txBytes += tx;
  }
  return { rxBytes, txBytes };
}

export function parseLinuxNetBytes(content: string): NetTotals {
  let rxBytes = 0;
  let txBytes = 0;
  for (const rawLine of content.split("\n")) {
    const colon = rawLine.indexOf(":");
    if (colon === -1) continue;
    const iface = rawLine.slice(0, colon).trim();
    if (!iface || iface === "lo") continue;
    const cols = rawLine
      .slice(colon + 1)
      .trim()
      .split(/\s+/);
    if (cols.length < 9) continue;
    const rx = Number(cols[0]);
    const tx = Number(cols[8]);
    if (Number.isFinite(rx) && rx >= 0) rxBytes += rx;
    if (Number.isFinite(tx) && tx >= 0) txBytes += tx;
  }
  return { rxBytes, txBytes };
}

async function readHostNetTotals(): Promise<NetTotals | null> {
  try {
    if (process.platform === "darwin") {
      const { stdout } = await execFileAsync("netstat", ["-ibn"], {
        timeout: 1500,
        maxBuffer: 1024 * 1024,
      });
      return parseDarwinNetBytes(stdout);
    }
    if (process.platform === "linux") {
      const content = await readFile("/proc/net/dev", "utf8");
      return parseLinuxNetBytes(content);
    }
  } catch {
    // Graceful fallback when OS counters are unavailable.
  }
  return null;
}

async function readHostMemoryUsedBytes(totalBytes: number): Promise<number> {
  if (process.platform === "darwin") {
    try {
      const { stdout } = await execFileAsync("vm_stat", [], {
        timeout: 1500,
        maxBuffer: 256 * 1024,
      });
      const parsed = parseDarwinMemoryUsedBytes(stdout);
      if (parsed !== null) return Math.min(totalBytes, parsed);
    } catch {
      // Fall back to os.freemem().
    }
  }
  return Math.max(0, totalBytes - os.freemem());
}

async function readHostDiskUsage(): Promise<{
  diskUsedBytes: number;
  diskTotalBytes: number;
  diskPercent: number;
} | null> {
  try {
    const stats = await statfs("/");
    const total = Number(stats.blocks) * Number(stats.bsize);
    const avail = Number(stats.bavail) * Number(stats.bsize);
    if (!Number.isFinite(total) || total <= 0) return null;
    const used = Math.max(0, total - Math.max(0, avail));
    const diskPercent = Math.min(100, Math.round((used / total) * 1000) / 10);
    return { diskUsedBytes: used, diskTotalBytes: total, diskPercent };
  } catch {
    return null;
  }
}

async function readHostGpuPercent(): Promise<number | null> {
  try {
    if (process.platform === "darwin") {
      const { stdout } = await execFileAsync(
        "ioreg",
        ["-r", "-d", "1", "-w", "0", "-c", "IOAccelerator"],
        { timeout: 1500, maxBuffer: 2 * 1024 * 1024 }
      );
      return parseDarwinGpuUtilization(stdout);
    }
    if (process.platform === "linux") {
      try {
        const raw = await readFile(
          "/sys/class/drm/card0/device/gpu_busy_percent",
          "utf8"
        );
        const val = Number(raw.trim());
        if (Number.isFinite(val) && val >= 0 && val <= 100) return val;
      } catch {
        const { stdout } = await execFileAsync(
          "nvidia-smi",
          ["--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"],
          { timeout: 1500 }
        );
        const val = Number(stdout.trim().split("\n")[0]);
        if (Number.isFinite(val) && val >= 0 && val <= 100) return val;
      }
    }
  } catch {
    // No supported GPU counter on this host.
  }
  return null;
}

let lastCpu: CpuTotals | null = null;
let lastNet: { totals: NetTotals; at: number } | null = null;

/** Samples current host CPU, memory, GPU (best-effort), and network throughput. */
export async function sampleHostTelemetry(): Promise<HostTelemetry> {
  const now = Date.now();
  const cpuNow = readCpuTotals();
  const cpuPercent = lastCpu ? computeCpuPercent(lastCpu, cpuNow) : 0;
  lastCpu = cpuNow;

  const memoryTotalBytes = os.totalmem();
  const [memoryUsedBytes, gpuPercent, netTotals, disk] = await Promise.all([
    readHostMemoryUsedBytes(memoryTotalBytes),
    readHostGpuPercent(),
    readHostNetTotals(),
    readHostDiskUsage(),
  ]);
  const memoryPercent =
    memoryTotalBytes > 0
      ? Math.round((memoryUsedBytes / memoryTotalBytes) * 1000) / 10
      : 0;

  let rxBytesPerSec = 0;
  let txBytesPerSec = 0;
  if (netTotals) {
    if (lastNet && now > lastNet.at) {
      const elapsedSec = (now - lastNet.at) / 1000;
      rxBytesPerSec = Math.max(
        0,
        Math.round((netTotals.rxBytes - lastNet.totals.rxBytes) / elapsedSec)
      );
      txBytesPerSec = Math.max(
        0,
        Math.round((netTotals.txBytes - lastNet.totals.txBytes) / elapsedSec)
      );
    }
    lastNet = { totals: netTotals, at: now };
  }

  return {
    hostname: os.hostname(),
    uptimeSeconds: Math.floor(os.uptime()),
    cpuPercent,
    memoryPercent,
    memoryUsedBytes,
    memoryTotalBytes,
    diskPercent: disk?.diskPercent ?? null,
    diskUsedBytes: disk?.diskUsedBytes ?? null,
    diskTotalBytes: disk?.diskTotalBytes ?? null,
    gpuPercent,
    rxBytesPerSec,
    txBytesPerSec,
    sampledAt: new Date(now).toISOString(),
  };
}

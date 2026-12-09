import { useEffect, useState } from "react";
import type { AgentClient } from "./agent-client.ts";

const MAX_HISTORY = 24;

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

export interface RatePoint {
  rx: number;
  tx: number;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 GB";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 100) return `${gb.toFixed(1)} GB`;
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

export function formatRate(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 B/s";
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  if (bytesPerSec < 1024 * 1024)
    return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function useHostTelemetry(client: Pick<AgentClient, "telemetry">): {
  metrics: HostTelemetry | null;
  history: RatePoint[];
} {
  const [metrics, setMetrics] = useState<HostTelemetry | null>(null);
  const [history, setHistory] = useState<RatePoint[]>([]);

  useEffect(() => {
    let alive = true;
    let controller: AbortController | null = null;

    async function poll() {
      controller?.abort();
      controller = new AbortController();
      try {
        const data = await client.telemetry(controller.signal);
        if (alive && data && typeof data === "object") {
          setMetrics(data);
          setHistory((prev) => {
            const next = [
              ...prev,
              {
                rx: Number(data.rxBytesPerSec) || 0,
                tx: Number(data.txBytesPerSec) || 0,
              },
            ];
            return next.length > MAX_HISTORY
              ? next.slice(next.length - MAX_HISTORY)
              : next;
          });
        }
      } catch {
        // Keep last reading on transient error.
      }
    }

    void poll();
    const timer = setInterval(() => void poll(), 3000);
    return () => {
      alive = false;
      controller?.abort();
      clearInterval(timer);
    };
  }, [client]);

  return { metrics, history };
}

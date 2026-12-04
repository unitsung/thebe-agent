import { useEffect, useState } from "react";

const MAX_HISTORY = 24;

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 GB";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 100) return `${gb.toFixed(1)} GB`;
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

export function formatRate(bytesPerSec) {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 B/s";
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  if (bytesPerSec < 1024 * 1024)
    return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function formatUptime(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "—";
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const parts = [];
  if (days > 0) parts.push(`${days}天`);
  if (hours > 0 || days > 0) parts.push(`${hours}小时`);
  parts.push(`${minutes}分`);
  return parts.join(" ");
}

export function useHostTelemetry(client) {
  const [metrics, setMetrics] = useState(null);
  const [history, setHistory] = useState([]);

  useEffect(() => {
    let alive = true;
    let controller = null;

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

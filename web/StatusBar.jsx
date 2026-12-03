import React, { useEffect, useState } from "react";
import { IconArrowDown, IconArrowUp, Tooltip } from "./semi/index.js";
import thebeIconUrl from "./thebe-icon.svg";

function formatRate(bytesPerSec) {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 B/s";
  if (bytesPerSec < 1024) return `${Math.round(bytesPerSec)} B/s`;
  if (bytesPerSec < 1024 * 1024)
    return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

function formatClock(date) {
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function StatusBar({ client, activeTitle }) {
  const [metrics, setMetrics] = useState(null);
  const [clock, setClock] = useState(() => formatClock(new Date()));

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
        }
      } catch {
        // Keep last reading on transient error.
      }
    }

    void poll();
    const metricsTimer = setInterval(() => void poll(), 3000);
    const clockTimer = setInterval(
      () => setClock(formatClock(new Date())),
      15_000
    );

    return () => {
      alive = false;
      controller?.abort();
      clearInterval(metricsTimer);
      clearInterval(clockTimer);
    };
  }, [client]);

  const cpuText =
    typeof metrics?.cpuPercent === "number"
      ? `${Math.round(metrics.cpuPercent)}%`
      : "--";
  const memText =
    typeof metrics?.memoryPercent === "number"
      ? `${Math.round(metrics.memoryPercent)}%`
      : "--";
  const gpuText =
    typeof metrics?.gpuPercent === "number"
      ? `${Math.round(metrics.gpuPercent)}%`
      : null;

  return (
    <header className="status-bar" aria-label="系统状态栏">
      <div className="status-left">
        <img
          className="status-brand-icon"
          src={thebeIconUrl}
          alt=""
          aria-hidden="true"
        />
        <span className="status-brand-name">Thebe</span>
        {activeTitle ? (
          <>
            <span className="status-sep" aria-hidden="true">
              /
            </span>
            <span className="status-active-title">{activeTitle}</span>
          </>
        ) : null}
      </div>
      <div className="status-right">
        <Tooltip content="主机处理器使用率">
          <span className="status-metric" aria-label="CPU 使用率">
            <span className="status-metric-label">CPU</span>
            <span className="status-metric-val">{cpuText}</span>
          </span>
        </Tooltip>
        {gpuText !== null ? (
          <Tooltip content="主机显卡使用率">
            <span className="status-metric" aria-label="GPU 使用率">
              <span className="status-metric-label">GPU</span>
              <span className="status-metric-val">{gpuText}</span>
            </span>
          </Tooltip>
        ) : null}
        <Tooltip content="主机内存使用率">
          <span
            className="status-metric status-metric-mem"
            aria-label="内存使用率"
          >
            <span className="status-metric-label">内存</span>
            <span className="status-metric-val">{memText}</span>
          </span>
        </Tooltip>
        <Tooltip content="主机实时网络速率（下载 / 上传）">
          <span
            className="status-metric status-metric-net"
            aria-label="网络速率"
          >
            <IconArrowDown size="extra-small" />
            <span className="status-metric-val">
              {formatRate(metrics?.rxBytesPerSec ?? 0)}
            </span>
            <IconArrowUp size="extra-small" />
            <span className="status-metric-val">
              {formatRate(metrics?.txBytesPerSec ?? 0)}
            </span>
          </span>
        </Tooltip>
        <span className="status-clock">{clock}</span>
      </div>
    </header>
  );
}

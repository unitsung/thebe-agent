import React, { useEffect, useState } from "react";
import { IconArrowDown, IconArrowUp, Tooltip } from "./semi/index.js";
import { formatRate } from "./telemetry-hook.js";
import thebeIconUrl from "./thebe-icon.svg";

function formatClock(date) {
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function StatusBar({
  activeTitle,
  metrics,
  widgetOpen,
  onToggleWidget,
}) {
  const [clock, setClock] = useState(() => formatClock(new Date()));

  useEffect(() => {
    const clockTimer = setInterval(
      () => setClock(formatClock(new Date())),
      15_000
    );
    return () => clearInterval(clockTimer);
  }, []);

  const cpuText =
    typeof metrics?.cpuPercent === "number"
      ? `${Math.round(metrics.cpuPercent)}%`
      : "--";
  const memText =
    typeof metrics?.memoryPercent === "number"
      ? `${Math.round(metrics.memoryPercent)}%`
      : "--";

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
        <Tooltip content={widgetOpen ? "收起桌面系统监控" : "展开桌面系统监控"}>
          <button
            type="button"
            className="status-monitor-trigger"
            aria-label="切换系统监控面板"
            aria-pressed={widgetOpen}
            onClick={onToggleWidget}
          >
            <span className="status-mini-stat" aria-label="CPU 使用率">
              <span className="status-metric-label">CPU</span>
              <span className="status-metric-val">{cpuText}</span>
            </span>
            <span
              className="status-mini-stat status-metric-mem"
              aria-label="内存使用率"
            >
              <span className="status-metric-label">内存</span>
              <span className="status-metric-val">{memText}</span>
            </span>
            <span
              className="status-mini-stat status-metric-net"
              aria-label="网络速率"
            >
              <IconArrowUp size="extra-small" />
              <span className="status-metric-val">
                {formatRate(metrics?.txBytesPerSec ?? 0)}
              </span>
              <IconArrowDown size="extra-small" />
              <span className="status-metric-val">
                {formatRate(metrics?.rxBytesPerSec ?? 0)}
              </span>
            </span>
          </button>
        </Tooltip>
        <span className="status-clock">{clock}</span>
      </div>
    </header>
  );
}

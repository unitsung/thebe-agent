import React from "react";
import {
  IconArrowDown,
  IconArrowUp,
  Progress,
  Tag,
  Tooltip,
} from "./semi/index.js";
import { formatBytes, formatRate, formatUptime } from "./telemetry-hook.js";

function Sparkline({ history }) {
  const width = 304;
  const height = 56;
  const padTop = 6;
  const usableHeight = height - padTop - 2;
  const points =
    history.length >= 2
      ? history
      : [
          { rx: 0, tx: 0 },
          ...(history.length === 1 ? history : [{ rx: 0, tx: 0 }]),
        ];

  const maxVal = Math.max(
    1024,
    ...points.map((item) => Math.max(item.rx, item.tx))
  );

  const buildPath = (key) => {
    const coords = points.map((item, idx) => {
      const x = (idx / (points.length - 1)) * width;
      const y = height - 2 - (item[key] / maxVal) * usableHeight;
      return [x, y];
    });
    const line = coords
      .map(
        ([x, y], idx) =>
          `${idx === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`
      )
      .join(" ");
    const area = `${line} L${width},${height} L0,${height} Z`;
    return { line, area };
  };

  const rxPath = buildPath("rx");
  const txPath = buildPath("tx");

  return (
    <div className="sys-chart-well">
      <svg
        className="sys-sparkline"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="thebe-rx-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10b981" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id="thebe-tx-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <path d={rxPath.area} fill="url(#thebe-rx-grad)" />
        <path d={rxPath.line} fill="none" stroke="#10b981" strokeWidth="1.6" />
        <path d={txPath.area} fill="url(#thebe-tx-grad)" />
        <path d={txPath.line} fill="none" stroke="#3b82f6" strokeWidth="1.6" />
      </svg>
    </div>
  );
}

function MetricTile({ label, percent, detail, color }) {
  const safePercent = Math.max(0, Math.min(100, Math.round(percent ?? 0)));
  return (
    <div className="sys-tile">
      <div className="sys-tile-head">
        <span className="sys-tile-label">{label}</span>
        <span className="sys-tile-val">{safePercent}%</span>
      </div>
      <Progress
        percent={safePercent}
        stroke={color}
        orbitStroke="rgba(28, 31, 35, 0.08)"
        style={{ height: 5 }}
      />
      {detail ? <span className="sys-tile-detail">{detail}</span> : null}
    </div>
  );
}

export function SystemMonitorContent({ metrics, history }) {
  const hostname = metrics?.hostname || "本机";
  const cpuPercent = metrics?.cpuPercent ?? 0;
  const memPercent = metrics?.memoryPercent ?? 0;
  const memUsed = metrics?.memoryUsedBytes;
  const memTotal = metrics?.memoryTotalBytes;
  const memDetail =
    typeof memUsed === "number" && typeof memTotal === "number" && memTotal > 0
      ? `${(memUsed / 1024 ** 3).toFixed(1)} / ${(memTotal / 1024 ** 3).toFixed(0)} GB`
      : null;
  const gpuPercent = metrics?.gpuPercent;
  const hasGpu = typeof gpuPercent === "number";
  const diskPercent = metrics?.diskPercent ?? 0;
  const hasDisk =
    typeof metrics?.diskTotalBytes === "number" && metrics.diskTotalBytes > 0;
  const diskAvail = hasDisk
    ? Math.max(0, metrics.diskTotalBytes - (metrics.diskUsedBytes ?? 0))
    : 0;

  return (
    <div
      className="sys-popover semi-always-light"
      role="region"
      aria-label="系统监控详情"
    >
      <header className="sys-pop-head">
        <div className="sys-pop-host">
          <Tooltip content={hostname}>
            <strong className="sys-pop-hostname">{hostname}</strong>
          </Tooltip>
          <span className="sys-pop-uptime">
            已运行 {formatUptime(metrics?.uptimeSeconds)}
          </span>
        </div>
        <Tag color="green" type="light" size="small" shape="circle">
          在线
        </Tag>
      </header>

      <div
        className={`sys-tile-grid${hasGpu ? " has-gpu" : ""}`}
        aria-label="资源占用"
      >
        <MetricTile
          label="CPU"
          percent={cpuPercent}
          detail="处理器"
          color="#2563eb"
        />
        <MetricTile
          label="内存"
          percent={memPercent}
          detail={memDetail ?? "系统内存"}
          color="#0ea5e9"
        />
        {hasGpu ? (
          <MetricTile
            label="GPU"
            percent={gpuPercent}
            detail="图形核心"
            color="#7c3aed"
          />
        ) : null}
      </div>

      <section className="sys-section">
        <div className="sys-section-row">
          <span className="sys-section-title">实时网络</span>
          <div className="sys-net-inline">
            <span className="sys-rate-tx">
              <IconArrowUp size="extra-small" />
              {formatRate(metrics?.txBytesPerSec ?? 0)}
            </span>
            <span className="sys-rate-rx">
              <IconArrowDown size="extra-small" />
              {formatRate(metrics?.rxBytesPerSec ?? 0)}
            </span>
          </div>
        </div>
        <Sparkline history={history} />
      </section>

      {hasDisk ? (
        <section className="sys-section">
          <div className="sys-section-row">
            <span className="sys-section-title">磁盘空间</span>
            <span className="sys-disk-meta">
              可用 {formatBytes(diskAvail)} / 共{" "}
              {formatBytes(metrics.diskTotalBytes)}
            </span>
          </div>
          <Progress
            percent={Math.round(diskPercent)}
            stroke="#2563eb"
            orbitStroke="rgba(28, 31, 35, 0.08)"
            style={{ height: 6 }}
          />
        </section>
      ) : null}
    </div>
  );
}

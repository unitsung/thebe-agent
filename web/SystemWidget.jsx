import React from "react";
import { IconArrowDown, IconArrowUp, Tooltip } from "./semi/index.js";
import { formatBytes, formatRate, formatUptime } from "./telemetry-hook.js";

function smoothLine(coords) {
  if (coords.length < 2) return "";
  let d = `M${coords[0][0].toFixed(1)},${coords[0][1].toFixed(1)}`;
  for (let i = 1; i < coords.length; i += 1) {
    const [x0, y0] = coords[i - 1];
    const [x1, y1] = coords[i];
    const cx = ((x0 + x1) / 2).toFixed(1);
    d += ` C${cx},${y0.toFixed(1)} ${cx},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}

function Sparkline({ history }) {
  const width = 320;
  const height = 68;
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
    const line = smoothLine(coords);
    const area = `${line} L${width},${height} L0,${height} Z`;
    return { line, area };
  };

  const rxPath = buildPath("rx");
  const txPath = buildPath("tx");

  return (
    <svg
      className="sys-sparkline"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="thebe-rx-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#16a34a" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#16a34a" stopOpacity="0.02" />
        </linearGradient>
        <linearGradient id="thebe-tx-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2563eb" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#2563eb" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <line
        x1="0"
        y1="18"
        x2={width}
        y2="18"
        stroke="rgba(28,31,35,0.06)"
        strokeDasharray="3 3"
      />
      <line
        x1="0"
        y1="42"
        x2={width}
        y2="42"
        stroke="rgba(28,31,35,0.06)"
        strokeDasharray="3 3"
      />
      <path d={rxPath.area} fill="url(#thebe-rx-grad)" />
      <path d={rxPath.line} fill="none" stroke="#16a34a" strokeWidth="1.6" />
      <path d={txPath.area} fill="url(#thebe-tx-grad)" />
      <path d={txPath.line} fill="none" stroke="#2563eb" strokeWidth="1.6" />
    </svg>
  );
}

function MeterRow({ label, percent, detail, accent }) {
  const safePercent = Math.max(0, Math.min(100, Math.round(percent ?? 0)));
  return (
    <div className="sys-meter-row">
      <div className="sys-meter-head">
        <span className="sys-meter-label">{label}</span>
        <span className="sys-meter-meta">
          {detail ? <span className="sys-meter-detail">{detail}</span> : null}
          <strong className="sys-meter-val">{safePercent}%</strong>
        </span>
      </div>
      <div className="sys-meter-track" aria-hidden="true">
        <span
          className="sys-meter-fill"
          style={{ width: `${safePercent}%`, background: accent }}
        />
      </div>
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
      <section className="sys-card">
        <div className="sys-host-row">
          <Tooltip content={hostname}>
            <strong className="sys-pop-hostname">{hostname}</strong>
          </Tooltip>
          <span className="sys-pop-uptime">
            已运行 {formatUptime(metrics?.uptimeSeconds)}
          </span>
        </div>
        <div className="sys-meters" aria-label="资源占用">
          <MeterRow
            label="CPU"
            percent={cpuPercent}
            accent="linear-gradient(90deg, #3b82f6, #2563eb)"
          />
          <MeterRow
            label="内存"
            percent={memPercent}
            detail={memDetail}
            accent="linear-gradient(90deg, #38bdf8, #0284c7)"
          />
          {hasGpu ? (
            <MeterRow
              label="GPU"
              percent={gpuPercent}
              accent="linear-gradient(90deg, #a78bfa, #7c3aed)"
            />
          ) : null}
        </div>
      </section>

      <section className="sys-card">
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
        <section className="sys-card">
          <MeterRow
            label="存储空间"
            percent={diskPercent}
            detail={`可用 ${formatBytes(diskAvail)} / 共 ${formatBytes(metrics.diskTotalBytes)}`}
            accent="linear-gradient(90deg, #6366f1, #2563eb)"
          />
        </section>
      ) : null}
    </div>
  );
}

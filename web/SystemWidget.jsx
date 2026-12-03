import React from "react";
import { IconArrowDown, IconArrowUp, Progress, Tooltip } from "./semi/index.js";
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
  const width = 264;
  const height = 46;
  const padTop = 5;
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
      <path d={rxPath.area} fill="url(#thebe-rx-grad)" />
      <path d={rxPath.line} fill="none" stroke="#16a34a" strokeWidth="1.5" />
      <path d={txPath.area} fill="url(#thebe-tx-grad)" />
      <path d={txPath.line} fill="none" stroke="#2563eb" strokeWidth="1.5" />
    </svg>
  );
}

function RingGauge({ label, valueText, subText, percent, stroke }) {
  const safePercent = Math.max(0, Math.min(100, Math.round(percent ?? 0)));
  return (
    <div className="sys-ring-item">
      <Progress
        type="circle"
        width={62}
        strokeWidth={5}
        percent={safePercent}
        stroke={stroke}
        orbitStroke="rgba(28, 31, 35, 0.08)"
        showInfo
        format={() => (
          <span className="sys-gauge-inner">
            <span className="sys-gauge-label">{label}</span>
            <span className="sys-gauge-val">{valueText}</span>
          </span>
        )}
      />
      {subText ? <span className="sys-ring-sub">{subText}</span> : null}
    </div>
  );
}

export function SystemMonitorContent({ metrics, history }) {
  const hostname = metrics?.hostname || "本机";
  const cpuPercent = metrics?.cpuPercent ?? 0;
  const memPercent = metrics?.memoryPercent ?? 0;
  const memUsed = metrics?.memoryUsedBytes;
  const memTotal = metrics?.memoryTotalBytes;
  const memSub =
    typeof memUsed === "number" && typeof memTotal === "number" && memTotal > 0
      ? `${(memUsed / 1024 ** 3).toFixed(1)}/${(memTotal / 1024 ** 3).toFixed(0)}G`
      : null;
  const gpuPercent = metrics?.gpuPercent;
  const hasGpu = typeof gpuPercent === "number";
  const diskPercent = metrics?.diskPercent ?? 0;
  const hasDisk =
    typeof metrics?.diskTotalBytes === "number" && metrics.diskTotalBytes > 0;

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
            运行 {formatUptime(metrics?.uptimeSeconds)}
          </span>
        </div>
        <div className="sys-rings-row" aria-label="资源占用">
          <RingGauge
            label="CPU"
            valueText={`${Math.round(cpuPercent)}%`}
            percent={cpuPercent}
            stroke="#2563eb"
          />
          <RingGauge
            label="内存"
            valueText={`${Math.round(memPercent)}%`}
            subText={memSub}
            percent={memPercent}
            stroke="#0ea5e9"
          />
          {hasGpu ? (
            <RingGauge
              label="GPU"
              valueText={`${Math.round(gpuPercent)}%`}
              percent={gpuPercent}
              stroke="#7c3aed"
            />
          ) : null}
        </div>
      </section>

      <section className="sys-card">
        <div className="sys-section-row">
          <span className="sys-section-title">网络</span>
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
          <div className="sys-section-row">
            <span className="sys-section-title">存储空间</span>
            <span className="sys-disk-meta">
              {formatBytes(metrics.diskUsedBytes)} /{" "}
              {formatBytes(metrics.diskTotalBytes)}
            </span>
          </div>
          <Progress
            percent={Math.round(diskPercent)}
            stroke="#2563eb"
            orbitStroke="rgba(28, 31, 35, 0.08)"
            style={{ height: 5 }}
          />
        </section>
      ) : null}
    </div>
  );
}

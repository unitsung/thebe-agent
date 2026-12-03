import React from "react";
import {
  Button,
  IconArrowDown,
  IconArrowUp,
  IconChevronDown,
  IconChevronUp,
  Progress,
} from "./semi/index.js";
import { formatBytes, formatRate, formatUptime } from "./telemetry-hook.js";

function Sparkline({ history }) {
  const width = 264;
  const height = 54;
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
    <svg
      className="sys-sparkline"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="thebe-rx-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#16a34a" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#16a34a" stopOpacity="0.02" />
        </linearGradient>
        <linearGradient id="thebe-tx-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2563eb" stopOpacity="0.26" />
          <stop offset="100%" stopColor="#2563eb" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={rxPath.area} fill="url(#thebe-rx-grad)" />
      <path d={rxPath.line} fill="none" stroke="#16a34a" strokeWidth="1.6" />
      <path d={txPath.area} fill="url(#thebe-tx-grad)" />
      <path d={txPath.line} fill="none" stroke="#2563eb" strokeWidth="1.6" />
    </svg>
  );
}

function Gauge({ label, valueText, percent, stroke }) {
  const safePercent = Math.max(0, Math.min(100, Math.round(percent ?? 0)));
  return (
    <div className="sys-gauge">
      <Progress
        type="circle"
        width={58}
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
    </div>
  );
}

export function SystemWidget({ metrics, history, expanded, onToggle }) {
  const cpuPercent = metrics?.cpuPercent ?? 0;
  const memPercent = metrics?.memoryPercent ?? 0;
  const gpuPercent = metrics?.gpuPercent;
  const diskPercent = metrics?.diskPercent ?? 0;
  const hasDisk =
    typeof metrics?.diskTotalBytes === "number" && metrics.diskTotalBytes > 0;

  return (
    <aside
      className={`sys-widget semi-always-light${expanded ? "" : " is-collapsed"}`}
      aria-label="系统监控面板"
    >
      <div className="sys-widget-head">
        <span className="sys-widget-title">系统监控</span>
        <Button
          htmlType="button"
          theme="borderless"
          type="tertiary"
          size="small"
          className="sys-widget-toggle"
          icon={expanded ? <IconChevronUp /> : <IconChevronDown />}
          aria-label={expanded ? "收起系统监控" : "展开系统监控"}
          aria-expanded={expanded}
          onClick={onToggle}
        />
      </div>

      {expanded ? (
        <div className="sys-widget-body">
          <section className="sys-card">
            <div className="sys-overview-grid">
              <div className="sys-host-meta">
                <div className="sys-card-label">系统状况</div>
                <div className="sys-host-name" title={metrics?.hostname ?? ""}>
                  {metrics?.hostname ?? "本机"}
                </div>
                <div className="sys-uptime-label">本次运行</div>
                <div className="sys-uptime-val">
                  {formatUptime(metrics?.uptimeSeconds)}
                </div>
              </div>
              <div className="sys-gauges">
                <Gauge
                  label="CPU"
                  valueText={`${Math.round(cpuPercent)}%`}
                  percent={cpuPercent}
                  stroke="#2563eb"
                />
                <Gauge
                  label="内存"
                  valueText={`${Math.round(memPercent)}%`}
                  percent={memPercent}
                  stroke="#3b82f6"
                />
                {typeof gpuPercent === "number" ? (
                  <Gauge
                    label="GPU"
                    valueText={`${Math.round(gpuPercent)}%`}
                    percent={gpuPercent}
                    stroke="#7c3aed"
                  />
                ) : null}
              </div>
            </div>
          </section>

          <section className="sys-card">
            <div className="sys-card-row">
              <span className="sys-card-label">网络</span>
              <div className="sys-net-rates">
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
              <div className="sys-card-row">
                <span className="sys-card-label">存储空间</span>
                <span className="sys-disk-meta">
                  {formatBytes(metrics.diskUsedBytes)} /{" "}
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
      ) : null}
    </aside>
  );
}

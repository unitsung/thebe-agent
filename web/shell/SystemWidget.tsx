import React from "react";
import { IconArrowDown, IconArrowUp, Progress } from "../semi/index.ts";
import {
  formatBytes,
  formatRate,
  type HostTelemetry,
  type RatePoint,
} from "../lib/telemetry-hook.ts";
import { formatUptime, useI18n } from "../i18n/index.ts";

function smoothLine(coords: Array<[number, number]>): string {
  if (coords.length < 2) return "";
  let d = `M${coords[0]![0].toFixed(1)},${coords[0]![1].toFixed(1)}`;
  for (let i = 1; i < coords.length; i += 1) {
    const [x0, y0] = coords[i - 1]!;
    const [x1, y1] = coords[i]!;
    const cx = ((x0 + x1) / 2).toFixed(1);
    d += ` C${cx},${y0.toFixed(1)} ${cx},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}

function Sparkline({ history }: { history: RatePoint[] }): React.JSX.Element {
  const width = 320;
  const height = 58;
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

  const buildPath = (key: "rx" | "tx") => {
    const coords: Array<[number, number]> = points.map((item, idx) => {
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
        y1="16"
        x2={width}
        y2="16"
        stroke="rgba(28,31,35,0.06)"
        strokeDasharray="3 3"
      />
      <line
        x1="0"
        y1="36"
        x2={width}
        y2="36"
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

function RingStat({
  label,
  percent,
  detail,
  stroke,
}: {
  label: string;
  percent?: number | null;
  detail: React.ReactNode;
  stroke?: string;
}): React.JSX.Element {
  const safePercent = Math.max(0, Math.min(100, Math.round(percent ?? 0)));
  return (
    <div className="sys-ring-stat">
      <Progress
        type="circle"
        width={68}
        strokeWidth={6}
        percent={safePercent}
        stroke={stroke}
        orbitStroke="rgba(28, 31, 35, 0.08)"
        showInfo
        format={() => <span className="sys-ring-pct">{safePercent}%</span>}
      />
      <div className="sys-ring-caption">
        <span className="sys-ring-name">{label}</span>
        <span className="sys-ring-detail">{detail}</span>
      </div>
    </div>
  );
}

export function SystemMonitorContent({
  metrics,
  history,
}: {
  metrics: HostTelemetry | null;
  history: RatePoint[];
}): React.JSX.Element {
  const { t } = useI18n();
  const hostname = metrics?.hostname || t("本机");
  const cpuPercent = metrics?.cpuPercent ?? 0;
  const memPercent = metrics?.memoryPercent ?? 0;
  const memUsed = metrics?.memoryUsedBytes;
  const memTotal = metrics?.memoryTotalBytes;
  const memDetail =
    typeof memUsed === "number" && typeof memTotal === "number" && memTotal > 0
      ? `${(memUsed / 1024 ** 3).toFixed(1)} / ${(memTotal / 1024 ** 3).toFixed(0)} GB`
      : `${Math.round(memPercent)}%`;
  const gpuPercent = metrics?.gpuPercent;
  const hasGpu = typeof gpuPercent === "number";
  const diskPercent = metrics?.diskPercent ?? 0;
  const diskTotal = metrics?.diskTotalBytes ?? 0;
  const hasDisk = diskTotal > 0;
  const diskAvail = hasDisk
    ? Math.max(0, diskTotal - (metrics?.diskUsedBytes ?? 0))
    : 0;

  return (
    <div
      className="sys-popover semi-always-light"
      role="region"
      aria-label={t("系统监控详情")}
    >
      <section className="sys-card">
        <div className="sys-host-header">
          <strong className="sys-pop-hostname">{hostname}</strong>
          <span className="sys-pop-uptime">
            {t("已运行 {time}", {
              time: formatUptime(metrics?.uptimeSeconds),
            })}
          </span>
        </div>
        <div className="sys-rings-row" aria-label={t("资源占用")}>
          <RingStat
            label="CPU"
            percent={cpuPercent}
            detail={t("占用 {percent}%", {
              percent: Math.round(cpuPercent),
            })}
            stroke="#2563eb"
          />
          <RingStat
            label={t("内存")}
            percent={memPercent}
            detail={memDetail}
            stroke="#0ea5e9"
          />
          {hasGpu ? (
            <RingStat
              label="GPU"
              percent={gpuPercent}
              detail={t("负载 {percent}%", {
                percent: Math.round(gpuPercent ?? 0),
              })}
              stroke="#7c3aed"
            />
          ) : null}
        </div>
      </section>

      <section className="sys-card">
        <div className="sys-section-row">
          <span className="sys-section-title">{t("实时网络")}</span>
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
            <span className="sys-section-title">{t("存储空间")}</span>
            <span className="sys-disk-meta">
              {t("可用 {available} / 共 {total}（{percent}%）", {
                available: formatBytes(diskAvail),
                total: formatBytes(diskTotal),
                percent: Math.round(diskPercent),
              })}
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

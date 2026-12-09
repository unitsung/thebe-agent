import React, { useEffect, useRef, useState } from "react";
import {
  IconArrowDown,
  IconArrowUp,
  IconChevronDown,
  IconSearch,
  Popover,
} from "../semi/index.ts";
import { NotificationCenter } from "./NotificationCenter.tsx";
import { SystemMonitorContent } from "./SystemWidget.tsx";
import {
  formatRate,
  type HostTelemetry,
  type RatePoint,
} from "../lib/telemetry-hook.ts";
import { formatClock, useI18n } from "../i18n/index.ts";
import type { AgentClient } from "../lib/agent-client.ts";
import thebeIconUrl from "../thebe-icon.svg";

export function StatusBar({
  client,
  activeTitle,
  metrics,
  history,
  onShowDesktop,
  onOpenDockSettings,
  onOpenNotificationSettings,
  onOpenTicket,
  onOpenSpotlight,
  onDisconnect,
}: {
  client: AgentClient;
  activeTitle: string;
  metrics: HostTelemetry | null;
  history: RatePoint[];
  onShowDesktop?: () => void;
  onOpenDockSettings?: () => void;
  onOpenNotificationSettings?: (tab?: string) => void;
  onOpenTicket?: (id: string) => void;
  onOpenSpotlight?: () => void;
  onDisconnect?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [brandOpen, setBrandOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const dateTime = formatClock(now);
  const monitorBtnRef = useRef<HTMLButtonElement | null>(null);
  const brandBtnRef = useRef<HTMLButtonElement | null>(null);
  const clockBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, []);

  const cpuText =
    typeof metrics?.cpuPercent === "number"
      ? `${Math.round(metrics.cpuPercent)}%`
      : "--";
  const memText =
    typeof metrics?.memoryPercent === "number"
      ? `${Math.round(metrics.memoryPercent)}%`
      : "--";

  const brandMenu = (
    <div className="brand-menu semi-always-light" role="menu">
      <button
        type="button"
        role="menuitem"
        className="brand-menu-item"
        onClick={() => {
          setBrandOpen(false);
          onShowDesktop?.();
        }}
      >
        {t("显示桌面")}
      </button>
      <button
        type="button"
        role="menuitem"
        className="brand-menu-item"
        onClick={() => {
          setBrandOpen(false);
          onOpenDockSettings?.();
        }}
      >
        {t("桌面与程序坞设置…")}
      </button>
      <div className="dock-ctx-sep" />
      <button
        type="button"
        role="menuitem"
        className="brand-menu-item is-danger"
        onClick={() => {
          setBrandOpen(false);
          onDisconnect?.();
        }}
      >
        {t("退出登录")}
      </button>
    </div>
  );

  return (
    <>
      <header className="status-bar" aria-label={t("系统状态栏")}>
        <div className="status-left">
          <Popover
            trigger="custom"
            position="bottomLeft"
            showArrow
            spacing={8}
            zIndex={1050}
            style={{ padding: 0 }}
            visible={brandOpen}
            onEscKeyDown={() => setBrandOpen(false)}
            onClickOutSide={(event) => {
              if (brandBtnRef.current?.contains(event.target as Node)) return;
              setBrandOpen(false);
            }}
            content={brandMenu}
          >
            <button
              ref={brandBtnRef}
              type="button"
              className={`status-brand-btn${brandOpen ? " is-open" : ""}`}
              aria-label={t("Thebe 系统菜单")}
              aria-expanded={brandOpen}
              onClick={() => {
                setOpen(false);
                setNotifOpen(false);
                setBrandOpen((prev) => !prev);
              }}
            >
              <img
                className="status-brand-icon"
                src={thebeIconUrl}
                alt=""
                aria-hidden="true"
              />
              <span className="status-brand-name">Thebe</span>
            </button>
          </Popover>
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
          {onOpenSpotlight ? (
            <button
              type="button"
              className="status-spotlight-btn"
              aria-label={t("打开聚焦搜索 (⌘K)")}
              onClick={() => {
                setBrandOpen(false);
                setOpen(false);
                setNotifOpen(false);
                onOpenSpotlight();
              }}
            >
              <IconSearch size="extra-small" />
              <kbd className="status-kbd">⌘K</kbd>
            </button>
          ) : null}
          <Popover
            trigger="custom"
            position="bottom"
            showArrow
            spacing={8}
            zIndex={1050}
            style={{ padding: 0, background: "#f3f5f8" }}
            arrowStyle={{ backgroundColor: "#f3f5f8" }}
            visible={open}
            onEscKeyDown={() => setOpen(false)}
            onClickOutSide={(event) => {
              if (monitorBtnRef.current?.contains(event.target as Node)) return;
              setOpen(false);
            }}
            content={
              <SystemMonitorContent metrics={metrics} history={history} />
            }
          >
            <button
              ref={monitorBtnRef}
              type="button"
              className={`status-monitor-trigger${open ? " is-open" : ""}`}
              aria-label={open ? t("收起系统监控") : t("展开系统监控")}
              aria-expanded={open}
              onClick={() => {
                setBrandOpen(false);
                setNotifOpen(false);
                setOpen((prev) => !prev);
              }}
            >
              <span className="status-mini-stat" aria-label={t("CPU 使用率")}>
                <span className="status-metric-label">CPU</span>
                <span className="status-metric-val">{cpuText}</span>
              </span>
              <span
                className="status-mini-stat status-metric-mem"
                aria-label={t("内存使用率")}
              >
                <span className="status-metric-label">{t("内存")}</span>
                <span className="status-metric-val">{memText}</span>
              </span>
              <span
                className="status-mini-stat status-metric-net"
                aria-label={t("网络速率")}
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
              <span
                className={`status-chevron${open ? " is-open" : ""}`}
                aria-hidden="true"
              >
                <IconChevronDown size="extra-small" />
              </span>
            </button>
          </Popover>
          <span className="status-divider" aria-hidden="true" />
          <button
            ref={clockBtnRef}
            type="button"
            className={`status-clock-btn${notifOpen ? " is-open" : ""}`}
            aria-label={notifOpen ? t("收起通知中心") : t("展开通知中心")}
            aria-expanded={notifOpen}
            onClick={() => {
              setOpen(false);
              setBrandOpen(false);
              setNotifOpen((prev) => !prev);
            }}
          >
            <span className="status-clock" aria-label={t("当前日期与时间")}>
              {dateTime}
            </span>
          </button>
        </div>
      </header>
      <NotificationCenter
        client={client}
        open={notifOpen}
        triggerRef={clockBtnRef}
        onClose={() => setNotifOpen(false)}
        onOpenNotificationSettings={onOpenNotificationSettings}
        onOpenTicket={onOpenTicket}
      />
    </>
  );
}

import React, { useEffect, useRef, useState } from "react";
import {
  IconArrowDown,
  IconArrowUp,
  IconChevronDown,
  Popover,
} from "./semi/index.js";
import { NotificationCenter } from "./NotificationCenter.jsx";
import { SystemMonitorContent } from "./SystemWidget.jsx";
import { formatRate } from "./telemetry-hook.js";
import thebeIconUrl from "./thebe-icon.svg";

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function formatDateTime(date) {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const weekday = WEEKDAYS[date.getDay()];
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${month}月${day}日 ${weekday} ${hours}:${minutes}`;
}

export function StatusBar({
  client,
  activeTitle,
  metrics,
  history,
  onShowDesktop,
  onOpenDockSettings,
  onOpenNotificationSettings,
  onOpenTicket,
  onDisconnect,
}) {
  const [open, setOpen] = useState(false);
  const [brandOpen, setBrandOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [dateTime, setDateTime] = useState(() => formatDateTime(new Date()));
  const monitorBtnRef = useRef(null);
  const brandBtnRef = useRef(null);
  const clockBtnRef = useRef(null);

  useEffect(() => {
    const timer = setInterval(
      () => setDateTime(formatDateTime(new Date())),
      15_000
    );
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
        显示桌面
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
        桌面与程序坞设置…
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
        退出登录
      </button>
    </div>
  );

  return (
    <>
      <header className="status-bar" aria-label="系统状态栏">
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
              if (brandBtnRef.current?.contains(event.target)) return;
              setBrandOpen(false);
            }}
            content={brandMenu}
          >
            <button
              ref={brandBtnRef}
              type="button"
              className={`status-brand-btn${brandOpen ? " is-open" : ""}`}
              aria-label="Thebe 系统菜单"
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
              if (monitorBtnRef.current?.contains(event.target)) return;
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
              aria-label={open ? "收起系统监控" : "展开系统监控"}
              aria-expanded={open}
              onClick={() => {
                setBrandOpen(false);
                setNotifOpen(false);
                setOpen((prev) => !prev);
              }}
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
            aria-label={notifOpen ? "收起通知中心" : "展开通知中心"}
            aria-expanded={notifOpen}
            onClick={() => {
              setOpen(false);
              setBrandOpen(false);
              setNotifOpen((prev) => !prev);
            }}
          >
            <span className="status-clock" aria-label="当前日期与时间">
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

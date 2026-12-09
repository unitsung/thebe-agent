import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  IconApps,
  IconArrowLeft,
  IconBell,
  IconClose,
  IconSearch,
  Popover,
  Spin,
} from "../semi/index.ts";
import { AppErrorBoundary } from "./AppErrorBoundary.tsx";
import { NotificationCenter } from "./NotificationCenter.tsx";
import { formatClock, useI18n } from "../i18n/index.ts";
import type { HostTelemetry } from "../lib/telemetry-hook.ts";
import type { AgentClient } from "../lib/agent-client.ts";
import thebeIconUrl from "../thebe-icon.svg";

interface MobileAppDescriptor {
  id: string;
  name: string;
}

const DEFAULT_DOCK_IDS = ["chat", "inbox", "supervisor", "settings"];

export function MobileShell({
  client,
  apps,
  active,
  opened,
  pinned,
  metrics,
  renderIcon,
  renderAppBody,
  onOpenApp,
  onGoHome,
  onCloseApp,
  onOpenSpotlight,
  onOpenNotificationSettings,
  onOpenTicket,
  onDisconnect,
}: {
  client: AgentClient;
  apps: MobileAppDescriptor[];
  active: string | undefined;
  opened: string[];
  pinned: string[];
  metrics: HostTelemetry | null;
  renderIcon: (id: string) => React.ReactNode;
  renderAppBody: (
    appId: string,
    bodyProps: React.HTMLAttributes<HTMLDivElement>
  ) => React.ReactNode;
  onOpenApp: (id: string) => void;
  onGoHome: () => void;
  onCloseApp: (id: string) => void;
  onOpenSpotlight: () => void;
  onOpenNotificationSettings: (tab?: string) => void;
  onOpenTicket: (id: string) => void;
  onDisconnect: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [now, setNow] = useState(() => new Date());
  const [notifOpen, setNotifOpen] = useState(false);
  const [brandOpen, setBrandOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const bellRef = useRef<HTMLButtonElement | null>(null);
  const brandRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, []);

  const { dockApps, gridApps } = useMemo(() => {
    const appMap = new Map(apps.map((item) => [item.id, item]));
    const candidateIds = pinned.length > 0 ? pinned : DEFAULT_DOCK_IDS;
    const dockList: MobileAppDescriptor[] = [];
    const seen = new Set<string>();
    for (const id of candidateIds) {
      if (dockList.length >= 4) break;
      const app = appMap.get(id);
      if (app && !seen.has(id)) {
        seen.add(id);
        dockList.push(app);
      }
    }
    for (const fallbackId of DEFAULT_DOCK_IDS) {
      if (dockList.length >= 4) break;
      const app = appMap.get(fallbackId);
      if (app && !seen.has(fallbackId)) {
        seen.add(fallbackId);
        dockList.push(app);
      }
    }
    return {
      dockApps: dockList,
      gridApps: apps.filter((item) => !seen.has(item.id)),
    };
  }, [apps, pinned]);

  const openedSet = useMemo(() => new Set(opened), [opened]);
  const runningApps = useMemo(
    () => apps.filter((item) => openedSet.has(item.id)),
    [apps, openedSet]
  );
  const activeApp = apps.find((item) => item.id === active);
  const cpuText =
    typeof metrics?.cpuPercent === "number"
      ? `${Math.round(metrics.cpuPercent)}%`
      : null;

  return (
    <div className="ios-shell">
      {active && activeApp ? (
        <div className="ios-app-view" key={active}>
          <header className="ios-nav-bar">
            <button
              type="button"
              className="ios-nav-back"
              onClick={onGoHome}
              aria-label={t("返回主屏幕")}
            >
              <IconArrowLeft size="small" />
              <span>{t("主屏幕")}</span>
            </button>
            <h1 className="ios-nav-title">{t(activeApp.name)}</h1>
            <div className="ios-nav-actions">
              {runningApps.length > 1 ? (
                <button
                  type="button"
                  className="ios-nav-switcher-btn"
                  aria-label={t("切换运行中的应用")}
                  onClick={() => setSwitcherOpen(true)}
                >
                  <IconApps size="extra-small" />
                  <span>{runningApps.length}</span>
                </button>
              ) : null}
              <button
                type="button"
                className="ios-nav-icon-btn"
                aria-label={t("聚焦搜索")}
                onClick={onOpenSpotlight}
              >
                <IconSearch size="small" />
              </button>
              <button
                type="button"
                className="ios-nav-icon-btn"
                aria-label={t("关闭应用")}
                onClick={() => onCloseApp(active)}
              >
                <IconClose size="small" />
              </button>
            </div>
          </header>

          <main className="ios-app-body">
            <AppErrorBoundary resetKey={active}>
              <Suspense
                fallback={
                  <div className="window-loading-fallback">
                    <Spin size="large" />
                  </div>
                }
              >
                {renderAppBody(active, { className: "ios-app-surface" })}
              </Suspense>
            </AppErrorBoundary>
          </main>

          <footer className="ios-home-bar">
            <button
              type="button"
              className="ios-home-btn"
              aria-label={t("返回主屏幕")}
              onClick={onGoHome}
            >
              <span className="ios-home-pill" aria-hidden="true" />
            </button>
          </footer>
        </div>
      ) : (
        <div className="ios-springboard">
          <header className="ios-status-bar" aria-label={t("系统状态栏")}>
            <div className="ios-status-left">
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
                  if (brandRef.current?.contains(event.target as Node)) return;
                  setBrandOpen(false);
                }}
                content={
                  <div className="brand-menu semi-always-light" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="brand-menu-item"
                      onClick={() => {
                        setBrandOpen(false);
                        onOpenApp("settings");
                      }}
                    >
                      {t("设置")}
                    </button>
                    <div className="dock-ctx-sep" />
                    <button
                      type="button"
                      role="menuitem"
                      className="brand-menu-item is-danger"
                      onClick={() => {
                        setBrandOpen(false);
                        onDisconnect();
                      }}
                    >
                      {t("退出登录")}
                    </button>
                  </div>
                }
              >
                <button
                  ref={brandRef}
                  type="button"
                  className="ios-status-pill"
                  onClick={() => {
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
                  <span>{formatClock(now)}</span>
                </button>
              </Popover>
            </div>

            <div className="ios-status-right">
              {cpuText ? (
                <span className="ios-status-cpu" aria-label={t("CPU 使用率")}>
                  CPU {cpuText}
                </span>
              ) : null}
              <button
                ref={bellRef}
                type="button"
                className={`ios-status-bell${notifOpen ? " is-open" : ""}`}
                aria-label={notifOpen ? t("收起通知中心") : t("展开通知中心")}
                aria-expanded={notifOpen}
                onClick={() => {
                  setBrandOpen(false);
                  setNotifOpen((prev) => !prev);
                }}
              >
                <IconBell size="small" />
              </button>
            </div>
          </header>

          <main className="ios-grid-scroll" aria-label={t("主屏幕应用")}>
            <div className="ios-grid">
              {gridApps.map((app) => {
                const isOpen = openedSet.has(app.id);
                return (
                  <button
                    key={app.id}
                    type="button"
                    className="ios-tile"
                    onClick={() => onOpenApp(app.id)}
                  >
                    <span className="ios-tile-icon-wrap">
                      {renderIcon(app.id)}
                      {isOpen ? (
                        <span
                          className="ios-tile-running"
                          title={t("运行中")}
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                    <span className="ios-tile-label">{t(app.name)}</span>
                  </button>
                );
              })}
            </div>
          </main>

          <div className="ios-bottom-area">
            <button
              type="button"
              className="ios-search-pill"
              onClick={onOpenSpotlight}
            >
              <IconSearch size="extra-small" />
              <span>{t("搜索")}</span>
            </button>

            <nav className="ios-dock" aria-label={t("常用应用")}>
              {dockApps.map((app) => {
                const isOpen = openedSet.has(app.id);
                return (
                  <button
                    key={app.id}
                    type="button"
                    className="ios-dock-item"
                    aria-label={t(app.name)}
                    onClick={() => onOpenApp(app.id)}
                  >
                    <span className="ios-tile-icon-wrap">
                      {renderIcon(app.id)}
                      {isOpen ? (
                        <span className="ios-tile-running" aria-hidden="true" />
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      )}

      <NotificationCenter
        client={client}
        open={notifOpen}
        triggerRef={bellRef}
        onClose={() => setNotifOpen(false)}
        onOpenNotificationSettings={onOpenNotificationSettings}
        onOpenTicket={onOpenTicket}
      />

      {switcherOpen ? (
        <div
          className="ios-switcher-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t("后台应用切换")}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) setSwitcherOpen(false);
          }}
        >
          <div className="ios-switcher-sheet">
            <div className="ios-switcher-head">
              <strong>{t("运行中的应用")}</strong>
              <button
                type="button"
                className="ios-nav-icon-btn"
                aria-label={t("关闭")}
                onClick={() => setSwitcherOpen(false)}
              >
                <IconClose size="small" />
              </button>
            </div>
            <div className="ios-switcher-list">
              {runningApps.map((app) => (
                <div
                  key={app.id}
                  className={`ios-switcher-row${app.id === active ? " is-active" : ""}`}
                >
                  <button
                    type="button"
                    className="ios-switcher-select"
                    onClick={() => {
                      setSwitcherOpen(false);
                      onOpenApp(app.id);
                    }}
                  >
                    <span className="ios-switcher-icon">
                      {renderIcon(app.id)}
                    </span>
                    <span className="ios-switcher-name">{t(app.name)}</span>
                  </button>
                  <button
                    type="button"
                    className="ios-nav-icon-btn"
                    aria-label={t("关闭应用")}
                    onClick={() => {
                      onCloseApp(app.id);
                      if (runningApps.length <= 2) setSwitcherOpen(false);
                    }}
                  >
                    <IconClose size="extra-small" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

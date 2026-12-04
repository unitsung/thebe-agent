import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Tooltip } from "../semi/index.ts";
import { useI18n } from "../i18n/index.ts";
import type { DockPrefs } from "../lib/desktop-prefs.ts";
import thebeIconUrl from "../thebe-icon.svg";

interface DockApp {
  id: string;
  name: string;
}

interface DockMenuState {
  x: number;
  y: number;
  app: DockApp;
  isOpen: boolean;
  isPinned: boolean;
  canMoveLeft: boolean;
  canMoveRight: boolean;
  hasClearableRecent: boolean;
}

interface DockActions {
  show: (id: string) => void;
  minimize: (id: string) => void;
  close: (id: string) => void;
  togglePin: (id: string) => void;
  movePinned: (id: string, delta: number) => void;
  removeRecent: (id: string) => void;
  clearRecent: () => void;
  openDockSettings: () => void;
}

function computeMagnifyScale(
  pointerX: number | null,
  el: HTMLElement | undefined
): number {
  if (pointerX === null || !el) return 1;
  const rect = el.getBoundingClientRect();
  const center = rect.left + rect.width / 2;
  const dist = Math.abs(pointerX - center);
  const radius = 132;
  if (dist >= radius) return 1;
  const wave = Math.cos((dist / radius) * (Math.PI / 2));
  return 1 + 0.36 * wave * wave;
}

function StartPanelIcon() {
  return (
    <span className="app-icon app-icon-launchpad" aria-hidden="true">
      <span className="launchpad-grid">
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
    </span>
  );
}

function DockContextMenu({
  menu,
  onClose,
  actions,
}: {
  menu: DockMenuState;
  onClose: () => void;
  actions: DockActions;
}): React.ReactPortal {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleDown(event: PointerEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        onClose();
      }
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("pointerdown", handleDown);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("pointerdown", handleDown);
      window.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  const left = Math.max(8, Math.min(menu.x, window.innerWidth - 204));
  const bottom = Math.max(12, window.innerHeight - menu.y + 8);

  return createPortal(
    <div
      ref={ref}
      className="dock-ctx-menu semi-always-light"
      role="menu"
      style={{ left, bottom }}
    >
      <div className="dock-ctx-title">{t(menu.app.name)}</div>
      {menu.isOpen ? (
        <>
          <button
            type="button"
            role="menuitem"
            className="dock-ctx-item"
            onClick={() => {
              actions.show(menu.app.id);
              onClose();
            }}
          >
            {t("显示窗口")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="dock-ctx-item"
            onClick={() => {
              actions.minimize(menu.app.id);
              onClose();
            }}
          >
            {t("最小化")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="dock-ctx-item is-danger"
            onClick={() => {
              actions.close(menu.app.id);
              onClose();
            }}
          >
            {t("关闭窗口")}
          </button>
        </>
      ) : (
        <button
          type="button"
          role="menuitem"
          className="dock-ctx-item"
          onClick={() => {
            actions.show(menu.app.id);
            onClose();
          }}
        >
          {t("打开应用")}
        </button>
      )}
      <div className="dock-ctx-sep" />
      <button
        type="button"
        role="menuitem"
        className="dock-ctx-item"
        onClick={() => {
          actions.togglePin(menu.app.id);
          onClose();
        }}
      >
        {menu.isPinned ? t("从程序坞移除固定") : t("在程序坞中保留")}
      </button>
      {menu.isPinned && menu.canMoveLeft ? (
        <button
          type="button"
          role="menuitem"
          className="dock-ctx-item"
          onClick={() => {
            actions.movePinned(menu.app.id, -1);
            onClose();
          }}
        >
          {t("向左移动")}
        </button>
      ) : null}
      {menu.isPinned && menu.canMoveRight ? (
        <button
          type="button"
          role="menuitem"
          className="dock-ctx-item"
          onClick={() => {
            actions.movePinned(menu.app.id, 1);
            onClose();
          }}
        >
          {t("向右移动")}
        </button>
      ) : null}
      {!menu.isPinned && !menu.isOpen ? (
        <button
          type="button"
          role="menuitem"
          className="dock-ctx-item"
          onClick={() => {
            actions.removeRecent(menu.app.id);
            onClose();
          }}
        >
          {t("从最近应用中移除")}
        </button>
      ) : null}
      {!menu.isPinned && menu.hasClearableRecent ? (
        <button
          type="button"
          role="menuitem"
          className="dock-ctx-item"
          onClick={() => {
            actions.clearRecent();
            onClose();
          }}
        >
          {t("清空最近应用")}
        </button>
      ) : null}
      <div className="dock-ctx-sep" />
      <button
        type="button"
        role="menuitem"
        className="dock-ctx-item"
        onClick={() => {
          actions.openDockSettings();
          onClose();
        }}
      >
        {t("程序坞设置…")}
      </button>
    </div>,
    document.body
  );
}

export function Dock({
  apps,
  renderIcon,
  prefs,
  opened,
  recent,
  active,
  startPanelOpen,
  mobile,
  onToggleStartPanel,
  onShowDesktop,
  onShowApp,
  onMinimizeApp,
  onCloseApp,
  onTogglePin,
  onMovePinned,
  onReorderPinned,
  onRemoveRecent,
  onClearRecent,
  onOpenDockSettings,
}: {
  apps: DockApp[];
  renderIcon: (id: string) => React.ReactNode;
  prefs: DockPrefs;
  opened: string[];
  recent: string[];
  active?: string;
  startPanelOpen: boolean;
  mobile: boolean;
  onToggleStartPanel: () => void;
  onShowDesktop: () => void;
  onShowApp: (id: string) => void;
  onMinimizeApp: (id: string) => void;
  onCloseApp: (id: string) => void;
  onTogglePin: (id: string) => void;
  onMovePinned: (id: string, delta: number) => void;
  onReorderPinned: (sourceId: string, targetId: string) => void;
  onRemoveRecent: (id: string) => void;
  onClearRecent: () => void;
  onOpenDockSettings: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [pointerX, setPointerX] = useState<number | null>(null);
  const [menu, setMenu] = useState<DockMenuState | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const itemRefs = useRef(new Map<string, HTMLButtonElement>());

  const appById = new Map(apps.map((item) => [item.id, item]));
  const pinnedApps = prefs.pinned
    .map((id) => appById.get(id))
    .filter((app): app is DockApp => Boolean(app));
  const pinnedSet = new Set(prefs.pinned);

  const openUnpinned = opened.filter(
    (id) => !pinnedSet.has(id) && appById.has(id)
  );
  const closedRecent = prefs.showRecent
    ? recent
        .filter(
          (id) =>
            !pinnedSet.has(id) && !openUnpinned.includes(id) && appById.has(id)
        )
        .slice(0, Math.max(0, (prefs.maxRecent ?? 3) - openUnpinned.length))
    : [];
  const recentIds = [...openUnpinned, ...closedRecent];
  const recentApps = recentIds
    .map((id) => appById.get(id))
    .filter((app): app is DockApp => Boolean(app));

  const useMagnify = prefs.magnification && !mobile && !dragId;

  function magnifyMotion(refKey: string) {
    const scale = useMagnify
      ? computeMagnifyScale(pointerX, itemRefs.current.get(refKey))
      : 1;
    const lift = scale > 1 ? -(scale - 1) * 28 : 0;
    const spread = scale > 1 ? (scale - 1) * 14 : 0;
    return {
      itemStyle:
        spread > 0 ? { marginInline: `${spread.toFixed(1)}px` } : undefined,
      stageStyle: useMagnify
        ? {
            transform: `translateY(${lift.toFixed(1)}px) scale(${scale.toFixed(3)})`,
          }
        : undefined,
    };
  }

  function renderDockButton(
    app: DockApp,
    isPinned: boolean,
    pinnedIndex: number
  ): React.JSX.Element {
    const isOpen = opened.includes(app.id);
    const isActive = active === app.id && !startPanelOpen;
    const { itemStyle, stageStyle } = magnifyMotion(app.id);

    return (
      <Tooltip key={app.id} content={t(app.name)}>
        <button
          ref={(node) => {
            if (node) itemRefs.current.set(app.id, node);
            else itemRefs.current.delete(app.id);
          }}
          id={`dock-${app.id}`}
          type="button"
          className={`dock-item${dragId === app.id ? " is-dragging" : ""}${dropTargetId === app.id ? " is-drop-target" : ""}`}
          style={itemStyle}
          draggable={isPinned && !mobile}
          aria-label={t("切换到{name}", { name: t(app.name) })}
          aria-current={isActive ? "true" : undefined}
          data-open={isOpen}
          data-pinned={isPinned}
          onDragStart={(event) => {
            if (!isPinned || mobile) return;
            setDragId(app.id);
            setPointerX(null);
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", app.id);
          }}
          onDragOver={(event) => {
            if (!isPinned || !dragId || dragId === app.id) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
            setDropTargetId(app.id);
          }}
          onDragLeave={() => {
            if (dropTargetId === app.id) setDropTargetId(null);
          }}
          onDrop={(event) => {
            event.preventDefault();
            if (isPinned && dragId && dragId !== app.id) {
              onReorderPinned?.(dragId, app.id);
            }
            setDragId(null);
            setDropTargetId(null);
          }}
          onDragEnd={() => {
            setDragId(null);
            setDropTargetId(null);
          }}
          onClick={() => onShowApp(app.id)}
          onContextMenu={(event) => {
            event.preventDefault();
            setMenu({
              x: event.clientX,
              y: event.clientY,
              app,
              isOpen,
              isPinned,
              canMoveLeft: isPinned && pinnedIndex > 0,
              canMoveRight: isPinned && pinnedIndex < pinnedApps.length - 1,
              hasClearableRecent: closedRecent.length > 0,
            });
          }}
        >
          <span className="dock-icon-stage" style={stageStyle}>
            {renderIcon(app.id)}
          </span>
          <span className="dock-dot" aria-hidden="true" />
        </button>
      </Tooltip>
    );
  }

  const startMotion = magnifyMotion("__start__");
  const desktopMotion = magnifyMotion("__desktop__");
  const hasLeading = prefs.showStartPanel || prefs.showDesktopButton;

  return (
    <footer className="dock-wrap">
      <nav
        className="dock"
        aria-label={t("应用切换")}
        onPointerMove={(event) => {
          if (useMagnify) setPointerX(event.clientX);
        }}
        onPointerLeave={() => setPointerX(null)}
      >
        {prefs.showStartPanel ? (
          <Tooltip content={t("启动台")}>
            <button
              ref={(node) => {
                if (node) itemRefs.current.set("__start__", node);
                else itemRefs.current.delete("__start__");
              }}
              id="dock-start-panel"
              type="button"
              className="dock-item dock-start"
              style={startMotion.itemStyle}
              aria-label={t("启动台")}
              aria-expanded={startPanelOpen}
              aria-current={startPanelOpen ? "true" : undefined}
              onClick={onToggleStartPanel}
            >
              <span className="dock-icon-stage" style={startMotion.stageStyle}>
                <StartPanelIcon />
              </span>
              <span className="dock-dot" aria-hidden="true" />
            </button>
          </Tooltip>
        ) : null}

        {prefs.showDesktopButton ? (
          <Tooltip content={t("显示桌面")}>
            <button
              ref={(node) => {
                if (node) itemRefs.current.set("__desktop__", node);
                else itemRefs.current.delete("__desktop__");
              }}
              type="button"
              className="dock-item dock-desktop"
              style={desktopMotion.itemStyle}
              aria-label={t("桌面")}
              aria-current={!active && !startPanelOpen ? "true" : undefined}
              onClick={onShowDesktop}
            >
              <span
                className="dock-icon-stage"
                style={desktopMotion.stageStyle}
              >
                <img
                  className="dock-brand-icon"
                  src={thebeIconUrl}
                  alt=""
                  aria-hidden="true"
                />
              </span>
              <span className="dock-dot" aria-hidden="true" />
            </button>
          </Tooltip>
        ) : null}

        {hasLeading && (pinnedApps.length > 0 || recentApps.length > 0) ? (
          <span
            className="dock-divider dock-divider-start"
            aria-hidden="true"
          />
        ) : null}

        {pinnedApps.map((app, index) => renderDockButton(app, true, index))}

        {pinnedApps.length > 0 && recentApps.length > 0 ? (
          <span
            className="dock-divider dock-divider-recent"
            aria-hidden="true"
          />
        ) : null}

        {recentApps.map((app) => renderDockButton(app, false, -1))}
      </nav>

      {menu ? (
        <DockContextMenu
          menu={menu}
          onClose={() => setMenu(null)}
          actions={{
            show: onShowApp,
            minimize: onMinimizeApp,
            close: onCloseApp,
            togglePin: onTogglePin,
            movePinned: onMovePinned,
            removeRecent: onRemoveRecent,
            clearRecent: onClearRecent,
            openDockSettings: onOpenDockSettings,
          }}
        />
      ) : null}
    </footer>
  );
}

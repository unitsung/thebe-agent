import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Tooltip } from "./semi/index.js";
import thebeIconUrl from "./thebe-icon.svg";

function computeMagnifyScale(pointerX, el) {
  if (pointerX === null || !el) return 1;
  const rect = el.getBoundingClientRect();
  const center = rect.left + rect.width / 2;
  const dist = Math.abs(pointerX - center);
  const radius = 128;
  if (dist >= radius) return 1;
  const wave = Math.cos((dist / radius) * (Math.PI / 2));
  return 1 + 0.34 * wave * wave;
}

function DockContextMenu({ menu, onClose, actions }) {
  const ref = useRef(null);

  useEffect(() => {
    function handleDown(event) {
      if (ref.current && !ref.current.contains(event.target)) {
        onClose();
      }
    }
    function handleKey(event) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("pointerdown", handleDown);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("pointerdown", handleDown);
      window.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  const left = Math.max(8, Math.min(menu.x, window.innerWidth - 196));
  const bottom = Math.max(12, window.innerHeight - menu.y + 8);

  return createPortal(
    <div
      ref={ref}
      className="dock-ctx-menu semi-always-light"
      role="menu"
      style={{ left, bottom }}
    >
      <div className="dock-ctx-title">{menu.app.name}</div>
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
            显示窗口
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
            最小化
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
            关闭窗口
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
          打开应用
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
        {menu.isPinned ? "从程序坞取消固定" : "固定到程序坞左侧"}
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
          向左移动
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
          向右移动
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
        程序坞设置…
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
  mobile,
  onShowDesktop,
  onShowApp,
  onMinimizeApp,
  onCloseApp,
  onTogglePin,
  onMovePinned,
  onOpenDockSettings,
}) {
  const [pointerX, setPointerX] = useState(null);
  const [menu, setMenu] = useState(null);
  const itemRefs = useRef(new Map());

  const appById = new Map(apps.map((item) => [item.id, item]));
  const pinnedApps = prefs.pinned.map((id) => appById.get(id)).filter(Boolean);
  const pinnedSet = new Set(prefs.pinned);

  const recentIds = prefs.showRecent
    ? [...new Set([...opened, ...recent])].filter(
        (id) => !pinnedSet.has(id) && appById.has(id)
      )
    : [];
  const recentApps = recentIds.map((id) => appById.get(id));

  const useMagnify = prefs.magnification && !mobile;

  function renderDockButton(app, isPinned, pinnedIndex) {
    const isOpen = opened.includes(app.id);
    const isActive = active === app.id;
    const scale = useMagnify
      ? computeMagnifyScale(pointerX, itemRefs.current.get(app.id))
      : 1;
    const lift = scale > 1 ? -(scale - 1) * 26 : 0;

    return (
      <Tooltip key={app.id} content={app.name}>
        <button
          ref={(node) => {
            if (node) itemRefs.current.set(app.id, node);
            else itemRefs.current.delete(app.id);
          }}
          id={`dock-${app.id}`}
          type="button"
          className="dock-item"
          aria-label={`切换到${app.name}`}
          aria-current={isActive ? "true" : undefined}
          data-open={isOpen}
          data-pinned={isPinned}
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
            });
          }}
        >
          <span
            className="dock-icon-stage"
            style={
              useMagnify
                ? {
                    transform: `translateY(${lift.toFixed(1)}px) scale(${scale.toFixed(3)})`,
                  }
                : undefined
            }
          >
            {renderIcon(app.id)}
          </span>
          <span className="dock-dot" aria-hidden="true" />
        </button>
      </Tooltip>
    );
  }

  const desktopScale = useMagnify
    ? computeMagnifyScale(pointerX, itemRefs.current.get("__desktop__"))
    : 1;
  const desktopLift = desktopScale > 1 ? -(desktopScale - 1) * 26 : 0;

  return (
    <footer className="dock-wrap">
      <nav
        className="dock"
        aria-label="应用切换"
        onPointerMove={(event) => {
          if (useMagnify) setPointerX(event.clientX);
        }}
        onPointerLeave={() => setPointerX(null)}
      >
        {prefs.showDesktopButton ? (
          <>
            <Tooltip content="显示桌面">
              <button
                ref={(node) => {
                  if (node) itemRefs.current.set("__desktop__", node);
                  else itemRefs.current.delete("__desktop__");
                }}
                type="button"
                className="dock-item dock-desktop"
                aria-label="桌面"
                aria-current={!active ? "true" : undefined}
                onClick={onShowDesktop}
              >
                <span
                  className="dock-icon-stage"
                  style={
                    useMagnify
                      ? {
                          transform: `translateY(${desktopLift.toFixed(1)}px) scale(${desktopScale.toFixed(3)})`,
                        }
                      : undefined
                  }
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
            {pinnedApps.length > 0 || recentApps.length > 0 ? (
              <span className="dock-divider" aria-hidden="true" />
            ) : null}
          </>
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
            openDockSettings: onOpenDockSettings,
          }}
        />
      ) : null}
    </footer>
  );
}

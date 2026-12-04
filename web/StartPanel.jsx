import React, { useEffect, useMemo, useRef, useState } from "react";
import { Input } from "./semi/index.js";

const APP_DESCRIPTIONS = {
  chat: "与助手实时对话、语音与文件协作",
  tickets: "管理并跟踪后台持续执行的工单",
  skills: "启用技能说明与外部 MCP 扩展工具",
  schedules: "定时自动巡检与周期任务",
  memory: "查看与管理助手的长期记忆",
  doctor: "检查核心连接、运行状态与隔离安全",
  settings: "通用偏好、桌面程序坞、推送与渠道",
};

export function StartPanel({
  open,
  apps,
  renderIcon,
  opened,
  pinned,
  onLaunch,
  onTogglePin,
  onShowDesktop,
  onOpenDockSettings,
  onClose,
}) {
  const [query, setQuery] = useState("");
  const panelRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return undefined;
    }
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    function handleKey(event) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKey);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", handleKey);
    };
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter((app) => {
      const desc = APP_DESCRIPTIONS[app.id] ?? "";
      return (
        app.name.toLowerCase().includes(q) ||
        app.id.toLowerCase().includes(q) ||
        desc.toLowerCase().includes(q)
      );
    });
  }, [apps, query]);

  if (!open) return null;

  const pinnedSet = new Set(pinned);

  return (
    <div
      className="start-panel-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="启动台"
      onPointerDown={(event) => {
        if (panelRef.current && !panelRef.current.contains(event.target)) {
          onClose();
        }
      }}
    >
      <div ref={panelRef} className="start-panel">
        <div className="start-panel-search semi-always-light">
          <Input
            ref={inputRef}
            size="large"
            showClear
            value={query}
            placeholder="搜索应用…"
            aria-label="搜索应用"
            onChange={(next) => setQuery(next)}
            onEnterPress={() => {
              if (filtered.length > 0) {
                onLaunch(filtered[0].id);
                onClose();
              }
            }}
          />
        </div>

        {filtered.length === 0 ? (
          <div className="start-panel-empty">未找到匹配的应用</div>
        ) : (
          <div className="start-panel-grid" role="list">
            {filtered.map((app) => {
              const isOpen = opened.includes(app.id);
              const isPinned = pinnedSet.has(app.id);
              return (
                <div key={app.id} className="start-app-card" role="listitem">
                  <button
                    type="button"
                    className="start-app-launch"
                    onClick={() => {
                      onLaunch(app.id);
                      onClose();
                    }}
                  >
                    <span className="start-app-icon-wrap">
                      {renderIcon(app.id)}
                      {isOpen ? (
                        <span
                          className="start-app-running"
                          title="运行中"
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                    <span className="start-app-name">{app.name}</span>
                    <span className="start-app-desc">
                      {APP_DESCRIPTIONS[app.id] ?? ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`start-app-pin${isPinned ? " is-pinned" : ""}`}
                    aria-label={
                      isPinned
                        ? `从程序坞取消固定${app.name}`
                        : `将${app.name}固定到程序坞`
                    }
                    onClick={(event) => {
                      event.stopPropagation();
                      onTogglePin(app.id);
                    }}
                  >
                    {isPinned ? "已固定" : "固定到 Dock"}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <footer className="start-panel-foot">
          <button
            type="button"
            className="start-foot-link"
            onClick={() => {
              onShowDesktop();
              onClose();
            }}
          >
            显示桌面
          </button>
          <button
            type="button"
            className="start-foot-link"
            onClick={() => {
              onClose();
              onOpenDockSettings();
            }}
          >
            自定义程序坞…
          </button>
        </footer>
      </div>
    </div>
  );
}

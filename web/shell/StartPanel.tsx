import React, { useEffect, useMemo, useRef, useState } from "react";
import { IconBookmark, Input } from "../semi/index.ts";
import { useI18n } from "../i18n/index.ts";

interface StartPanelApp {
  id: string;
  name: string;
}

const APP_DESCRIPTIONS: Record<string, string> = {
  chat: "与助手实时对话、语音与文件协作",
  tickets: "管理并跟踪后台持续执行的工单",
  skills: "启用技能说明与外部 MCP 扩展工具",
  downloads: "下载队列管理与 Prowlarr / CloudSaver / SQMusic 资源搜索",
  mediahub: "CloudSaver、AutoBangumi、QMediaSync、夸克自动转存与影视请求",
  plugins: "管理 NAS 内置能力包（含 PPT Studio、Code Mode）与 Pi 社区扩展",
  files: "浏览 Core 输出产物 (PPT/报告) 与已挂载 NAS 存储目录",
  terminal: "在受控审计策略下执行主机检查与运维命令",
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
}: {
  open: boolean;
  apps: StartPanelApp[];
  renderIcon: (id: string) => React.ReactNode;
  opened: string[];
  pinned: string[];
  onLaunch: (id: string) => void;
  onTogglePin: (id: string) => void;
  onShowDesktop: () => void;
  onOpenDockSettings: () => void;
  onClose: () => void;
}): React.JSX.Element | null {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState("");
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return undefined;
    }
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    function handleKey(event: KeyboardEvent) {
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
      const desc = t(APP_DESCRIPTIONS[app.id] ?? "");
      return (
        t(app.name).toLowerCase().includes(q) ||
        app.name.toLowerCase().includes(q) ||
        app.id.toLowerCase().includes(q) ||
        desc.toLowerCase().includes(q)
      );
    });
  }, [apps, query, locale, t]);

  if (!open) return null;

  const pinnedSet = new Set(pinned);

  return (
    <div
      className="start-panel-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t("启动台")}
      onPointerDown={(event) => {
        if (
          panelRef.current &&
          !panelRef.current.contains(event.target as Node)
        ) {
          onClose();
        }
      }}
    >
      <div ref={panelRef} className="start-panel">
        <div className="start-panel-search">
          <Input
            ref={inputRef}
            size="large"
            showClear
            value={query}
            placeholder={t("搜索应用…")}
            aria-label={t("搜索应用")}
            onChange={(next) => setQuery(next)}
            onEnterPress={() => {
              const first = filtered[0];
              if (first) {
                onLaunch(first.id);
                onClose();
              }
            }}
          />
        </div>

        {filtered.length === 0 ? (
          <div className="start-panel-empty">{t("未找到匹配的应用")}</div>
        ) : (
          <div className="start-panel-grid" role="list">
            {filtered.map((app) => {
              const isOpen = opened.includes(app.id);
              const isPinned = pinnedSet.has(app.id);
              return (
                <div
                  key={app.id}
                  className={`start-app-card${isPinned ? " is-pinned" : ""}`}
                  role="listitem"
                >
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
                          title={t("运行中")}
                          aria-hidden="true"
                        />
                      ) : null}
                    </span>
                    <span className="start-app-name">{t(app.name)}</span>
                    <span className="start-app-desc">
                      {t(APP_DESCRIPTIONS[app.id] ?? "")}
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`start-app-pin${isPinned ? " is-pinned" : ""}`}
                    title={
                      isPinned
                        ? t("从程序坞取消固定{name}", { name: t(app.name) })
                        : t("将{name}固定到程序坞", { name: t(app.name) })
                    }
                    aria-label={
                      isPinned
                        ? t("从程序坞取消固定{name}", { name: t(app.name) })
                        : t("将{name}固定到程序坞", { name: t(app.name) })
                    }
                    onClick={(event) => {
                      event.stopPropagation();
                      onTogglePin(app.id);
                    }}
                  >
                    <IconBookmark
                      size="small"
                      style={{ transform: "rotate(45deg)" }}
                    />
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
            {t("显示桌面")}
          </button>
          <button
            type="button"
            className="start-foot-link"
            onClick={() => {
              onClose();
              onOpenDockSettings();
            }}
          >
            {t("自定义程序坞…")}
          </button>
        </footer>
      </div>
    </div>
  );
}

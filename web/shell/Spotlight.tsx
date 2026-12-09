import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  IconClose,
  IconDesktop,
  IconSearch,
  IconSetting,
} from "../semi/index.ts";
import { APP_DESCRIPTIONS } from "./app-registry.tsx";
import { useI18n } from "../i18n/index.ts";

interface SpotlightApp {
  id: string;
  name: string;
}

const SETTINGS_TABS: Array<{ id: string; label: string; keywords: string }> = [
  { id: "general", label: "通用", keywords: "general language locale" },
  {
    id: "appearance",
    label: "桌面与程序坞",
    keywords: "appearance dock theme",
  },
  { id: "push", label: "推送通知", keywords: "push apns notification" },
  { id: "oauth", label: "配对与连接", keywords: "oauth pair connect" },
  { id: "providers", label: "模型提供商", keywords: "provider model api key" },
  { id: "policy", label: "自主策略", keywords: "policy autonomy permission" },
  {
    id: "integrations",
    label: "服务集成",
    keywords: "integrations nas qbittorrent",
  },
  { id: "im", label: "即时通讯", keywords: "im wechat telegram" },
  { id: "usage", label: "用量", keywords: "usage tokens cost" },
  { id: "security", label: "安全与系统", keywords: "security sandbox" },
];

interface SpotlightItem {
  key: string;
  group: "apps" | "settings" | "actions";
  title: string;
  desc: string;
  badge?: string;
  searchText: string;
  icon: React.ReactNode;
  run: () => void;
}

export function Spotlight({
  open,
  apps,
  opened,
  renderIcon,
  onLaunchApp,
  onOpenSettingsTab,
  onShowDesktop,
  onCloseAllWindows,
  onClose,
}: {
  open: boolean;
  apps: SpotlightApp[];
  opened: string[];
  renderIcon: (id: string) => React.ReactNode;
  onLaunchApp: (id: string) => void;
  onOpenSettingsTab: (tab: string) => void;
  onShowDesktop: () => void;
  onCloseAllWindows: () => void;
  onClose: () => void;
}): React.JSX.Element | null {
  const { locale, t } = useI18n();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setSelectedIndex(0);
      return undefined;
    }
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const allItems = useMemo<SpotlightItem[]>(() => {
    const openedSet = new Set(opened);
    const appItems: SpotlightItem[] = apps.map((app) => {
      const title = t(app.name);
      const desc = t(APP_DESCRIPTIONS[app.id] ?? "");
      return {
        key: `app:${app.id}`,
        group: "apps",
        title,
        desc,
        badge: openedSet.has(app.id) ? t("运行中") : undefined,
        searchText: `${title} ${app.name} ${app.id} ${desc}`.toLowerCase(),
        icon: <span className="spotlight-app-icon">{renderIcon(app.id)}</span>,
        run: () => onLaunchApp(app.id),
      };
    });

    const settingItems: SpotlightItem[] = SETTINGS_TABS.map((tab) => {
      const label = t(tab.label);
      return {
        key: `setting:${tab.id}`,
        group: "settings",
        title: `${t("设置")} · ${label}`,
        desc: t("直达设置标签页"),
        searchText:
          `${t("设置")} settings ${label} ${tab.id} ${tab.keywords}`.toLowerCase(),
        icon: (
          <span className="spotlight-action-icon">
            <IconSetting size="default" />
          </span>
        ),
        run: () => onOpenSettingsTab(tab.id),
      };
    });

    const actionItems: SpotlightItem[] = [
      {
        key: "action:desktop",
        group: "actions",
        title: t("显示桌面"),
        desc: t("最小化或隐藏当前所有窗口"),
        searchText: `${t("显示桌面")} show desktop minimize`.toLowerCase(),
        icon: (
          <span className="spotlight-action-icon">
            <IconDesktop size="default" />
          </span>
        ),
        run: onShowDesktop,
      },
      {
        key: "action:close-all",
        group: "actions",
        title: t("关闭全部窗口"),
        desc: t("关闭所有已打开的应用窗口"),
        searchText: `${t("关闭全部窗口")} close all windows`.toLowerCase(),
        icon: (
          <span className="spotlight-action-icon">
            <IconClose size="default" />
          </span>
        ),
        run: onCloseAllWindows,
      },
      {
        key: "action:dock",
        group: "actions",
        title: t("自定义程序坞"),
        desc: t("调整程序坞位置、缩放与固定应用"),
        searchText: `${t("自定义程序坞")} dock settings`.toLowerCase(),
        icon: (
          <span className="spotlight-action-icon">
            <IconSetting size="default" />
          </span>
        ),
        run: () => onOpenSettingsTab("appearance"),
      },
    ];

    return [...appItems, ...settingItems, ...actionItems];
  }, [
    apps,
    opened,
    locale,
    t,
    renderIcon,
    onLaunchApp,
    onOpenSettingsTab,
    onShowDesktop,
    onCloseAllWindows,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter((item) => item.searchText.includes(q));
  }, [allItems, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [open, selectedIndex]);

  if (!open) return null;

  const groupLabels: Record<SpotlightItem["group"], string> = {
    apps: t("应用"),
    settings: t("设置直达"),
    actions: t("桌面操作"),
  };

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (filtered.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % filtered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex(
        (prev) => (prev - 1 + filtered.length) % filtered.length
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = filtered[selectedIndex] ?? filtered[0];
      if (target) {
        onClose();
        target.run();
      }
    }
  }

  let lastGroup: SpotlightItem["group"] | null = null;

  return (
    <div
      className="spotlight-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t("聚焦搜索")}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="spotlight-dialog">
        <div className="spotlight-input-row">
          <span className="spotlight-search-icon" aria-hidden="true">
            <IconSearch size="large" />
          </span>
          <input
            ref={inputRef}
            type="text"
            className="spotlight-input"
            value={query}
            placeholder={t("搜索应用、设置项或桌面操作…")}
            aria-label={t("搜索应用、设置项或桌面操作")}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          <kbd className="spotlight-esc-hint">ESC</kbd>
        </div>

        <div className="spotlight-list" role="listbox">
          {filtered.length === 0 ? (
            <div className="spotlight-empty">{t("未找到匹配的应用或操作")}</div>
          ) : (
            filtered.map((item, idx) => {
              const showGroup = item.group !== lastGroup;
              lastGroup = item.group;
              const isSelected = idx === selectedIndex;
              return (
                <React.Fragment key={item.key}>
                  {showGroup ? (
                    <div className="spotlight-group-label">
                      {groupLabels[item.group]}
                    </div>
                  ) : null}
                  <button
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`spotlight-item${isSelected ? " is-selected" : ""}`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => {
                      onClose();
                      item.run();
                    }}
                  >
                    <span className="spotlight-item-icon">{item.icon}</span>
                    <span className="spotlight-item-meta">
                      <span className="spotlight-item-title">{item.title}</span>
                      <span className="spotlight-item-desc">{item.desc}</span>
                    </span>
                    {item.badge ? (
                      <span className="spotlight-item-badge">{item.badge}</span>
                    ) : null}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        <footer className="spotlight-foot">
          <span>↑↓ {t("选择")}</span>
          <span>↵ {t("打开")}</span>
          <span>⌘K {t("切换")}</span>
        </footer>
      </div>
    </div>
  );
}

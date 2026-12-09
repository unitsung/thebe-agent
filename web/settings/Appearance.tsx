import React, { useRef, useState } from "react";
import {
  Button,
  IconArrowDown,
  IconArrowUp,
  IconDelete,
  IconDrag,
  IconPlus,
  Input,
  List,
  Radio,
  RadioGroup,
  Space,
  TabPane,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from "../semi/index.ts";
import {
  CUSTOM_WALLPAPER_PREFIX,
  DEFAULT_DOCK_PREFS,
  WALLPAPERS,
  type CustomWallpaper,
  type DockPrefs,
  type WallpaperId,
} from "../lib/desktop-prefs.ts";
import { useI18n } from "../i18n/index.ts";
import { Section, Switch } from "./ui.tsx";
import { APP_DESCRIPTIONS, AppIcon } from "../shell/app-registry.tsx";

const RECENT_LIMITS = [1, 2, 3, 4, 5];

const WALLPAPER_LABELS: Record<WallpaperId, string> = {
  dusk: "星月夜",
  aurora: "极光",
  ocean: "深海",
  graphite: "石墨",
  ember: "暮色",
};

const UPLOAD_MAX_BYTES = 1_500_000;

function isWallpaperUrl(value: string): boolean {
  return (
    /^https?:\/\/\S+$/i.test(value) ||
    /^data:image\/[\w.+-]+;base64,/i.test(value)
  );
}

interface AppearanceApp {
  id: string;
  name: string;
}

function SettingRow({
  title,
  hint,
  control,
}: {
  title: React.ReactNode;
  hint: React.ReactNode;
  control: React.ReactNode;
}): React.JSX.Element {
  return (
    <List.Item
      className="st-setting-row"
      align="center"
      main={
        <div className="st-setting-copy">
          <Typography.Text strong>{title}</Typography.Text>
          <Typography.Text type="tertiary" size="small">
            {hint}
          </Typography.Text>
        </div>
      }
      extra={<div className="st-setting-control">{control}</div>}
    />
  );
}

function DockAppRow({
  app,
  pinned,
  first,
  last,
  dragging,
  dropTarget,
  onTogglePin,
  onMove,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onDragEnd,
}: {
  app: AppearanceApp;
  pinned: boolean;
  first: boolean;
  last: boolean;
  dragging: boolean;
  dropTarget: boolean;
  onTogglePin: () => void;
  onMove: (delta: number) => void;
  onDragStart?: () => void;
  onDragOver?: (event: React.DragEvent<HTMLDivElement>) => void;
  onDragLeave?: () => void;
  onDrop?: (event: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const className = [
    "st-dock-row",
    pinned ? "is-pinned" : "is-unpinned",
    dragging ? "is-dragging" : "",
    dropTarget ? "is-drop-target" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <List.Item className={className}>
      <div
        className="st-dock-row-inner"
        draggable={pinned}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        onDragEnd={onDragEnd}
      >
        {pinned ? (
          <span className="st-dock-grip" aria-hidden="true">
            <IconDrag size="small" />
          </span>
        ) : null}
        <span className="st-dock-app">
          <AppIcon id={app.id} />
        </span>
        <div className="st-dock-copy">
          <div className="st-dock-title">
            <strong>{t(app.name)}</strong>
            <Tag color={pinned ? "blue" : "grey"} type="light" size="small">
              {pinned ? t("已固定") : t("未固定")}
            </Tag>
          </div>
          <span className="st-dock-desc">
            {t(APP_DESCRIPTIONS[app.id] ?? "")}
          </span>
        </div>
        <div className="st-dock-actions">
          {pinned ? (
            <Space spacing={2}>
              <Tooltip content={t("上移")}>
                <Button
                  size="small"
                  theme="borderless"
                  type="tertiary"
                  icon={<IconArrowUp />}
                  disabled={first}
                  aria-label={t("上移{name}", { name: t(app.name) })}
                  onClick={() => onMove(-1)}
                />
              </Tooltip>
              <Tooltip content={t("下移")}>
                <Button
                  size="small"
                  theme="borderless"
                  type="tertiary"
                  icon={<IconArrowDown />}
                  disabled={last}
                  aria-label={t("下移{name}", { name: t(app.name) })}
                  onClick={() => onMove(1)}
                />
              </Tooltip>
              <Button
                size="small"
                theme="borderless"
                type="tertiary"
                onClick={onTogglePin}
              >
                {t("取消固定")}
              </Button>
            </Space>
          ) : (
            <Button
              size="small"
              theme="light"
              type="primary"
              onClick={onTogglePin}
            >
              {t("固定到程序坞")}
            </Button>
          )}
        </div>
      </div>
    </List.Item>
  );
}

export function AppearanceTab({
  apps,
  dockPrefs,
  recentApps = [],
  onChangeDockPrefs,
  onClearRecent,
}: {
  apps: AppearanceApp[];
  dockPrefs: DockPrefs;
  recentApps?: string[];
  onChangeDockPrefs: (prefs: DockPrefs) => void;
  onClearRecent?: () => void;
}): React.JSX.Element | null {
  const { t } = useI18n();
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const [customName, setCustomName] = useState("");
  const [customUrl, setCustomUrl] = useState("");
  const [wallpaperError, setWallpaperError] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!dockPrefs || !onChangeDockPrefs) return null;

  const customWallpapers = dockPrefs.customWallpapers ?? [];

  const pinnedSet = new Set(dockPrefs.pinned);
  const pinnedList = dockPrefs.pinned
    .map((id) => apps.find((app) => app.id === id))
    .filter((app): app is AppearanceApp => Boolean(app));
  const unpinnedList = apps.filter((app) => !pinnedSet.has(app.id));
  const recentUnpinnedCount = recentApps.filter(
    (id) => !pinnedSet.has(id)
  ).length;

  function update(patch: Partial<DockPrefs>) {
    onChangeDockPrefs({ ...dockPrefs, ...patch });
  }

  function addCustomWallpaper(url: string, rawName: string) {
    const trimmedUrl = url.trim();
    if (!isWallpaperUrl(trimmedUrl)) {
      setWallpaperError(t("请输入以 http(s) 开头的图片地址，或上传本地图片。"));
      return;
    }
    if (customWallpapers.length >= 8) {
      setWallpaperError(t("最多保存 8 张自定义壁纸。"));
      return;
    }
    const id = `w${Date.now().toString(36)}${Math.random()
      .toString(36)
      .slice(2, 6)}`;
    const entry: CustomWallpaper = {
      id,
      name: (rawName.trim() || t("自定义壁纸")).slice(0, 60),
      url: trimmedUrl,
    };
    setWallpaperError("");
    setCustomName("");
    setCustomUrl("");
    update({
      customWallpapers: [...customWallpapers, entry],
      wallpaper: `${CUSTOM_WALLPAPER_PREFIX}${id}`,
    });
  }

  function handleWallpaperFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setWallpaperError(t("请选择图片文件。"));
      return;
    }
    if (file.size > UPLOAD_MAX_BYTES) {
      setWallpaperError(t("图片不能超过 1.5 MB，建议改用在线图片地址。"));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        addCustomWallpaper(reader.result, file.name.replace(/\.[^.]+$/, ""));
      }
    };
    reader.onerror = () => setWallpaperError(t("读取图片失败。"));
    reader.readAsDataURL(file);
  }

  function removeCustomWallpaper(id: string) {
    const selected = dockPrefs.wallpaper === `${CUSTOM_WALLPAPER_PREFIX}${id}`;
    update({
      customWallpapers: customWallpapers.filter((item) => item.id !== id),
      ...(selected ? { wallpaper: DEFAULT_DOCK_PREFS.wallpaper } : {}),
    });
  }

  function togglePin(id: string) {
    const nextPinned = pinnedSet.has(id)
      ? dockPrefs.pinned.filter((item) => item !== id)
      : [...dockPrefs.pinned, id];
    update({ pinned: nextPinned });
  }

  function movePinned(id: string, delta: number) {
    const idx = dockPrefs.pinned.indexOf(id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= dockPrefs.pinned.length) return;
    const next = [...dockPrefs.pinned];
    const current = next[idx];
    const replacement = next[target];
    if (current === undefined || replacement === undefined) return;
    next[idx] = replacement;
    next[target] = current;
    update({ pinned: next });
  }

  function reorderPinned(sourceId: string, targetId: string) {
    const from = dockPrefs.pinned.indexOf(sourceId);
    const to = dockPrefs.pinned.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) return;
    const next = [...dockPrefs.pinned];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    update({ pinned: next });
  }

  return (
    <div className="st-stack">
      <Section
        title={t("桌面壁纸")}
        hint={t(
          "选择内置背景，或上传 / 引用自己的图片；自定义壁纸只保存在此浏览器。"
        )}
      >
        <Tabs type="line" className="st-wallpaper-tabs">
          <TabPane tab={t("内置壁纸")} itemKey="builtin">
            <RadioGroup
              type="pureCard"
              className="st-wallpaper-group"
              value={dockPrefs.wallpaper}
              aria-label={t("桌面壁纸")}
              onChange={(event) => update({ wallpaper: event.target.value })}
            >
              {WALLPAPERS.map((id) => (
                <Radio key={id} value={id} className="st-wallpaper-option">
                  <span
                    className="st-wallpaper-preview"
                    data-wallpaper={id}
                    aria-hidden="true"
                  />
                  <span className="st-wallpaper-name">
                    {t(WALLPAPER_LABELS[id])}
                  </span>
                </Radio>
              ))}
            </RadioGroup>
          </TabPane>

          <TabPane tab={t("自定义壁纸")} itemKey="custom">
            <div className="st-stack">
              <div className="st-wallpaper-form">
                <Input
                  value={customUrl}
                  placeholder={t("图片地址（https://…）")}
                  aria-label={t("图片地址")}
                  onChange={setCustomUrl}
                  onEnterPress={() => addCustomWallpaper(customUrl, customName)}
                />
                <Input
                  value={customName}
                  placeholder={t("壁纸名称（可选）")}
                  aria-label={t("壁纸名称")}
                  onChange={setCustomName}
                />
                <Space spacing={8}>
                  <Button
                    theme="solid"
                    type="primary"
                    icon={<IconPlus />}
                    disabled={!customUrl.trim()}
                    onClick={() => addCustomWallpaper(customUrl, customName)}
                  >
                    {t("添加")}
                  </Button>
                  <Button onClick={() => fileInputRef.current?.click()}>
                    {t("上传图片")}
                  </Button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="st-wallpaper-file"
                    onChange={handleWallpaperFile}
                  />
                </Space>
              </div>

              {wallpaperError ? (
                <Typography.Text type="danger" size="small">
                  {wallpaperError}
                </Typography.Text>
              ) : null}

              {customWallpapers.length === 0 ? (
                <div className="st-wallpaper-empty">
                  <Typography.Text type="tertiary" size="small">
                    {t(
                      "还没有自定义壁纸。粘贴在线图片地址，或上传不超过 1.5 MB 的图片。"
                    )}
                  </Typography.Text>
                </div>
              ) : (
                <div
                  className="st-wallpaper-group"
                  role="radiogroup"
                  aria-label={t("自定义壁纸")}
                >
                  {customWallpapers.map((item) => {
                    const value = `${CUSTOM_WALLPAPER_PREFIX}${item.id}`;
                    const selected = dockPrefs.wallpaper === value;
                    return (
                      <div
                        key={item.id}
                        className={`st-wallpaper-option st-wallpaper-custom${
                          selected ? " is-selected" : ""
                        }`}
                      >
                        <button
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          className="st-wallpaper-select"
                          onClick={() => update({ wallpaper: value })}
                        >
                          <span className="st-wallpaper-preview">
                            <img src={item.url} alt="" loading="lazy" />
                          </span>
                          <span className="st-wallpaper-name">{item.name}</span>
                        </button>
                        <Button
                          size="small"
                          theme="borderless"
                          type="danger"
                          icon={<IconDelete />}
                          aria-label={t("删除壁纸 {name}", {
                            name: item.name,
                          })}
                          onClick={() => removeCustomWallpaper(item.id)}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </TabPane>
        </Tabs>
      </Section>

      <Section
        title={t("程序坞外观与效果")}
        hint={t("左侧搜索、中间固定应用、右侧最近应用，修改立即生效。")}
      >
        <List className="st-setting-list" split={false}>
          <SettingRow
            title={t("显示搜索入口（⌘K）")}
            hint={t(
              "在程序坞最左侧显示搜索按钮，打开聚焦搜索查找应用、设置与桌面操作。"
            )}
            control={
              <Switch
                checked={Boolean(dockPrefs.showSearch)}
                label={t("显示搜索入口")}
                onChange={(next) => update({ showSearch: next })}
              />
            }
          />
          <SettingRow
            title={t("悬停波浪放大")}
            hint={t("鼠标划过底部图标时呈现平滑的波浪放大与间距推开效果。")}
            control={
              <Switch
                checked={Boolean(dockPrefs.magnification)}
                label={t("悬停波浪放大")}
                onChange={(next) => update({ magnification: next })}
              />
            }
          />
          <SettingRow
            title={t("显示右侧“最近应用”")}
            hint={t(
              "未固定的应用打开后显示在右侧分割线区域，刷新后仍会保留记录。"
            )}
            control={
              <Switch
                checked={Boolean(dockPrefs.showRecent)}
                label={t("显示右侧最近应用")}
                onChange={(next) => update({ showRecent: next })}
              />
            }
          />
          {dockPrefs.showRecent ? (
            <SettingRow
              title={t("最近应用最多显示数量")}
              hint={t(
                "正在运行的未固定应用会始终显示，其余按最近打开顺序保留。"
              )}
              control={
                <Space spacing={8} align="center">
                  <RadioGroup
                    type="button"
                    value={dockPrefs.maxRecent ?? 3}
                    onChange={(event) =>
                      update({ maxRecent: Number(event.target.value) })
                    }
                  >
                    {RECENT_LIMITS.map((count) => (
                      <Radio key={count} value={count}>
                        {count}
                      </Radio>
                    ))}
                  </RadioGroup>
                  {onClearRecent ? (
                    <Button
                      size="small"
                      disabled={recentUnpinnedCount === 0}
                      onClick={onClearRecent}
                    >
                      {t("清空记录")}
                    </Button>
                  ) : null}
                </Space>
              }
            />
          ) : null}
          <SettingRow
            title={t("显示“显示桌面”图标")}
            hint={t("在搜索按钮旁显示 Thebe 快捷按钮，点击一键收起所有窗口。")}
            control={
              <Switch
                checked={Boolean(dockPrefs.showDesktopButton)}
                label={t("显示左侧显示桌面图标")}
                onChange={(next) => update({ showDesktopButton: next })}
              />
            }
          />
          <SettingRow
            title={t("窗口最小化动画")}
            hint={t("选择窗口收起时飞向程序坞的动画效果。")}
            control={
              <RadioGroup
                type="button"
                value={dockPrefs.minimizeEffect ?? "genie"}
                onChange={(event) =>
                  update({
                    minimizeEffect: event.target
                      .value as DockPrefs["minimizeEffect"],
                  })
                }
              >
                <Radio value="genie">{t("神奇效果")}</Radio>
                <Radio value="scale">{t("缩放效果")}</Radio>
              </RadioGroup>
            }
          />
        </List>
      </Section>

      <Section
        title={t("固定应用与顺序")}
        hint={t(
          "已固定应用显示在程序坞中间区域，支持拖拽排序或使用上下按钮调整。"
        )}
        actions={
          <Button
            size="small"
            onClick={() => update({ pinned: [...DEFAULT_DOCK_PREFS.pinned] })}
          >
            {t("恢复默认")}
          </Button>
        }
      >
        <div className="st-dock-group">
          <div className="st-dock-group-head">
            <span>{t("已固定")}</span>
            <Tag color="blue" type="light" size="small">
              {pinnedList.length}
            </Tag>
          </div>
          {pinnedList.length > 0 ? (
            <List className="st-dock-list" split>
              {pinnedList.map((app, index) => (
                <DockAppRow
                  key={app.id}
                  app={app}
                  pinned
                  first={index === 0}
                  last={index === pinnedList.length - 1}
                  dragging={dragId === app.id}
                  dropTarget={dropId === app.id}
                  onTogglePin={() => togglePin(app.id)}
                  onMove={(delta) => movePinned(app.id, delta)}
                  onDragStart={() => {
                    setDragId(app.id);
                    setDropId(null);
                  }}
                  onDragOver={(event) => {
                    if (!dragId || dragId === app.id) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setDropId(app.id);
                  }}
                  onDragLeave={() => {
                    if (dropId === app.id) setDropId(null);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (dragId && dragId !== app.id) {
                      reorderPinned(dragId, app.id);
                    }
                    setDragId(null);
                    setDropId(null);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setDropId(null);
                  }}
                />
              ))}
            </List>
          ) : (
            <Typography.Text type="tertiary" size="small">
              {t("还没有固定任何应用，从下方列表添加。")}
            </Typography.Text>
          )}
        </div>

        <div className="st-dock-group">
          <div className="st-dock-group-head">
            <span>{t("未固定")}</span>
            <Tag color="grey" type="light" size="small">
              {unpinnedList.length}
            </Tag>
          </div>
          <List className="st-dock-list" split>
            {unpinnedList.map((app) => (
              <DockAppRow
                key={app.id}
                app={app}
                pinned={false}
                first
                last
                dragging={false}
                dropTarget={false}
                onTogglePin={() => togglePin(app.id)}
                onMove={() => undefined}
              />
            ))}
          </List>
        </div>
      </Section>
    </div>
  );
}

import React from "react";
import {
  Button,
  Radio,
  RadioGroup,
  Space,
  Tag,
  Typography,
} from "../semi/index.ts";
import { DEFAULT_DOCK_PREFS, type DockPrefs } from "../lib/desktop-prefs.ts";
import { useI18n } from "../i18n/index.ts";
import { Section, Switch } from "./ui.tsx";

const RECENT_LIMITS = [1, 2, 3, 4, 5];

interface AppearanceApp {
  id: string;
  name: string;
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
  if (!dockPrefs || !onChangeDockPrefs) return null;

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

  return (
    <div className="st-stack">
      <Section
        title={t("程序坞外观与效果")}
        hint={t(
          "参照 macOS 程序坞布局：左侧启动台、中间固定应用、右侧最近应用，修改立即生效。"
        )}
      >
        <div className="st-switch-row">
          <div className="st-switch-copy">
            <Typography.Text strong>
              {t("显示左侧启动台（Start Panel）")}
            </Typography.Text>
            <Typography.Text type="tertiary" size="small">
              {t(
                "在程序坞最左侧保留启动台入口，支持搜索并快速启动或固定全部应用。"
              )}
            </Typography.Text>
          </div>
          <Switch
            checked={Boolean(dockPrefs.showStartPanel)}
            label={t("显示左侧启动台")}
            onChange={(next) => update({ showStartPanel: next })}
          />
        </div>

        <div className="st-switch-row">
          <div className="st-switch-copy">
            <Typography.Text strong>{t("悬停波浪放大")}</Typography.Text>
            <Typography.Text type="tertiary" size="small">
              {t("鼠标划过底部图标时呈现平滑的波浪放大与间距推开效果。")}
            </Typography.Text>
          </div>
          <Switch
            checked={Boolean(dockPrefs.magnification)}
            label={t("悬停波浪放大")}
            onChange={(next) => update({ magnification: next })}
          />
        </div>

        <div className="st-switch-row">
          <div className="st-switch-copy">
            <Typography.Text strong>{t("显示右侧“最近应用”")}</Typography.Text>
            <Typography.Text type="tertiary" size="small">
              {t(
                "未固定的应用打开后显示在右侧分割线区域，刷新后仍会保留记录。"
              )}
            </Typography.Text>
          </div>
          <Switch
            checked={Boolean(dockPrefs.showRecent)}
            label={t("显示右侧最近应用")}
            onChange={(next) => update({ showRecent: next })}
          />
        </div>

        {dockPrefs.showRecent ? (
          <div className="st-switch-row">
            <div className="st-switch-copy">
              <Typography.Text strong>
                {t("最近应用最多显示数量")}
              </Typography.Text>
              <Typography.Text type="tertiary" size="small">
                {t("正在运行的未固定应用会始终显示，其余按最近打开顺序保留。")}
              </Typography.Text>
            </div>
            <Space>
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
          </div>
        ) : null}

        <div className="st-switch-row">
          <div className="st-switch-copy">
            <Typography.Text strong>{t("显示“显示桌面”图标")}</Typography.Text>
            <Typography.Text type="tertiary" size="small">
              {t("在启动台旁显示 Thebe 快捷按钮，点击一键收起所有窗口。")}
            </Typography.Text>
          </div>
          <Switch
            checked={Boolean(dockPrefs.showDesktopButton)}
            label={t("显示左侧显示桌面图标")}
            onChange={(next) => update({ showDesktopButton: next })}
          />
        </div>

        <div className="st-field">
          <span className="st-label">{t("窗口最小化动画")}</span>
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
        </div>
      </Section>

      <Section
        title={t("固定应用与顺序")}
        hint={t(
          "已固定应用显示在程序坞中间区域，支持直接在程序坞上拖拽排序或右键调整。"
        )}
        actions={
          <Button
            size="small"
            onClick={() => onChangeDockPrefs({ ...DEFAULT_DOCK_PREFS })}
          >
            {t("恢复默认")}
          </Button>
        }
      >
        <ul className="st-list">
          {pinnedList.map((app, index) => (
            <li key={app.id} className="st-item">
              <div className="st-item-main">
                <div className="st-item-title">
                  <strong>{t(app.name)}</strong>
                  <Tag color="blue" type="light" size="small">
                    {t("已固定")}
                  </Tag>
                </div>
              </div>
              <Space>
                <Button
                  size="small"
                  disabled={index === 0}
                  onClick={() => movePinned(app.id, -1)}
                >
                  {t("左移")}
                </Button>
                <Button
                  size="small"
                  disabled={index === pinnedList.length - 1}
                  onClick={() => movePinned(app.id, 1)}
                >
                  {t("右移")}
                </Button>
                <Button
                  size="small"
                  type="tertiary"
                  onClick={() => togglePin(app.id)}
                >
                  {t("取消固定")}
                </Button>
              </Space>
            </li>
          ))}
          {unpinnedList.map((app) => (
            <li key={app.id} className="st-item">
              <div className="st-item-main">
                <div className="st-item-title">
                  <strong>{t(app.name)}</strong>
                  <Tag color="grey" type="light" size="small">
                    {t("未固定")}
                  </Tag>
                </div>
              </div>
              <Button
                size="small"
                theme="light"
                type="primary"
                onClick={() => togglePin(app.id)}
              >
                {t("固定到程序坞")}
              </Button>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

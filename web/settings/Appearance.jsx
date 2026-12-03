import React from "react";
import {
  Button,
  Radio,
  RadioGroup,
  Space,
  Tag,
  Typography,
} from "../semi/index.js";
import { DEFAULT_DOCK_PREFS } from "../desktop-prefs.js";
import { Section, Switch } from "./ui.jsx";

export function AppearanceTab({ apps, dockPrefs, onChangeDockPrefs }) {
  if (!dockPrefs || !onChangeDockPrefs) return null;

  const pinnedSet = new Set(dockPrefs.pinned);
  const pinnedList = dockPrefs.pinned
    .map((id) => apps.find((app) => app.id === id))
    .filter(Boolean);
  const unpinnedList = apps.filter((app) => !pinnedSet.has(app.id));

  function update(patch) {
    onChangeDockPrefs({ ...dockPrefs, ...patch });
  }

  function togglePin(id) {
    const nextPinned = pinnedSet.has(id)
      ? dockPrefs.pinned.filter((item) => item !== id)
      : [...dockPrefs.pinned, id];
    update({ pinned: nextPinned });
  }

  function movePinned(id, delta) {
    const idx = dockPrefs.pinned.indexOf(id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= dockPrefs.pinned.length) return;
    const next = [...dockPrefs.pinned];
    [next[idx], next[target]] = [next[target], next[idx]];
    update({ pinned: next });
  }

  return (
    <div className="st-stack">
      <Section
        title="程序坞外观与效果"
        hint="自定义底部程序坞的行为、神奇效果与显示项，修改立即生效。"
      >
        <div className="st-switch-row">
          <div className="st-switch-copy">
            <Typography.Text strong>悬停波浪放大</Typography.Text>
            <Typography.Text type="tertiary" size="small">
              鼠标划过底部图标时呈现平滑的波浪放大效果。
            </Typography.Text>
          </div>
          <Switch
            checked={Boolean(dockPrefs.magnification)}
            label="悬停波浪放大"
            onChange={(next) => update({ magnification: next })}
          />
        </div>

        <div className="st-switch-row">
          <div className="st-switch-copy">
            <Typography.Text strong>显示右侧“最近打开”</Typography.Text>
            <Typography.Text type="tertiary" size="small">
              未固定的应用打开后显示在分割线右侧，方便随时切回。
            </Typography.Text>
          </div>
          <Switch
            checked={Boolean(dockPrefs.showRecent)}
            label="显示右侧最近打开"
            onChange={(next) => update({ showRecent: next })}
          />
        </div>

        <div className="st-switch-row">
          <div className="st-switch-copy">
            <Typography.Text strong>显示左侧“显示桌面”图标</Typography.Text>
            <Typography.Text type="tertiary" size="small">
              在程序坞最左侧添加 Thebe 快捷按钮，点击一键收起所有窗口。
            </Typography.Text>
          </div>
          <Switch
            checked={Boolean(dockPrefs.showDesktopButton)}
            label="显示左侧显示桌面图标"
            onChange={(next) => update({ showDesktopButton: next })}
          />
        </div>

        <div className="st-field">
          <span className="st-label">窗口最小化动画</span>
          <RadioGroup
            type="button"
            value={dockPrefs.minimizeEffect ?? "genie"}
            onChange={(event) => update({ minimizeEffect: event.target.value })}
          >
            <Radio value="genie">神奇效果</Radio>
            <Radio value="scale">缩放效果</Radio>
          </RadioGroup>
        </div>
      </Section>

      <Section
        title="左侧固定应用"
        hint="左侧显示固定应用，未固定的应用将在打开后出现在右侧“最近打开”区域。也可以直接在程序坞图标上右键调整。"
        actions={
          <Button
            size="small"
            onClick={() => onChangeDockPrefs({ ...DEFAULT_DOCK_PREFS })}
          >
            恢复默认
          </Button>
        }
      >
        <ul className="st-list">
          {pinnedList.map((app, index) => (
            <li key={app.id} className="st-item">
              <div className="st-item-main">
                <div className="st-item-title">
                  <strong>{app.name}</strong>
                  <Tag color="blue" type="light" size="small">
                    已固定
                  </Tag>
                </div>
              </div>
              <Space>
                <Button
                  size="small"
                  disabled={index === 0}
                  onClick={() => movePinned(app.id, -1)}
                >
                  左移
                </Button>
                <Button
                  size="small"
                  disabled={index === pinnedList.length - 1}
                  onClick={() => movePinned(app.id, 1)}
                >
                  右移
                </Button>
                <Button
                  size="small"
                  type="tertiary"
                  onClick={() => togglePin(app.id)}
                >
                  取消固定
                </Button>
              </Space>
            </li>
          ))}
          {unpinnedList.map((app) => (
            <li key={app.id} className="st-item">
              <div className="st-item-main">
                <div className="st-item-title">
                  <strong>{app.name}</strong>
                  <Tag color="grey" type="light" size="small">
                    最近打开
                  </Tag>
                </div>
              </div>
              <Button
                size="small"
                theme="light"
                type="primary"
                onClick={() => togglePin(app.id)}
              >
                固定到左侧
              </Button>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

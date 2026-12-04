import React, { useEffect, useState } from "react";
import { TabPane, Tabs } from "../semi/index.js";
import { useI18n } from "../i18n/index.js";
import { SemiSurface } from "../semi/SemiSurface.jsx";
import { AppearanceTab } from "../settings/Appearance.jsx";
import { GeneralTab } from "../settings/General.jsx";
import { PushTab } from "../settings/Push.jsx";
import { ImTab } from "../settings/Im.jsx";
import { UsageTab } from "../settings/Usage.jsx";
import { OAuthTab } from "../settings/OAuth.jsx";
import { ProvidersTab } from "../settings/Providers.jsx";

const tabs = [
  { id: "general", label: "通用", Panel: GeneralTab },
  { id: "appearance", label: "桌面与程序坞", Panel: AppearanceTab },
  { id: "push", label: "推送通知", Panel: PushTab },
  { id: "oauth", label: "配对与连接", Panel: OAuthTab },
  { id: "providers", label: "模型提供商", Panel: ProvidersTab },
  { id: "im", label: "即时通讯", Panel: ImTab },
  { id: "usage", label: "用量", Panel: UsageTab },
];

export function Settings({
  client,
  bodyProps,
  apps,
  dockPrefs,
  recentApps,
  onChangeDockPrefs,
  onClearRecent,
  requestedTab,
}) {
  const { t } = useI18n();
  const [active, setActive] = useState("general");
  const [visited, setVisited] = useState(["general"]);

  useEffect(() => {
    if (!requestedTab?.tab) return;
    setActive(requestedTab.tab);
    setVisited((items) =>
      items.includes(requestedTab.tab) ? items : [...items, requestedTab.tab]
    );
  }, [requestedTab]);

  function select(id) {
    setActive(id);
    setVisited((items) => (items.includes(id) ? items : [...items, id]));
  }

  return (
    <SemiSurface bodyProps={bodyProps} className="settings-root">
      <Tabs
        type="line"
        activeKey={active}
        onChange={select}
        keepDOM
        tabPaneMotion={false}
        className="st-tabs-root"
      >
        {tabs.map(({ id, label, Panel }) => (
          <TabPane key={id} itemKey={id} tab={t(label)}>
            {visited.includes(id) ? (
              <Panel
                client={client}
                apps={apps}
                dockPrefs={dockPrefs}
                recentApps={recentApps}
                onChangeDockPrefs={onChangeDockPrefs}
                onClearRecent={onClearRecent}
              />
            ) : null}
          </TabPane>
        ))}
      </Tabs>
    </SemiSurface>
  );
}

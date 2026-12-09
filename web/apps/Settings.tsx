import React, { useEffect, useState } from "react";
import { TabPane, Tabs } from "../semi/index.ts";
import { useI18n } from "../i18n/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import type { AgentClient } from "../lib/agent-client.ts";
import type { DockPrefs } from "../lib/desktop-prefs.ts";
import { AppearanceTab } from "../settings/Appearance.tsx";
import { GeneralTab } from "../settings/General.tsx";
import { PushTab } from "../settings/Push.tsx";
import { ImTab } from "../settings/Im.tsx";
import { UsageTab } from "../settings/Usage.tsx";
import { OAuthTab } from "../settings/OAuth.tsx";
import { ProvidersTab } from "../settings/Providers.tsx";
import { PolicyTab } from "../settings/Policy.tsx";
import { IntegrationsTab } from "../settings/Integrations.tsx";
import { SecurityTab } from "../settings/Security.tsx";

interface AppDescriptor {
  id: string;
  name: string;
}

interface SettingsPanelProps {
  client: AgentClient;
  apps: AppDescriptor[];
  dockPrefs: DockPrefs;
  recentApps: string[];
  onChangeDockPrefs: (prefs: DockPrefs) => void;
  onClearRecent: () => void;
}

const tabs: Array<{
  id: string;
  label: string;
  Panel: React.ComponentType<SettingsPanelProps>;
}> = [
  { id: "general", label: "通用", Panel: GeneralTab },
  { id: "appearance", label: "桌面与程序坞", Panel: AppearanceTab },
  { id: "push", label: "推送通知", Panel: PushTab },
  { id: "oauth", label: "配对与连接", Panel: OAuthTab },
  { id: "providers", label: "模型提供商", Panel: ProvidersTab },
  { id: "policy", label: "自主策略", Panel: PolicyTab },
  { id: "integrations", label: "服务集成", Panel: IntegrationsTab },
  { id: "im", label: "即时通讯", Panel: ImTab },
  { id: "usage", label: "用量", Panel: UsageTab },
  { id: "security", label: "安全与系统", Panel: SecurityTab },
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
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
  apps: AppDescriptor[];
  dockPrefs: DockPrefs;
  recentApps: string[];
  onChangeDockPrefs: (prefs: DockPrefs) => void;
  onClearRecent: () => void;
  requestedTab?: { tab?: string; seq?: number } | null;
}): React.JSX.Element {
  const { t } = useI18n();
  const [active, setActive] = useState("general");
  const [visited, setVisited] = useState<string[]>(["general"]);

  useEffect(() => {
    const tab = requestedTab?.tab;
    if (!tab) return;
    setActive(tab);
    setVisited((items) => (items.includes(tab) ? items : [...items, tab]));
  }, [requestedTab]);

  function select(id: string) {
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

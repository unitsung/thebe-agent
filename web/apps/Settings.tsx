import React, { Suspense, lazy, useEffect, useState } from "react";
import {
  IconActivity,
  IconBell,
  IconComment,
  IconDesktop,
  IconKey,
  IconLink,
  IconSafe,
  IconServer,
  IconSetting,
  IconShield,
  Spin,
  TabPane,
  Tabs,
} from "../semi/index.ts";
import { useI18n } from "../i18n/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import type { AgentClient } from "../lib/agent-client.ts";
import type { DockPrefs } from "../lib/desktop-prefs.ts";

const AppearanceTab = lazy(() =>
  import("../settings/Appearance.tsx").then((m) => ({
    default: m.AppearanceTab,
  }))
);
const GeneralTab = lazy(() =>
  import("../settings/General.tsx").then((m) => ({ default: m.GeneralTab }))
);
const PushTab = lazy(() =>
  import("../settings/Push.tsx").then((m) => ({ default: m.PushTab }))
);
const ImTab = lazy(() =>
  import("../settings/Im.tsx").then((m) => ({ default: m.ImTab }))
);
const UsageTab = lazy(() =>
  import("../settings/Usage.tsx").then((m) => ({ default: m.UsageTab }))
);
const OAuthTab = lazy(() =>
  import("../settings/OAuth.tsx").then((m) => ({ default: m.OAuthTab }))
);
const ProvidersTab = lazy(() =>
  import("../settings/Providers.tsx").then((m) => ({ default: m.ProvidersTab }))
);
const PolicyTab = lazy(() =>
  import("../settings/Policy.tsx").then((m) => ({ default: m.PolicyTab }))
);
const IntegrationsTab = lazy(() =>
  import("../settings/Integrations.tsx").then((m) => ({
    default: m.IntegrationsTab,
  }))
);
const SecurityTab = lazy(() =>
  import("../settings/Security.tsx").then((m) => ({ default: m.SecurityTab }))
);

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
  icon: React.ReactNode;
  Panel: React.ComponentType<SettingsPanelProps>;
}> = [
  { id: "general", label: "通用", icon: <IconSetting />, Panel: GeneralTab },
  {
    id: "appearance",
    label: "桌面与程序坞",
    icon: <IconDesktop />,
    Panel: AppearanceTab,
  },
  { id: "push", label: "推送通知", icon: <IconBell />, Panel: PushTab },
  { id: "oauth", label: "配对与连接", icon: <IconKey />, Panel: OAuthTab },
  {
    id: "providers",
    label: "模型提供商",
    icon: <IconServer />,
    Panel: ProvidersTab,
  },
  { id: "policy", label: "自主策略", icon: <IconSafe />, Panel: PolicyTab },
  {
    id: "integrations",
    label: "服务集成",
    icon: <IconLink />,
    Panel: IntegrationsTab,
  },
  { id: "im", label: "即时通讯", icon: <IconComment />, Panel: ImTab },
  { id: "usage", label: "用量", icon: <IconActivity />, Panel: UsageTab },
  {
    id: "security",
    label: "安全与系统",
    icon: <IconShield />,
    Panel: SecurityTab,
  },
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
        tabPosition="left"
        activeKey={active}
        onChange={select}
        keepDOM
        tabPaneMotion={false}
        className="st-tabs-root"
      >
        {tabs.map(({ id, label, icon, Panel }) => (
          <TabPane
            key={id}
            itemKey={id}
            tab={
              <span className="st-nav-item">
                <span className="st-nav-icon" aria-hidden="true">
                  {icon}
                </span>
                <span className="st-nav-label">{t(label)}</span>
              </span>
            }
          >
            {visited.includes(id) ? (
              <Suspense
                fallback={
                  <div className="window-loading-fallback">
                    <Spin />
                  </div>
                }
              >
                <Panel
                  client={client}
                  apps={apps}
                  dockPrefs={dockPrefs}
                  recentApps={recentApps}
                  onChangeDockPrefs={onChangeDockPrefs}
                  onClearRecent={onClearRecent}
                />
              </Suspense>
            ) : null}
          </TabPane>
        ))}
      </Tabs>
    </SemiSurface>
  );
}

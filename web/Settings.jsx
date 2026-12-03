import React, { useState } from "react";
import { TabPane, Tabs } from "./semi/index.js";
import { SemiSurface } from "./semi/SemiSurface.jsx";
import { GeneralTab } from "./settings/General.jsx";
import { PushTab } from "./settings/Push.jsx";
import { ImTab } from "./settings/Im.jsx";
import { UsageTab } from "./settings/Usage.jsx";

const tabs = [
  { id: "general", label: "通用", Panel: GeneralTab },
  { id: "push", label: "推送通知", Panel: PushTab },
  { id: "im", label: "即时通讯", Panel: ImTab },
  { id: "usage", label: "用量", Panel: UsageTab },
];

export function Settings({ client, bodyProps }) {
  const [active, setActive] = useState("general");
  const [visited, setVisited] = useState(["general"]);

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
          <TabPane key={id} itemKey={id} tab={label}>
            {visited.includes(id) ? <Panel client={client} /> : null}
          </TabPane>
        ))}
      </Tabs>
    </SemiSurface>
  );
}

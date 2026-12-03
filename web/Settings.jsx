import React, { useRef, useState } from "react";
import { PushTab } from "./settings/Push.jsx";
import { ImTab } from "./settings/Im.jsx";
import { UsageTab } from "./settings/Usage.jsx";
import "./settings/settings.css";

const tabs = [
  { id: "push", label: "推送通知", Panel: PushTab },
  { id: "im", label: "即时通讯", Panel: ImTab },
  { id: "usage", label: "用量", Panel: UsageTab },
];

export function Settings({ client, bodyProps }) {
  const [active, setActive] = useState("push");
  // Panels mount on first visit and stay mounted, so tab state survives switching.
  const [visited, setVisited] = useState(["push"]);
  const refs = useRef({});

  function select(id) {
    setActive(id);
    setVisited((items) => (items.includes(id) ? items : [...items, id]));
  }

  function onKeyDown(event) {
    const index = tabs.findIndex((tab) => tab.id === active);
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft")
      next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    else return;
    event.preventDefault();
    select(tabs[next].id);
    refs.current[tabs[next].id]?.focus();
  }

  return (
    <div {...bodyProps} className="window-body settings-root">
      <div
        role="tablist"
        aria-label="设置"
        className="st-tabs"
        onKeyDown={onKeyDown}
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            ref={(node) => {
              refs.current[tab.id] = node;
            }}
            id={`settings-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={active === tab.id}
            aria-controls={`settings-panel-${tab.id}`}
            tabIndex={active === tab.id ? 0 : -1}
            onClick={() => select(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {tabs.map(({ id, Panel }) => (
        <div
          key={id}
          id={`settings-panel-${id}`}
          role="tabpanel"
          aria-labelledby={`settings-tab-${id}`}
          className="st-panel"
          hidden={active !== id}
        >
          {visited.includes(id) ? <Panel client={client} /> : null}
        </div>
      ))}
    </div>
  );
}

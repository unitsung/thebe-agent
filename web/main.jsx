import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createRoot } from "react-dom/client";
import * as floatingPanel from "@zag-js/floating-panel";
import { normalizeProps, useMachine } from "@zag-js/react";
import { createAgentClient, connectionError } from "./agent-client.js";
import { Chat } from "./Chat.jsx";
import { Doctor } from "./Doctor.jsx";
import { Settings } from "./Settings.jsx";
import { Skills } from "./Skills.jsx";
import { StatusBar } from "./StatusBar.jsx";
import { SystemWidget } from "./SystemWidget.jsx";
import { Tickets } from "./Tickets.jsx";
import { useHostTelemetry } from "./telemetry-hook.js";
import thebeIconUrl from "./thebe-icon.svg";
import {
  Banner,
  Button,
  Card,
  ConfigProvider,
  IconActivity,
  IconApps,
  IconCheckList,
  IconClose,
  IconComment,
  IconMaximize,
  IconMinimize,
  IconMinus,
  IconSetting,
  Input,
  Tooltip,
  Typography,
  zh_CN,
} from "./semi/index.js";

const apps = [
  { id: "chat", name: "聊天", width: 960, height: 660, left: 0.1, top: 0.05 },
  {
    id: "tickets",
    name: "工单",
    width: 820,
    height: 600,
    left: 0.14,
    top: 0.07,
  },
  {
    id: "skills",
    name: "技能与工具",
    width: 840,
    height: 600,
    left: 0.16,
    top: 0.08,
  },
  {
    id: "doctor",
    name: "健康检查",
    width: 560,
    height: 460,
    left: 0.34,
    top: 0.12,
  },
  {
    id: "settings",
    name: "设置",
    width: 840,
    height: 620,
    left: 0.15,
    top: 0.06,
  },
];

const RESIZE_AXES = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

const APP_ICONS = {
  chat: IconComment,
  tickets: IconCheckList,
  skills: IconApps,
  doctor: IconActivity,
  settings: IconSetting,
};

const smallScreen = matchMedia("(max-width: 700px)");

function subscribeScreenSize(listener) {
  smallScreen.addEventListener("change", listener);
  return () => smallScreen.removeEventListener("change", listener);
}

function Wallpaper() {
  return (
    <div className="wallpaper" aria-hidden="true">
      <div className="planet-scene">
        <span className="star star-largest">✦</span>
        <span className="star star-second">✦</span>
        <span className="star star-third">✧</span>
        <span className="moon">
          <i />
          <i />
          <i />
        </span>
        <span className="orbit" />
      </div>
    </div>
  );
}

function AppIcon({ id }) {
  const Icon = APP_ICONS[id] ?? IconActivity;
  return (
    <span className="app-icon" data-app={id} aria-hidden="true">
      <Icon size="inherit" />
    </span>
  );
}

function TopBar() {
  return (
    <header className="bar">
      <div className="brand">
        <img
          className="brand-icon"
          src={thebeIconUrl}
          alt=""
          aria-hidden="true"
        />
        Thebe Agent
      </div>
    </header>
  );
}

function Connect({ onConnect }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(null);

  useEffect(() => () => pending.current?.close(), []);

  async function connect(event) {
    event.preventDefault();
    if (!token.trim() || pending.current) return;
    const client = createAgentClient(token.trim());
    pending.current = client;
    setBusy(true);
    setError("");
    try {
      const health = await client.health();
      pending.current = null;
      setToken("");
      onConnect({ client, health });
    } catch (failure) {
      client.close();
      pending.current = null;
      setError(connectionError(failure));
      setBusy(false);
    }
  }

  return (
    <main className="connect-area">
      <Card className="connect semi-always-light" bodyStyle={{ padding: 0 }}>
        <form className="connect-form" onSubmit={connect}>
          <Typography.Title
            heading={2}
            component="h1"
            className="connect-title"
          >
            连接你的 Thebe
          </Typography.Title>
          <Typography.Text type="secondary" className="connect-desc">
            输入访问令牌，进入桌面工作区。
          </Typography.Text>
          <label className="connect-label" htmlFor="core-token">
            访问令牌
          </label>
          <Input
            id="core-token"
            mode="password"
            size="large"
            autoComplete="off"
            spellCheck={false}
            value={token}
            onChange={(next) => setToken(next)}
          />
          {error ? (
            <Banner
              fullMode={false}
              bordered
              closeIcon={null}
              type="danger"
              description={error}
            />
          ) : null}
          <Button
            htmlType="submit"
            theme="solid"
            type="primary"
            size="large"
            block
            loading={busy}
            disabled={busy || !token.trim()}
          >
            {busy ? "正在连接…" : "连接"}
          </Button>
        </form>
      </Card>
    </main>
  );
}

function Window({
  app,
  open,
  active,
  stackOrder,
  mobile,
  focusRequest,
  getBoundaryEl,
  activate,
  hide,
  close,
  children,
}) {
  const content = useRef(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const [maximized, setMaximized] = useState(false);
  const topInset = 40;
  const bottomInset = 82;
  const availableHeight = Math.max(240, innerHeight - topInset - bottomInset);
  const service = useMachine(floatingPanel.machine, {
    id: app.id,
    open,
    onOpenChange: ({ open: next }) => {
      if (!next) close();
    },
    onStageChange: ({ stage }) => setMaximized(stage === "maximized"),
    defaultSize: {
      width: Math.min(app.width, Math.max(320, innerWidth - 24)),
      height: Math.min(app.height, availableHeight),
    },
    defaultPosition: {
      x: Math.max(
        12,
        Math.min(
          innerWidth * app.left,
          Math.max(12, innerWidth - app.width - 16)
        )
      ),
      y: Math.max(
        topInset,
        Math.min(
          topInset + availableHeight * app.top,
          Math.max(topInset, innerHeight - bottomInset - app.height)
        )
      ),
    },
    minSize: { width: 320, height: 240 },
    allowOverflow: false,
    getBoundaryEl,
    draggable: !mobile,
    resizable: !mobile,
    persistRect: true,
    closeOnEscape: true,
    initialFocusEl: () => false,
  });
  const api = floatingPanel.connect(service, normalizeProps);
  const positionerProps = api.getPositionerProps();
  const { type: _stageType, ...stageTriggerProps } = api.getStageTriggerProps({
    stage: maximized ? "default" : "maximized",
  });
  const { type: _closeType, ...closeTriggerProps } = api.getCloseTriggerProps();

  useEffect(() => {
    if (focusRequest?.id !== app.id) return;
    const frame = requestAnimationFrame(() => {
      if (activeRef.current && content.current && !content.current.hidden)
        content.current.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [app.id, focusRequest]);

  return (
    <div
      {...positionerProps}
      className="window-frame"
      style={{
        ...positionerProps.style,
        "--window-z": stackOrder >= 0 ? stackOrder + 1 : 0,
      }}
    >
      <section
        {...api.getContentProps()}
        ref={content}
        className="window"
        data-front={active}
        data-maximized={maximized || undefined}
        onPointerDownCapture={activate}
      >
        <div {...api.getDragTriggerProps()}>
          <header {...api.getHeaderProps()} className="window-title">
            <div className="window-name">
              <AppIcon id={app.id} />
              <strong {...api.getTitleProps()}>{app.name}</strong>
            </div>
            <div {...api.getControlProps()} className="window-controls">
              <Button
                htmlType="button"
                theme="borderless"
                type="tertiary"
                size="small"
                className="window-ctrl"
                icon={<IconMinus />}
                aria-label={`最小化${app.name}`}
                onClick={hide}
              />
              <Button
                {...stageTriggerProps}
                htmlType="button"
                theme="borderless"
                type="tertiary"
                size="small"
                className="window-ctrl size-control"
                icon={maximized ? <IconMinimize /> : <IconMaximize />}
                aria-label={`${maximized ? "还原" : "最大化"}${app.name}`}
              />
              <Button
                {...closeTriggerProps}
                htmlType="button"
                theme="borderless"
                type="tertiary"
                size="small"
                className="window-ctrl window-ctrl-close"
                icon={<IconClose />}
                aria-label={`关闭${app.name}`}
              />
            </div>
          </header>
        </div>
        {children(api.getBodyProps())}
        {RESIZE_AXES.map((axis) => (
          <div
            key={axis}
            {...api.getResizeTriggerProps({ axis })}
            className={`resize resize-${axis}`}
          />
        ))}
      </section>
    </div>
  );
}

function Desktop({ connection }) {
  const { client } = connection;
  const mobile = useSyncExternalStore(
    subscribeScreenSize,
    () => smallScreen.matches
  );
  const [opened, setOpened] = useState([]);
  const [chatVisited, setChatVisited] = useState(false);
  const [visible, setVisible] = useState([]);
  const [focusRequest, setFocusRequest] = useState(null);
  const [widgetOpen, setWidgetOpen] = useState(() => !smallScreen.matches);
  const { metrics, history } = useHostTelemetry(client);
  const stageRef = useRef(null);
  const active = visible.at(-1);
  const activeApp = apps.find((item) => item.id === active);

  function activate(id) {
    setVisible((items) =>
      items.at(-1) === id ? items : [...items.filter((item) => item !== id), id]
    );
  }

  function show(id) {
    setOpened((items) => (items.includes(id) ? items : [...items, id]));
    if (id === "chat") setChatVisited(true);
    activate(id);
    setFocusRequest({ id });
  }

  function hide(id, close) {
    setVisible((items) => items.filter((item) => item !== id));
    if (close) setOpened((items) => items.filter((item) => item !== id));
    requestAnimationFrame(() => document.getElementById(`dock-${id}`)?.focus());
  }

  function renderAppBody(appId, bodyProps) {
    if (appId === "chat") {
      return chatVisited ? (
        <Chat client={client} bodyProps={bodyProps} />
      ) : null;
    }
    if (!opened.includes(appId)) return null;
    if (appId === "tickets") {
      return <Tickets client={client} bodyProps={bodyProps} />;
    }
    if (appId === "skills") {
      return <Skills client={client} bodyProps={bodyProps} />;
    }
    if (appId === "settings") {
      return <Settings client={client} bodyProps={bodyProps} />;
    }
    return <Doctor client={client} bodyProps={bodyProps} />;
  }

  return (
    <div className="desktop-shell">
      <StatusBar
        activeTitle={activeApp?.name ?? "桌面"}
        metrics={metrics}
        widgetOpen={widgetOpen}
        onToggleWidget={() => setWidgetOpen((prev) => !prev)}
      />
      <main className="desktop-stage">
        <div className="desktop-icons" role="region" aria-label="桌面图标">
          {apps.map((app) => (
            <button
              key={app.id}
              type="button"
              className="desktop-icon"
              onClick={() => show(app.id)}
            >
              <AppIcon id={app.id} />
              <span className="desktop-icon-label">{app.name}</span>
            </button>
          ))}
        </div>
        <SystemWidget
          metrics={metrics}
          history={history}
          expanded={widgetOpen}
          onToggle={() => setWidgetOpen((prev) => !prev)}
        />
        <div ref={stageRef} className="window-boundary" aria-hidden="true" />
        {apps.map((app) => (
          <Window
            key={app.id}
            app={app}
            open={mobile ? active === app.id : visible.includes(app.id)}
            active={active === app.id}
            stackOrder={visible.indexOf(app.id)}
            mobile={mobile}
            focusRequest={focusRequest}
            getBoundaryEl={() => stageRef.current}
            activate={() => activate(app.id)}
            hide={() => hide(app.id, false)}
            close={() => hide(app.id, true)}
          >
            {(bodyProps) => renderAppBody(app.id, bodyProps)}
          </Window>
        ))}
      </main>
      <footer className="dock-wrap">
        <nav className="dock" aria-label="应用切换">
          <Tooltip content="显示桌面">
            <button
              type="button"
              className="dock-item dock-desktop"
              aria-label="桌面"
              aria-current={!active ? "true" : undefined}
              onClick={() => setVisible([])}
            >
              <img
                className="dock-brand-icon"
                src={thebeIconUrl}
                alt=""
                aria-hidden="true"
              />
            </button>
          </Tooltip>
          <span className="dock-divider" aria-hidden="true" />
          {apps.map((app) => (
            <Tooltip key={app.id} content={app.name}>
              <button
                id={`dock-${app.id}`}
                type="button"
                className="dock-item"
                aria-label={`切换到${app.name}`}
                aria-current={active === app.id ? "true" : undefined}
                data-open={opened.includes(app.id)}
                onClick={() => show(app.id)}
              >
                <AppIcon id={app.id} />
                <span className="dock-dot" aria-hidden="true" />
              </button>
            </Tooltip>
          ))}
        </nav>
      </footer>
    </div>
  );
}

function App() {
  const [connection, setConnection] = useState(null);

  return (
    <ConfigProvider locale={zh_CN}>
      <Wallpaper />
      {connection ? (
        <Desktop connection={connection} />
      ) : (
        <>
          <TopBar />
          <Connect onConnect={setConnection} />
        </>
      )}
    </ConfigProvider>
  );
}

createRoot(document.getElementById("root")).render(<App />);

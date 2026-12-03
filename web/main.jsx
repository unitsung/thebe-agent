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
import thebeIconUrl from "./thebe-icon.svg";
import {
  Banner,
  Button,
  Card,
  ConfigProvider,
  IconActivity,
  IconClose,
  IconComment,
  IconMaximize,
  IconMinimize,
  IconMinus,
  IconSetting,
  Input,
  Typography,
  zh_CN,
} from "./semi/index.js";

const apps = [
  { id: "chat", name: "聊天", width: 680, height: 540, left: 0.08, top: 0.1 },
  {
    id: "doctor",
    name: "Doctor",
    width: 420,
    height: 365,
    left: 0.56,
    top: 0.16,
  },
  {
    id: "settings",
    name: "设置",
    width: 640,
    height: 520,
    left: 0.3,
    top: 0.08,
  },
];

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
  const Icon =
    id === "chat"
      ? IconComment
      : id === "settings"
        ? IconSetting
        : IconActivity;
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
            输入 Core token，打开你的聊天和连接检查。
          </Typography.Text>
          <label className="connect-label" htmlFor="core-token">
            Core token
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
  const service = useMachine(floatingPanel.machine, {
    id: app.id,
    open,
    onOpenChange: ({ open: next }) => {
      if (!next) close();
    },
    onStageChange: ({ stage }) => setMaximized(stage === "maximized"),
    defaultSize: {
      width: app.width,
      height: Math.min(app.height, Math.max(230, innerHeight - 96)),
    },
    defaultPosition: {
      x: Math.min(
        innerWidth * app.left,
        Math.max(12, innerWidth - app.width - 16)
      ),
      y: Math.max(
        12,
        Math.min(innerHeight * app.top, innerHeight - app.height - 74)
      ),
    },
    minSize: { width: 315, height: 230 },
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
        <div
          {...api.getResizeTriggerProps({ axis: "se" })}
          className="resize"
        />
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
  const stageRef = useRef(null);
  const active = visible.at(-1);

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

  return (
    <>
      <main className="home">
        <h1>你的 Thebe</h1>
        <p>接着聊天，或看看 Agent 运行得怎么样。</p>
        <div className="launcher">
          {apps.map((app) => (
            <Button
              key={app.id}
              htmlType="button"
              theme="borderless"
              className="launcher-btn"
              onClick={() => show(app.id)}
            >
              <span className="launcher-btn-inner">
                <AppIcon id={app.id} />
                <span>{app.name}</span>
              </span>
            </Button>
          ))}
        </div>
      </main>
      <nav className="dock" aria-label="应用切换">
        <Button
          htmlType="button"
          theme="borderless"
          size="small"
          className="dock-btn"
          aria-current={!active}
          onClick={() => setVisible([])}
        >
          桌面
        </Button>
        {apps.map((app) => (
          <Button
            key={app.id}
            id={`dock-${app.id}`}
            htmlType="button"
            theme="borderless"
            size="small"
            className="dock-btn"
            aria-label={`切换到${app.name}`}
            aria-current={active === app.id}
            data-open={opened.includes(app.id)}
            onClick={() => show(app.id)}
          >
            {app.name}
          </Button>
        ))}
      </nav>
      <div
        ref={stageRef}
        aria-hidden="true"
        style={{
          position: "fixed",
          inset: "10px 10px 73px",
          pointerEvents: "none",
        }}
      />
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
          {(bodyProps) =>
            app.id === "chat" ? (
              chatVisited ? (
                <Chat client={client} bodyProps={bodyProps} />
              ) : null
            ) : opened.includes(app.id) ? (
              app.id === "settings" ? (
                <Settings client={client} bodyProps={bodyProps} />
              ) : (
                <Doctor client={client} bodyProps={bodyProps} />
              )
            ) : null
          }
        </Window>
      ))}
    </>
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

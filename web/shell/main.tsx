import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createRoot } from "react-dom/client";
import * as floatingPanel from "@zag-js/floating-panel";
import { normalizeProps, useMachine } from "@zag-js/react";
import {
  createAgentClient,
  connectionError,
  type AgentClient,
} from "../lib/agent-client.ts";
import { Audit } from "../apps/Audit.tsx";
import { Chat } from "../apps/Chat.tsx";
import { Dock } from "./Dock.tsx";
import { Doctor } from "../apps/Doctor.tsx";
import { Downloads } from "../apps/Downloads.tsx";
import { MediaHub } from "../apps/MediaHub.tsx";
import { Plugins } from "../apps/Plugins.tsx";
import { Files } from "../apps/Files.tsx";
import { Terminal } from "../apps/Terminal.tsx";
import { Memory } from "../apps/Memory.tsx";
import { Schedules } from "../apps/Schedules.tsx";
import { Settings } from "../apps/Settings.tsx";
import { Skills } from "../apps/Skills.tsx";
import { StartPanel } from "./StartPanel.tsx";
import { StatusBar } from "./StatusBar.tsx";
import { Tickets } from "../apps/Tickets.tsx";
import { Machines } from "../apps/Machines.tsx";
import { Subagents } from "../apps/Subagents.tsx";
import { Superagent } from "../apps/Superagent.tsx";
import { Inbox } from "../apps/Inbox.tsx";
import { NotificationManagement } from "../apps/NotificationManagement.tsx";
import {
  clearSavedToken,
  loadDockPrefs,
  loadRecentApps,
  loadSavedToken,
  saveDockPrefs,
  saveRecentApps,
  saveToken,
  type DockPrefs,
} from "../lib/desktop-prefs.ts";
import { useHostTelemetry } from "../lib/telemetry-hook.ts";
import { useI18n } from "../i18n/index.ts";
import thebeIconUrl from "../thebe-icon.svg";
import {
  Banner,
  Button,
  Card,
  Checkbox,
  ConfigProvider,
  en_US,
  IconActivity,
  IconApps,
  IconArrowDown,
  IconBolt,
  IconBookmark,
  IconCalendar,
  IconCheckList,
  IconClose,
  IconCode,
  IconComment,
  IconMaximize,
  IconMinimize,
  IconMinus,
  IconPlay,
  IconSetting,
  IconUser,
  Input,
  Spin,
  Typography,
  zh_CN,
} from "../semi/index.ts";

interface AppDescriptor {
  id: string;
  name: string;
  width: number;
  height: number;
  offsetX?: number;
  offsetY?: number;
}

interface Connection {
  client: AgentClient;
  health: unknown;
}

const apps: AppDescriptor[] = [
  {
    id: "superagent",
    name: "超级代理",
    width: 980,
    height: 700,
    offsetX: -16,
    offsetY: -6,
  },
  {
    id: "inbox",
    name: "收件箱",
    width: 900,
    height: 680,
    offsetX: 8,
    offsetY: 4,
  },
  { id: "notifications", name: "通知中心", width: 880, height: 640 },
  {
    id: "downloads",
    name: "下载与资源",
    width: 960,
    height: 680,
    offsetX: -12,
    offsetY: 10,
  },
  {
    id: "mediahub",
    name: "媒体与自用服务",
    width: 980,
    height: 680,
    offsetX: 18,
    offsetY: 14,
  },
  { id: "machines", name: "机器与服务", width: 900, height: 640 },
  { id: "plugins", name: "插件中心", width: 920, height: 660 },
  { id: "files", name: "文件与产物", width: 940, height: 660 },
  { id: "terminal", name: "受控终端", width: 900, height: 620 },
  { id: "subagents", name: "子代理", width: 880, height: 640 },
  {
    id: "chat",
    name: "聊天",
    width: 1040,
    height: 700,
    offsetX: -24,
    offsetY: -10,
  },
  {
    id: "tickets",
    name: "工单",
    width: 880,
    height: 640,
    offsetX: 16,
    offsetY: 8,
  },
  {
    id: "skills",
    name: "技能与工具",
    width: 900,
    height: 640,
    offsetX: 32,
    offsetY: 16,
  },
  {
    id: "schedules",
    name: "定时任务",
    width: 880,
    height: 640,
    offsetX: 24,
    offsetY: 12,
  },
  {
    id: "memory",
    name: "记忆",
    width: 780,
    height: 600,
    offsetX: 40,
    offsetY: 18,
  },
  {
    id: "doctor",
    name: "健康检查",
    width: 600,
    height: 480,
    offsetX: 48,
    offsetY: 22,
  },
  {
    id: "audit",
    name: "审计日志",
    width: 900,
    height: 640,
    offsetX: 12,
    offsetY: 20,
  },
  {
    id: "settings",
    name: "设置",
    width: 900,
    height: 640,
    offsetX: 0,
    offsetY: 0,
  },
];

const APP_IDS = apps.map((item) => item.id);
const RESIZE_AXES = ["n", "s", "e", "w", "ne", "nw", "se", "sw"] as const;

const APP_ICONS: Record<string, typeof IconActivity> = {
  superagent: IconBolt,
  inbox: IconCheckList,
  notifications: IconActivity,
  downloads: IconArrowDown,
  mediahub: IconPlay,
  machines: IconApps,
  plugins: IconApps,
  files: IconBookmark,
  terminal: IconCode,
  subagents: IconUser,
  chat: IconComment,
  tickets: IconCheckList,
  skills: IconApps,
  schedules: IconCalendar,
  memory: IconUser,
  doctor: IconActivity,
  audit: IconBookmark,
  settings: IconSetting,
};

const smallScreen = matchMedia("(max-width: 700px)");

function subscribeScreenSize(listener: () => void): () => void {
  smallScreen.addEventListener("change", listener);
  return () => smallScreen.removeEventListener("change", listener);
}

function computeInitialRect(app: AppDescriptor): {
  size: { width: number; height: number };
  position: { x: number; y: number };
} {
  const topSafe = 38;
  const bottomSafe = 90;
  const sideSafe = 16;
  const maxW = Math.max(320, innerWidth - sideSafe * 2);
  const maxH = Math.max(260, innerHeight - topSafe - bottomSafe);
  const width = Math.min(app.width, maxW);
  const height = Math.min(app.height, maxH);
  const centeredX = (innerWidth - width) / 2 + (app.offsetX ?? 0);
  const centeredY = topSafe + (maxH - height) * 0.35 + (app.offsetY ?? 0);
  return {
    size: { width: Math.round(width), height: Math.round(height) },
    position: {
      x: Math.round(
        Math.max(sideSafe, Math.min(centeredX, innerWidth - width - sideSafe))
      ),
      y: Math.round(
        Math.max(
          topSafe,
          Math.min(centeredY, innerHeight - bottomSafe - height)
        )
      ),
    },
  };
}

function clampWindowPosition(
  pos: { x: number; y: number },
  size: { width: number; height: number }
): { x: number; y: number } {
  const minVisibleX = Math.min(160, size.width);
  const minX = -(size.width - minVisibleX);
  const maxX = Math.max(12, innerWidth - minVisibleX);
  const minY = 34;
  const maxY = Math.max(minY, innerHeight - 122);
  return {
    x: Math.round(Math.max(minX, Math.min(pos.x, maxX))),
    y: Math.round(Math.max(minY, Math.min(pos.y, maxY))),
  };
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

function AppIcon({ id }: { id: string }): React.JSX.Element {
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

function Connect({
  onConnect,
  initialError = "",
}: {
  onConnect: (connection: Connection) => void;
  initialError?: string;
}): React.JSX.Element {
  const { t } = useI18n();
  const [token, setToken] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const pending = useRef<AgentClient | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => () => pending.current?.close(), []);
  useEffect(() => {
    inputRef.current?.focus?.();
  }, []);

  async function connect(event: React.FormEvent) {
    event.preventDefault();
    const cleaned = token.trim();
    if (!cleaned || pending.current) return;
    const client = createAgentClient(cleaned);
    pending.current = client;
    setBusy(true);
    setError("");
    try {
      const health = await client.health();
      pending.current = null;
      if (remember) saveToken(cleaned);
      else clearSavedToken();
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
          <div className="connect-brand">
            <img className="connect-mark" src={thebeIconUrl} alt="" />
            <div>
              <Typography.Title
                heading={3}
                component="h1"
                className="connect-title"
              >
                {t("连接你的 Thebe")}
              </Typography.Title>
              <Typography.Text type="tertiary" size="small">
                {location.host}
              </Typography.Text>
            </div>
          </div>
          <Typography.Text type="secondary" className="connect-desc">
            {t(
              "输入 Core 的访问令牌（环境变量 THEBE_TOKEN 或数据目录中的 token 文件）进入桌面工作区。"
            )}
          </Typography.Text>
          <label className="connect-label" htmlFor="core-token">
            {t("访问令牌")}
          </label>
          <Input
            id="core-token"
            ref={inputRef}
            mode="password"
            size="large"
            autoComplete="off"
            spellCheck={false}
            value={token}
            onChange={(next) => setToken(next)}
          />
          <div className="connect-remember">
            <Checkbox
              checked={remember}
              onChange={(event) => setRemember(event.target.checked as boolean)}
            >
              {t("记住登录状态")}
            </Checkbox>
            <Typography.Text type="tertiary" size="small">
              {t("令牌只保存在此浏览器，下次打开自动连接。")}
            </Typography.Text>
          </div>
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
            {busy ? t("正在连接…") : t("连接")}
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
  minimizeEffect,
  getBoundaryEl,
  activate,
  hide,
  close,
  children,
}: {
  app: AppDescriptor;
  open: boolean;
  active: boolean;
  stackOrder: number;
  mobile: boolean;
  focusRequest: { id: string } | null;
  minimizeEffect: DockPrefs["minimizeEffect"];
  getBoundaryEl: () => HTMLElement | null;
  activate: () => void;
  hide: () => void;
  close: () => void;
  children: (
    bodyProps: React.HTMLAttributes<HTMLDivElement>
  ) => React.ReactNode;
}): React.JSX.Element {
  const { t } = useI18n();
  const content = useRef<HTMLElement | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const [maximized, setMaximized] = useState(false);
  const [minimizingStyle, setMinimizingStyle] =
    useState<React.CSSProperties | null>(null);
  const [phase, setPhase] = useState<string>(open ? "open" : "closed");
  const [staging, setStaging] = useState(false);
  const suppressExit = useRef(false);
  const stagingTimer = useRef(0);
  const initialRef = useRef<ReturnType<typeof computeInitialRect> | null>(null);
  const initialRect = initialRef.current ?? computeInitialRect(app);
  initialRef.current = initialRect;

  // macOS-like open and close motion: the window scales in on show and
  // scales out on close, while minimize keeps its own genie/scale effect.
  useLayoutEffect(() => {
    if (open) {
      suppressExit.current = false;
      setPhase("opening");
      // Keep in sync with the window-open-in animation duration.
      const timer = window.setTimeout(() => setPhase("open"), 280);
      return () => window.clearTimeout(timer);
    }
    if (suppressExit.current) {
      setPhase("closed");
      return undefined;
    }
    setPhase((current) => (current === "closed" ? "closed" : "exiting"));
    const timer = window.setTimeout(() => setPhase("closed"), 200);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => () => window.clearTimeout(stagingTimer.current), []);

  const service = useMachine(floatingPanel.machine, {
    id: app.id,
    open,
    onOpenChange: ({ open: next }) => {
      if (!next) close();
    },
    onStageChange: ({ stage }) => {
      setMaximized(stage === "maximized");
      setStaging(true);
      window.clearTimeout(stagingTimer.current);
      // Keep in sync with the staging transitions in style.css.
      stagingTimer.current = window.setTimeout(() => setStaging(false), 300);
    },
    onPositionChangeEnd: ({ position }) => {
      const size = service.context.get("size");
      const clamped = clampWindowPosition(position, size);
      if (clamped.x !== position.x || clamped.y !== position.y) {
        api.setPosition(clamped);
      }
    },
    defaultSize: initialRect.size,
    defaultPosition: initialRect.position,
    minSize: { width: 340, height: 260 },
    allowOverflow: true,
    getBoundaryEl,
    draggable: !mobile,
    resizable: !mobile,
    persistRect: true,
    closeOnEscape: true,
    initialFocusEl: () => false,
  });
  const api = floatingPanel.connect(service, normalizeProps);
  const positionerProps = api.getPositionerProps();
  const contentProps = api.getContentProps();
  const { type: _stageType, ...stageTriggerProps } = api.getStageTriggerProps({
    stage: maximized ? "default" : "maximized",
  });
  const { type: _closeType, ...closeTriggerProps } = api.getCloseTriggerProps();

  // Keep open window reachable when browser viewport shrinks.
  useEffect(() => {
    if (!open || mobile || maximized) return undefined;
    function fitViewport() {
      const curSize = service.context.get("size");
      const curPos = service.context.get("position");
      const maxW = Math.max(340, innerWidth - 32);
      const maxH = Math.max(260, innerHeight - 128);
      const nextSize = {
        width: Math.min(curSize.width, maxW),
        height: Math.min(curSize.height, maxH),
      };
      if (
        nextSize.width !== curSize.width ||
        nextSize.height !== curSize.height
      ) {
        api.setSize(nextSize);
      }
      const nextPos = clampWindowPosition(curPos, nextSize);
      if (nextPos.x !== curPos.x || nextPos.y !== curPos.y) {
        api.setPosition(nextPos);
      }
    }
    fitViewport();
    window.addEventListener("resize", fitViewport);
    return () => window.removeEventListener("resize", fitViewport);
  }, [open, mobile, maximized]);

  useEffect(() => {
    if (open) setMinimizingStyle(null);
  }, [open]);

  useEffect(() => {
    if (focusRequest?.id !== app.id) return;
    const frame = requestAnimationFrame(() => {
      if (activeRef.current && content.current && !content.current.hidden)
        content.current.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [app.id, focusRequest]);

  function handleMinimize() {
    suppressExit.current = true;
    if (mobile || !content.current) {
      hide();
      return;
    }
    const winRect = content.current.getBoundingClientRect();
    const dockEl =
      document.getElementById(`dock-${app.id}`) ??
      document.querySelector(".dock");
    const dockRect = dockEl?.getBoundingClientRect();
    const targetX = dockRect
      ? dockRect.left + dockRect.width / 2
      : innerWidth / 2;
    const targetY = dockRect ? dockRect.top + dockRect.height / 2 : innerHeight;
    const dx = targetX - (winRect.left + winRect.width / 2);
    const dy = targetY - (winRect.top + winRect.height / 2);
    const skew = Math.max(-14, Math.min(14, dx / 48));

    setMinimizingStyle(
      minimizeEffect === "scale"
        ? {
            transform: `translate(${(dx * 0.25).toFixed(1)}px, ${(dy * 0.25).toFixed(1)}px) scale(0.72)`,
            opacity: 0,
          }
        : {
            transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(0.08, 0.14) skewX(${skew.toFixed(1)}deg)`,
            opacity: 0,
          }
    );
    window.setTimeout(() => {
      setMinimizingStyle(null);
      hide();
    }, 220);
  }

  return (
    <div
      {...positionerProps}
      className={`window-frame${staging ? " is-staging" : ""}`}
      style={
        {
          ...positionerProps.style,
          "--window-z": stackOrder >= 0 ? stackOrder + 1 : 0,
        } as React.CSSProperties
      }
    >
      <section
        {...contentProps}
        ref={content}
        hidden={phase === "exiting" ? false : contentProps.hidden}
        className={`window${minimizingStyle ? " is-minimizing" : ""}${
          phase === "opening" ? " is-opening" : ""
        }${phase === "exiting" ? " is-exiting" : ""}${
          staging ? " is-staging" : ""
        }`}
        style={
          minimizingStyle
            ? { ...contentProps.style, ...minimizingStyle }
            : contentProps.style
        }
        data-front={active}
        data-maximized={maximized || undefined}
        onPointerDownCapture={activate}
      >
        <div
          {...api.getDragTriggerProps()}
          onDoubleClick={() => {
            if (mobile) return;
            if (maximized) api.restore();
            else api.maximize();
          }}
        >
          <header {...api.getHeaderProps()} className="window-title">
            <div className="window-name">
              <AppIcon id={app.id} />
              <strong {...api.getTitleProps()}>{t(app.name)}</strong>
            </div>
            <div
              {...api.getControlProps()}
              className="window-controls"
              onPointerDown={(event) => event.stopPropagation()}
            >
              <Button
                htmlType="button"
                theme="borderless"
                type="tertiary"
                size="small"
                className="window-ctrl"
                icon={<IconMinus />}
                aria-label={t("最小化{name}", { name: t(app.name) })}
                onClick={handleMinimize}
              />
              <Button
                {...stageTriggerProps}
                htmlType="button"
                theme="borderless"
                type="tertiary"
                size="small"
                className="window-ctrl size-control"
                icon={maximized ? <IconMinimize /> : <IconMaximize />}
                aria-label={
                  maximized
                    ? t("还原{name}", { name: t(app.name) })
                    : t("最大化{name}", { name: t(app.name) })
                }
              />
              <Button
                {...closeTriggerProps}
                htmlType="button"
                theme="borderless"
                type="tertiary"
                size="small"
                className="window-ctrl window-ctrl-close"
                icon={<IconClose />}
                aria-label={t("关闭{name}", { name: t(app.name) })}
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

function Desktop({
  connection,
  onDisconnect,
}: {
  connection: Connection;
  onDisconnect: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const { client } = connection;
  const mobile = useSyncExternalStore(
    subscribeScreenSize,
    () => smallScreen.matches
  );
  const [opened, setOpened] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>(() => loadRecentApps(APP_IDS));
  const [chatVisited, setChatVisited] = useState(false);
  const [visible, setVisible] = useState<string[]>([]);
  const [startPanelOpen, setStartPanelOpen] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ id: string } | null>(null);
  const [settingsTabReq, setSettingsTabReq] = useState<{
    tab: string;
    seq: number;
  } | null>(null);
  const [notificationTabReq, setNotificationTabReq] = useState<{
    tab: string;
    seq: number;
  } | null>(null);
  const [requestedSession, setRequestedSession] = useState<{
    id: string;
  } | null>(null);
  const [requestedTicket, setRequestedTicket] = useState<{
    id: string;
  } | null>(null);
  const [dockPrefs, setDockPrefs] = useState<DockPrefs>(() =>
    loadDockPrefs(APP_IDS)
  );
  const { metrics, history } = useHostTelemetry(client);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const active = visible.at(-1);
  const activeApp = apps.find((item) => item.id === active);

  function updateDockPrefs(next: DockPrefs) {
    setDockPrefs(next);
    saveDockPrefs(next);
  }

  function updateRecent(updater: string[] | ((items: string[]) => string[])) {
    setRecent((items) => {
      const next = typeof updater === "function" ? updater(items) : updater;
      saveRecentApps(next);
      return next;
    });
  }

  function togglePin(id: string) {
    const exists = dockPrefs.pinned.includes(id);
    const nextPinned = exists
      ? dockPrefs.pinned.filter((item) => item !== id)
      : [...dockPrefs.pinned, id];
    updateDockPrefs({ ...dockPrefs, pinned: nextPinned });
  }

  function movePinned(id: string, delta: number) {
    const idx = dockPrefs.pinned.indexOf(id);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= dockPrefs.pinned.length) return;
    const nextPinned = [...dockPrefs.pinned];
    [nextPinned[idx]!, nextPinned[target]!] = [
      nextPinned[target]!,
      nextPinned[idx]!,
    ];
    updateDockPrefs({ ...dockPrefs, pinned: nextPinned });
  }

  function reorderPinned(sourceId: string, targetId: string) {
    const from = dockPrefs.pinned.indexOf(sourceId);
    const to = dockPrefs.pinned.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) return;
    const nextPinned = [...dockPrefs.pinned];
    const [moved] = nextPinned.splice(from, 1);
    nextPinned.splice(to, 0, moved!);
    updateDockPrefs({ ...dockPrefs, pinned: nextPinned });
  }

  function removeRecent(id: string) {
    updateRecent((items) => items.filter((item) => item !== id));
  }

  function clearRecent() {
    updateRecent([]);
  }

  function activate(id: string) {
    setStartPanelOpen(false);
    setVisible((items) =>
      items.at(-1) === id ? items : [...items.filter((item) => item !== id), id]
    );
  }

  function show(id: string) {
    setStartPanelOpen(false);
    setOpened((items) => (items.includes(id) ? items : [...items, id]));
    updateRecent((items) =>
      [id, ...items.filter((item) => item !== id)].slice(0, 6)
    );
    if (id === "chat") setChatVisited(true);
    activate(id);
    setFocusRequest({ id });
  }

  function hide(id: string, close: boolean) {
    setVisible((items) => items.filter((item) => item !== id));
    if (close) {
      // Keep the body mounted until the close animation finishes.
      window.setTimeout(() => {
        setOpened((items) => items.filter((item) => item !== id));
      }, 200);
    }
    requestAnimationFrame(() => document.getElementById(`dock-${id}`)?.focus());
  }

  function openDockSettings() {
    setSettingsTabReq({ tab: "appearance", seq: Date.now() });
    show("settings");
  }

  function openNotificationSettings(tab?: string) {
    if (tab) setNotificationTabReq({ tab, seq: Date.now() });
    show("notifications");
  }

  function openSession(id = "thebe-main") {
    setRequestedSession({ id });
    show("chat");
  }

  function openTicket(id: string) {
    setRequestedTicket({ id });
    show("tickets");
  }

  function renderAppBody(
    appId: string,
    bodyProps: React.HTMLAttributes<HTMLDivElement>
  ): React.ReactNode {
    if (appId === "chat") {
      return chatVisited ? (
        <Chat
          client={client}
          bodyProps={bodyProps}
          requestedSession={requestedSession}
          onOpenTicket={openTicket}
          onOpenProviderSettings={() => {
            setSettingsTabReq({ tab: "providers", seq: Date.now() });
            show("settings");
          }}
        />
      ) : null;
    }
    if (!opened.includes(appId)) return null;
    if (appId === "superagent") {
      return (
        <Superagent
          client={client}
          bodyProps={bodyProps}
          onOpenTicket={openTicket}
          onOpenSession={openSession}
          onOpenApp={show}
        />
      );
    }
    if (appId === "inbox") {
      return (
        <Inbox
          client={client}
          bodyProps={bodyProps}
          onOpenTicket={openTicket}
        />
      );
    }
    if (appId === "notifications") {
      return (
        <NotificationManagement
          client={client}
          bodyProps={bodyProps}
          visible={active === appId}
          requestedTab={notificationTabReq}
          openTicket={openTicket}
          openSession={openSession}
        />
      );
    }
    if (appId === "downloads") {
      return (
        <Downloads
          client={client}
          bodyProps={bodyProps}
          onOpenIntegrations={() => {
            setSettingsTabReq({ tab: "integrations", seq: Date.now() });
            show("settings");
          }}
          onOpenMediaHub={() => show("mediahub")}
        />
      );
    }
    if (appId === "mediahub") {
      return (
        <MediaHub
          client={client}
          bodyProps={bodyProps}
          onOpenIntegrations={() => {
            setSettingsTabReq({ tab: "integrations", seq: Date.now() });
            show("settings");
          }}
        />
      );
    }
    if (appId === "machines")
      return (
        <Machines
          client={client}
          bodyProps={bodyProps}
          onOpenMcp={() => show("skills")}
        />
      );
    if (appId === "plugins") {
      return (
        <Plugins
          client={client}
          bodyProps={bodyProps}
          onOpenFiles={() => show("files")}
          onOpenProviders={() => {
            setSettingsTabReq({ tab: "providers", seq: Date.now() });
            show("settings");
          }}
        />
      );
    }
    if (appId === "files") {
      return <Files client={client} bodyProps={bodyProps} />;
    }
    if (appId === "terminal") {
      return (
        <Terminal
          client={client}
          bodyProps={bodyProps}
          onOpenSecurity={() => {
            setSettingsTabReq({ tab: "security", seq: Date.now() });
            show("settings");
          }}
        />
      );
    }
    if (appId === "subagents")
      return (
        <Subagents
          client={client}
          bodyProps={bodyProps}
          onOpenSession={openSession}
        />
      );
    if (appId === "tickets") {
      return (
        <Tickets
          client={client}
          bodyProps={bodyProps}
          requestedTicket={requestedTicket}
          onOpenMainSession={() => openSession()}
        />
      );
    }
    if (appId === "skills") {
      return <Skills client={client} bodyProps={bodyProps} />;
    }
    if (appId === "schedules") {
      return <Schedules client={client} bodyProps={bodyProps} />;
    }
    if (appId === "memory") {
      return <Memory client={client} bodyProps={bodyProps} />;
    }
    if (appId === "audit") {
      return <Audit client={client} bodyProps={bodyProps} />;
    }
    if (appId === "settings") {
      return (
        <Settings
          client={client}
          bodyProps={bodyProps}
          apps={apps}
          dockPrefs={dockPrefs}
          recentApps={recent}
          onChangeDockPrefs={updateDockPrefs}
          onClearRecent={clearRecent}
          requestedTab={settingsTabReq}
        />
      );
    }
    return <Doctor client={client} bodyProps={bodyProps} />;
  }

  return (
    <div className="desktop-shell">
      <StatusBar
        client={client}
        activeTitle={
          startPanelOpen
            ? t("启动台")
            : activeApp
              ? t(activeApp.name)
              : t("桌面")
        }
        metrics={metrics}
        history={history}
        onShowDesktop={() => {
          setStartPanelOpen(false);
          setVisible([]);
        }}
        onOpenDockSettings={openDockSettings}
        onOpenNotificationSettings={openNotificationSettings}
        onOpenTicket={openTicket}
        onDisconnect={onDisconnect}
      />
      <main className="desktop-stage">
        <div className="desktop-icons" role="region" aria-label={t("桌面图标")}>
          {apps.map((app) => (
            <button
              key={app.id}
              type="button"
              className="desktop-icon"
              onClick={() => show(app.id)}
            >
              <AppIcon id={app.id} />
              <span className="desktop-icon-label">{t(app.name)}</span>
            </button>
          ))}
        </div>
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
            minimizeEffect={dockPrefs.minimizeEffect}
            getBoundaryEl={() => stageRef.current}
            activate={() => activate(app.id)}
            hide={() => hide(app.id, false)}
            close={() => hide(app.id, true)}
          >
            {(bodyProps) => renderAppBody(app.id, bodyProps)}
          </Window>
        ))}
      </main>
      <StartPanel
        open={startPanelOpen}
        apps={apps}
        renderIcon={(id) => <AppIcon id={id} />}
        opened={opened}
        pinned={dockPrefs.pinned}
        onLaunch={show}
        onTogglePin={togglePin}
        onShowDesktop={() => setVisible([])}
        onOpenDockSettings={openDockSettings}
        onClose={() => setStartPanelOpen(false)}
      />
      <Dock
        apps={apps}
        renderIcon={(id) => <AppIcon id={id} />}
        prefs={dockPrefs}
        opened={opened}
        recent={recent}
        active={active}
        startPanelOpen={startPanelOpen}
        mobile={mobile}
        onToggleStartPanel={() => setStartPanelOpen((prev) => !prev)}
        onShowDesktop={() => {
          setStartPanelOpen(false);
          setVisible([]);
        }}
        onShowApp={show}
        onMinimizeApp={(id) => hide(id, false)}
        onCloseApp={(id) => hide(id, true)}
        onTogglePin={togglePin}
        onMovePinned={movePinned}
        onReorderPinned={reorderPinned}
        onRemoveRecent={removeRecent}
        onClearRecent={clearRecent}
        onOpenDockSettings={openDockSettings}
      />
    </div>
  );
}

function App() {
  const { locale, t } = useI18n();
  const [connection, setConnection] = useState<Connection | null>(null);
  const [loginNotice, setLoginNotice] = useState("");
  const [restoring, setRestoring] = useState(() => Boolean(loadSavedToken()));

  useEffect(() => {
    const saved = loadSavedToken();
    if (!saved) {
      setRestoring(false);
      return undefined;
    }
    let cancelled = false;
    const client = createAgentClient(saved);
    client
      .health()
      .then((health) => {
        if (cancelled) {
          client.close();
          return;
        }
        setConnection({ client, health });
        setRestoring(false);
      })
      .catch(() => {
        client.close();
        clearSavedToken();
        if (!cancelled) {
          setLoginNotice("已保存的令牌失效或 Core 不可达，请重新登录。");
          setRestoring(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function disconnect() {
    clearSavedToken();
    connection?.client?.close();
    setConnection(null);
  }

  return (
    <ConfigProvider locale={locale === "en" ? en_US : zh_CN}>
      <Wallpaper />
      {restoring ? (
        <main className="restore-splash">
          <div className="restore-card">
            <img
              className="brand-icon"
              src={thebeIconUrl}
              alt=""
              aria-hidden="true"
            />
            <Spin />
            <span>{t("正在恢复会话…")}</span>
          </div>
        </main>
      ) : connection ? (
        <Desktop connection={connection} onDisconnect={disconnect} />
      ) : (
        <>
          <TopBar />
          <Connect
            onConnect={(next) => {
              setLoginNotice("");
              setConnection(next);
            }}
            initialError={loginNotice ? t(loginNotice) : ""}
          />
        </>
      )}
    </ConfigProvider>
  );
}

createRoot(document.getElementById("root")!).render(<App />);

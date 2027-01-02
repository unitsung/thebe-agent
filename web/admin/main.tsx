import { LineTabs } from "./shared/LineTabs.tsx";
import "@douyinfe/semi-ui-19/react19-adapter";
import { newPasswordError } from "./shared/validation.ts";
import React, {
  lazy,
  Suspense,
  useMemo,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { createRoot } from "react-dom/client";
import {
  Dropdown,
  Banner,
  Button,
  Card,
  Form,
  Radio,
  RadioGroup,
  Layout,
  Modal,
  Divider,
  Space,
  Typography,
  Tooltip,
  Spin,
} from "@douyinfe/semi-ui-19";
import {
  IconMoon,
  IconSun,
  IconDesktop,
  IconUser,
  IconKey,
  IconLock,
  IconArrowRight,
  IconLanguage,
  IconAlertTriangle,
  IconExit,
} from "@douyinfe/semi-icons";
import "@douyinfe/semi-ui-19/dist/css/semi.css";
import "./admin.css";
import { IconLoader } from "./shared/brand-icons.tsx";
import thebeIcon from "./thebe-icon.svg?no-inline";
import {
  AdminApiError,
  errorMessage,
  request,
  requestImage,
} from "./shared/api.ts";
import { PageBoundary } from "./shared/PageBoundary.tsx";
import {
  readSession,
  rememberSession,
  forgetSession,
} from "./shared/session.ts";
import { followMainSession } from "./pages/chat/stream.ts";
import {
  chatRows,
  mainId,
  isChat,
  supportsChats,
  sessionLabels,
} from "./pages/chat/sessions/core.ts";
import { chatMemory } from "./pages/chat/sessions/memory.ts";
import type { ChatSearch } from "./shell/Spotlight.tsx";
import { Workbench } from "./shell/Workbench.tsx";
import {
  fromHash,
  toHash,
  sectionKey,
  type AdminSection,
} from "./shell/routes.ts";
import { useTestLink } from "./pages/access/test-link.ts";
import { AdminLocaleProvider, useAdminLocale } from "./shared/locale.tsx";
import {
  isPairedForPush,
  loadAdminStatus,
  loadCoreStatus,
  type CoreStatus,
  type AdminStatus,
} from "./shared/status.ts";
import type { AdminApi } from "./shared/types.ts";

import { restartCore, checkRestart } from "./shared/restart.ts";
const Models = lazy(async () => ({
  default: (await import("./pages/models/Models.tsx")).Models,
}));
const PiPlugins = lazy(async () => ({
  default: (await import("./pages/extensions/PiPlugins.tsx")).PiPlugins,
}));
const Acp = lazy(async () => ({
  default: (await import("./pages/extensions/Acp.tsx")).Acp,
}));
const AgentAccess = lazy(async () => ({
  default: (await import("./pages/access/AgentAccess.tsx")).AgentAccess,
}));
const Connectors = lazy(async () => ({
  default: (await import("./pages/access/Connectors.tsx")).Connectors,
}));
const Mcp = lazy(async () => ({
  default: (await import("./pages/extensions/Mcp.tsx")).Mcp,
}));
const Operations = lazy(async () => ({
  default: (await import("./pages/operations/Operations.tsx")).Operations,
}));
const SystemSettings = lazy(async () => ({
  default: (await import("./pages/access/SystemSettings.tsx")).SystemSettings,
}));
const Audit = lazy(async () => ({
  default: (await import("./pages/operations/Audit.tsx")).Audit,
}));
const Overview = lazy(async () => ({
  default: (await import("./pages/Overview.tsx")).Overview,
}));
const Usage = lazy(async () => ({
  default: (await import("./pages/usage/Usage.tsx")).Usage,
}));
const Push = lazy(async () => ({
  default: (await import("./pages/access/Push.tsx")).Push,
}));
const Notifications = lazy(async () => ({
  default: (await import("./pages/access/Notifications.tsx")).Notifications,
}));
const Schedules = lazy(async () => ({
  default: (await import("./pages/operations/Schedules.tsx")).Schedules,
}));
const Inspections = lazy(async () => ({
  default: (await import("./pages/operations/Inspections.tsx")).Inspections,
}));
const Reports = lazy(async () => ({
  default: (await import("./pages/operations/Reports.tsx")).Reports,
}));
const PendingWork = lazy(async () => ({
  default: (await import("./pages/operations/Pending.tsx")).PendingWork,
}));
const Skills = lazy(async () => ({
  default: (await import("./pages/extensions/Skills.tsx")).Skills,
}));
const MediaCenter = lazy(async () => ({
  default: (await import("./pages/media/MediaCenter.tsx")).MediaCenter,
}));
const Connections = lazy(async () => ({
  default: (await import("./pages/connections/Connections.tsx")).Connections,
}));
const Events = lazy(async () => ({
  default: (await import("./pages/events/Events.tsx")).Events,
}));
const Maintenance = lazy(async () => ({
  default: (await import("./pages/maintenance/Maintenance.tsx")).Maintenance,
}));
const Supervisor = lazy(async () => ({
  default: (await import("./pages/supervisor/Supervisor.tsx")).Supervisor,
}));
const Tasks = lazy(async () => ({
  default: (await import("./pages/tasks/Tasks.tsx")).Tasks,
}));
const Experts = lazy(async () => ({
  default: (await import("./pages/experts/Experts.tsx")).Experts,
}));
const Memory = lazy(async () => ({
  default: (await import("./pages/memory/Memory.tsx")).Memory,
}));
const AgentChat = lazy(async () => ({
  default: (await import("./pages/chat/AgentChat.tsx")).AgentChat,
}));

type LoginFields = {
  username: string;
  password: string;
  newPassword: string;
  confirmation: string;
  key: string;
};

function App() {
  const { language, setLanguage, t } = useAdminLocale();
  const [pendingSession, setPendingSession] = useState(readSession);
  const [ticketId, setTicketId] = useState<string>();
  const [ticketOpen, setTicketOpen] = useState(0);
  const [retry, setRetry] = useState(0);
  const [token, setToken] = useState("");
  const [accountMode, setAccountMode] = useState(true);
  const [challenge, setChallenge] = useState<Pick<
    LoginFields,
    "username" | "password"
  > | null>(null);
  const changingPassword = !!challenge;
  const zh = language === "zh-CN";
  const [core, setCore] = useState<CoreStatus | null>(null);
  const connected = core !== null;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [section, setSection] = useState<AdminSection>(
    () => fromHash(location.hash) ?? "Overview"
  );
  const [settingsTab, setSettingsTab] = useState<
    "general" | "integrations" | "storage"
  >("general");
  const [firstLogin, setFirstLogin] = useState(false);
  const chatScope = useMemo(() => ({}), [token]);
  const [restart, setRestart] = useState<Awaited<
    ReturnType<typeof restartCore>
  > | null>(null);
  const restartMode = restart?.mode ?? null;
  const [timedOut, setTimedOut] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const actionLock = useRef(false);
  const generation = useRef(0);
  const refreshSequence = useRef(0);
  const [signingIn, setSigningIn] = useState(false);
  const loginLock = useRef(false);
  const [warning, setWarning] = useState("");
  const session = generation.current;
  const maintenance = t("Maintenance mode. Some writes are paused.");
  const expired = t("Session expired. Sign in again.");
  const resetSession = useCallback((message = "") => {
    setTicketId(undefined);
    generation.current++;
    forgetSession();
    setPendingSession(null);
    actionLock.current = false;
    Modal.destroyAll();
    setRestart(null);
    setTimedOut(false);
    setToken("");
    setChallenge(null);
    setCore(null);
    setFirstLogin(false);
    setStatus(null);
    setBusy(false);
    setRefreshing(false);
    setLastUpdated(null);
    if (fromHash(location.hash))
      history.replaceState(null, "", location.pathname + location.search);
    setSection("Overview");
    setError(message);
    setNotice("");
    setWarning("");
  }, []);
  const connect = useCallback((value: string, snapshot: CoreStatus) => {
    setToken(value);
    setCore(snapshot);
    setLastUpdated(new Date());
  }, []);
  // Do not gate chat and navigation on optional device and extension inventories.
  useEffect(() => {
    if (!core || status) return;
    let active = true;
    loadAdminStatus((path) => request(token, path), core)
      .then((details) => {
        if (active) setStatus(details);
      })
      .catch((reason) => {
        if (active)
          resetSession(
            reason instanceof AdminApiError && reason.status === 401
              ? expired
              : errorMessage(reason)
          );
      });
    return () => {
      active = false;
    };
  }, [core, token, resetSession, expired, status]);
  useEffect(() => {
    if (!pendingSession) return;
    let active = true;
    loadCoreStatus((path) => request(pendingSession.token, path))
      .then((snapshot) => {
        if (!active) return;
        setSection(
          fromHash(location.hash) ??
            sectionKey(pendingSession.section) ??
            "Overview"
        );
        connect(pendingSession.token, snapshot);
        setPendingSession(null);
      })
      .catch((reason) => {
        if (!active) return;
        if (reason instanceof AdminApiError && reason.status === 401)
          resetSession(expired);
        else setError(errorMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [pendingSession, retry, connect, resetSession, expired]);

  useEffect(() => {
    if (!restart || timedOut) return;
    let disposed = false;
    let next: ReturnType<typeof setTimeout>;
    const current = () => !disposed && session === generation.current;
    const deadline = setTimeout(() => {
      if (current()) {
        disposed = true;
        clearTimeout(next);
        setTimedOut(true);
      }
    }, 60000);
    async function poll(before: string) {
      try {
        const snapshot = await checkRestart(
          (path) => request(token, path),
          before
        );
        if (current() && snapshot) {
          clearTimeout(deadline);
          refreshSequence.current++;
          setRefreshing(false);
          setCore(snapshot);
          setStatus(snapshot);
          setRestart(null);
          setLastUpdated(new Date());
          setNotice(t("Restart verified."));
          return;
        }
      } catch (reason) {
        if (
          current() &&
          reason instanceof AdminApiError &&
          reason.status === 401
        ) {
          resetSession(expired);
          return;
        }
      }
      if (current()) next = setTimeout(() => void poll(before), 1500);
    }
    void poll(restart.before);
    return () => {
      disposed = true;
      clearTimeout(next);
      clearTimeout(deadline);
    };
  }, [restart, timedOut, session, token, expired, resetSession, t]);

  const loadImage = useCallback(
    (path: string) => requestImage(token, path),
    [token]
  );

  const apiCall: AdminApi = useCallback(
    async (path, method, body) => {
      try {
        if (path === "/v1/system/restart" && method === "POST") {
          const pending = await restartCore(
            (route, verb, input) => request(token, route, verb, input),
            () => session === generation.current
          );
          if (session === generation.current) setRestart(pending);
          return pending.result;
        }
        const result = await request(token, path, method, body);
        if (
          session === generation.current &&
          (path === "/v1/system/quiesce" || path === "/v1/system/unquiesce")
        ) {
          const quiesced = path === "/v1/system/quiesce";
          setStatus(
            (previous) =>
              previous && {
                ...previous,
                version: { ...previous.version, quiesced },
              }
          );
        }
        return result;
      } catch (reason) {
        if (session === generation.current && reason instanceof AdminApiError) {
          if (reason.status === 401) resetSession(expired);
          if (reason.maintenance) {
            setStatus(
              (previous) =>
                previous && {
                  ...previous,
                  version: { ...previous.version, quiesced: true },
                }
            );
            throw new AdminApiError(reason.status, maintenance, reason.code);
          }
        }
        throw reason;
      }
    },
    [token, session, resetSession, maintenance, expired]
  );

  const chats = useMemo<ChatSearch>(
    () => ({
      async load(signal) {
        if (!(await supportsChats(token, signal))) return [];
        const { sessions } = await apiCall("/v1/session/status");
        const rows = chatRows(sessions);
        const labels = sessionLabels(rows, t("Main conversation"));
        return rows
          .filter((row) => !row.archived)
          .map(({ id }) => ({ id, title: labels.get(id) ?? "" }))
          .filter((row) => row.title);
      },
      select(id) {
        const book = chatMemory(chatScope);
        book.selected = id;
        book.query = "";
        book.update();
      },
    }),
    [apiCall, chatScope, t, token]
  );
  const reportTestLink = useCallback(
    (success: boolean) => {
      if (session !== generation.current) return;
      history.replaceState(null, "", toHash("Notifications"));
      setSection("Notifications");
      setLastUpdated(new Date());
      if (success)
        setNotice(
          t("Test link opened. Manual receipt confirmation is separate.")
        );
      else
        setError(
          t("Could not record the link open. The test may have expired.")
        );
    },
    [session, t]
  );
  const pendingTestLink = useTestLink(connected, apiCall, reportTestLink);

  function clearMessages() {
    setError("");
    setNotice("");
    setWarning("");
  }
  const paused = (status ?? core)?.version.quiesced === true || !!restartMode;
  function openChat(id: string) {
    if (id !== mainId && !isChat(id)) return;
    chats.select(id);
    navigate("Chat");
  }
  function openTasks(id?: string) {
    setTicketOpen((n) => n + 1);
    navigate("Task center");
    setTicketId(id);
  }
  function navigate(next: AdminSection) {
    setTicketId(undefined);
    setSettingsTab("general");
    clearMessages();
    if (accountMode) rememberSession(token, next);
    if (location.hash !== toHash(next))
      history.pushState(null, "", toHash(next));
    setSection(next);
  }
  async function login(fields: LoginFields) {
    if (loginLock.current) return;
    const { username, password } = challenge ?? fields;
    let value = fields.key?.trim() ?? "";
    loginLock.current = true;
    setSigningIn(true);
    clearMessages();
    try {
      if (accountMode) {
        const result = await request("", "/v1/access/login", "POST", {
          username,
          password,
          ...(changingPassword ? { newPassword: fields.newPassword } : {}),
        });
        if (result.mustChangePassword === true) {
          setChallenge({ username, password });
          return;
        }
        if (typeof result.token !== "string" || !result.token)
          throw new Error("Invalid login response");
        value = result.token;
        setChallenge(null);
      }
      const snapshot = await loadCoreStatus((path, method, body) =>
        request(value, path, method, body)
      );
      if (accountMode && !rememberSession(value, section))
        setWarning(
          t("Tab storage is blocked. Refreshing will require signing in again.")
        );
      setFirstLogin(changingPassword);
      connect(value, snapshot);
    } catch (reason) {
      resetSession(t(errorMessage(reason)));
    } finally {
      loginLock.current = false;
      setSigningIn(false);
    }
  }
  async function refresh(afterWrite = false) {
    const sequence = ++refreshSequence.current;
    const current = () =>
      session === generation.current && sequence === refreshSequence.current;
    const saved = t("Saved, but some data could not be refreshed.");
    setRefreshing(true);
    try {
      const snapshot = await loadAdminStatus(apiCall);
      if (!current()) return false;
      setStatus(snapshot);
      setLastUpdated(new Date());
      if (afterWrite && snapshot.errors.length) {
        setWarning(saved);
        return false;
      }
      return true;
    } catch (reason) {
      if (current()) {
        if (afterWrite) setWarning(saved + " " + errorMessage(reason));
        else setError(errorMessage(reason));
      }
      return false;
    } finally {
      if (current()) setRefreshing(false);
    }
  }
  async function action(
    run: () => Promise<unknown>,
    success: string,
    refreshAfter = true
  ): Promise<boolean> {
    if (actionLock.current || session !== generation.current) return false;
    actionLock.current = true;
    const actionGeneration = generation.current;
    const current = () => actionGeneration === generation.current;
    setBusy(true);
    clearMessages();
    try {
      await run();
      if (!current()) return false;
      const refreshed = !refreshAfter || (await refresh(true));
      if (current() && refreshed) setNotice(success);
      return current();
    } catch (reason) {
      if (current()) setError(t(errorMessage(reason)));
      return false;
    } finally {
      if (current()) {
        actionLock.current = false;
        setBusy(false);
      }
    }
  }
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem("thebe-appearance") || "system";
    } catch {
      return "system";
    }
  });
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const sync = () => {
      const dark = theme === "dark" || (theme !== "light" && media.matches);
      if (dark) document.body.setAttribute("theme-mode", "dark");
      else document.body.removeAttribute("theme-mode");
      document.body.style.colorScheme = dark ? "dark" : "light";
    };
    sync();
    try {
      localStorage.setItem("thebe-appearance", theme);
    } catch {
      /* Storage may be disabled. */
    }
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [theme]);
  const appearances = [
    { id: "system", icon: <IconDesktop />, name: "System theme" },
    { id: "light", icon: <IconSun />, name: "Light theme" },
    { id: "dark", icon: <IconMoon />, name: "Dark theme" },
  ];
  const appearance = (
    <Dropdown
      trigger="click"
      position="bottomRight"
      render={
        <Dropdown.Menu>
          {appearances.map((item) => (
            <Dropdown.Item
              key={item.id}
              active={theme === item.id}
              icon={item.icon}
              onClick={() => setTheme(item.id)}
            >
              {t(item.name)}
            </Dropdown.Item>
          ))}
        </Dropdown.Menu>
      }
    >
      <Button
        theme="borderless"
        type="tertiary"
        aria-label={t("Appearance")}
        title={t("Appearance")}
        icon={appearances.find((a) => a.id === theme)?.icon ?? <IconDesktop />}
      />
    </Dropdown>
  );
  const languageSwitch = (
    <Button
      theme="borderless"
      className="language-switch"
      icon={<IconLanguage />}
      aria-label={t("Switch language")}
      htmlType="button"
      onClick={() => setLanguage(language === "zh-CN" ? "en-US" : "zh-CN")}
    >
      {zh ? "English" : "简体中文"}
    </Button>
  );
  useEffect(() => {
    if (!connected) return;
    if (!location.hash) history.replaceState(null, "", toHash(section));
    function syncPage() {
      const next = fromHash(location.hash);
      if (!next) return;
      setTicketId(undefined);
      clearMessages();
      if (accountMode) rememberSession(token, next);
      setSection(next);
    }
    window.addEventListener("hashchange", syncPage);
    return () => window.removeEventListener("hashchange", syncPage);
  }, [connected, accountMode, section, token]);

  if (pendingSession) {
    return (
      <main className="login-shell">
        {error ? (
          <Space vertical>
            <Banner type="warning" description={error} closeIcon={null} />
            <Space>
              <Button
                onClick={() => {
                  setError("");
                  setRetry((n) => n + 1);
                }}
              >
                {t("Retry")}
              </Button>
              <Button
                onClick={() => {
                  void request(
                    pendingSession.token,
                    "/v1/access/logout",
                    "POST",
                    {}
                  ).catch(() => {});
                  resetSession();
                }}
              >
                {t("Sign out")}
              </Button>
            </Space>
          </Space>
        ) : (
          <Spin tip={t("Loading…")} />
        )}
      </main>
    );
  }
  if (!connected) {
    const required = (value?: string) =>
      value?.trim() ? "" : t("Required field");
    const warningIcon =
      location.protocol === "http:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ? (
        <Tooltip
          content={t(
            "HTTP sends credentials without encryption. Use HTTPS on shared networks."
          )}
        >
          <IconAlertTriangle
            tabIndex={0}
            aria-label={t(
              "HTTP sends credentials without encryption. Use HTTPS on shared networks."
            )}
          />
        </Tooltip>
      ) : undefined;
    return (
      <main className="login-shell">
        <section className="login-panel" aria-labelledby="login-title">
          <Typography.Title heading={3} id="login-title">
            <img src={thebeIcon} alt="" width="44" height="44" />
            {changingPassword ? (
              t("Set a new password")
            ) : (
              <>
                {zh ? "登录" : "Sign in to"} <span>Thebe Web</span>
              </>
            )}
          </Typography.Title>
          <Card className="login-card">
            {pendingTestLink && (
              <Banner
                type="info"
                description={t(
                  "Signing in will record this test link as opened."
                )}
                closeIcon={null}
              />
            )}
            {!changingPassword && (
              <RadioGroup
                type="button"
                buttonSize="large"
                className="login-method"
                aria-label={t("Sign-in method")}
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(2,minmax(0,1fr))",
                  gap: 4,
                  paddingInline: 4,
                }}
                disabled={signingIn}
                value={accountMode ? "account" : "key"}
                onChange={(event) => {
                  setAccountMode(event.target.value === "account");
                  clearMessages();
                }}
              >
                <Radio
                  value="account"
                  style={{ display: "grid", paddingInline: 0 }}
                  addonStyle={{ justifyContent: "center", paddingInline: 4 }}
                >
                  <IconUser /> {t("Account")}
                </Radio>
                <Radio
                  value="key"
                  style={{ display: "grid", paddingInline: 0 }}
                  addonStyle={{ justifyContent: "center", paddingInline: 4 }}
                >
                  <IconKey /> {t("Access key")}
                </Radio>
              </RadioGroup>
            )}
            <Form<LoginFields>
              key={
                changingPassword ? "change" : accountMode ? "account" : "key"
              }
              trigger="blur"
              disabled={signingIn}
              onSubmit={login}
            >
              {({ formState: { values } }) => (
                <>
                  {challenge ? (
                    <>
                      <Form.Input
                        field="newPassword"
                        id="new-password"
                        label={t("New password")}
                        mode="password"
                        prefix={<IconLock />}
                        autoComplete="new-password"
                        maxLength={512}
                        validate={(v) =>
                          t(newPasswordError(v, challenge.password))
                        }
                      />
                      <Form.Input
                        field="confirmation"
                        id="confirm-password"
                        label={t("Confirm password")}
                        mode="password"
                        prefix={<IconLock />}
                        autoComplete="new-password"
                        maxLength={512}
                        validate={(v, all) =>
                          !v
                            ? t("Required field")
                            : v !== all.newPassword
                              ? t("Passwords do not match")
                              : ""
                        }
                      />
                    </>
                  ) : accountMode ? (
                    <>
                      <Form.Input
                        field="username"
                        prefix={<IconUser />}
                        id="agent-username"
                        label={t("Username")}
                        autoComplete="username"
                        maxLength={64}
                        initValue="admin"
                        validate={required}
                      />
                      <Form.Input
                        field="password"
                        id="agent-password"
                        label={t("Password")}
                        mode="password"
                        prefix={<IconLock />}
                        autoComplete="current-password"
                        maxLength={512}
                        validate={required}
                      />
                    </>
                  ) : (
                    <Form.Input
                      field="key"
                      id="core-token"
                      label={t("Access key")}
                      autoComplete="off"
                      mode="password"
                      prefix={<IconLock />}
                      validate={required}
                    />
                  )}
                  <div className="login-actions">
                    {notice && <Banner type="success" description={notice} />}
                    {error && (
                      <Banner
                        type="danger"
                        fullMode={false}
                        closeIcon={null}
                        description={<span role="alert">{error}</span>}
                      />
                    )}
                    <Button
                      type="primary"
                      theme="solid"
                      htmlType="submit"
                      icon={<IconArrowRight />}
                      iconPosition="right"
                      loading={signingIn}
                      disabled={
                        signingIn ||
                        (changingPassword
                          ? !values?.newPassword || !values?.confirmation
                          : accountMode
                            ? !values?.username || !values?.password
                            : !values?.key)
                      }
                      block
                    >
                      {changingPassword ? t("Save and sign in") : t("Sign in")}
                    </Button>
                    {changingPassword ? (
                      <Button
                        theme="borderless"
                        htmlType="button"
                        disabled={signingIn}
                        onClick={() => resetSession()}
                      >
                        {t("Back to sign in")}
                      </Button>
                    ) : accountMode ? (
                      <div>
                        <Typography.Text type="secondary">
                          {t(
                            "For the initial admin password, open this file in the Thebe configuration directory."
                          )}
                        </Typography.Text>
                        <br />
                        <code>web-initial-password</code>
                      </div>
                    ) : (
                      <Typography.Text type="secondary">
                        {t(
                          "Use a full-access key. It stays in this page session."
                        )}
                      </Typography.Text>
                    )}
                  </div>
                </>
              )}
            </Form>
          </Card>
          <Space className="language-switch">
            {warningIcon}
            {appearance}
            {languageSwitch}
          </Space>
        </section>
      </main>
    );
  }

  return (
    <Workbench
      apiCall={apiCall}
      openTasks={openTasks}
      section={section}
      navigate={navigate}
      firstLogin={firstLogin}
      chats={chats}
      actions={
        <>
          {appearance}
          {languageSwitch}
          <Divider layout="vertical" />
          <Tooltip content={t("Sign out")}>
            <Button
              icon={<IconExit />}
              aria-label={t("Sign out")}
              theme="borderless"
              type="tertiary"
              onClick={() => {
                void request(token, "/v1/access/logout", "POST", {}).catch(
                  () => {}
                );
                resetSession();
              }}
            />
          </Tooltip>
        </>
      }
    >
      <Layout.Content className="page-content">
        {/* A page that fails keeps the navigation usable. */}
        <IconLoader.Provider value={loadImage}>
          <PageBoundary resetKey={section}>
            {section !== "Chat" && (
              <div className="toolbar">
                <Typography.Title className="page-title" heading={4}>
                  {t(section)}
                </Typography.Title>
                <div id="page-actions" />
              </div>
            )}
            {restartMode && (
              <Banner
                type="warning"
                description={
                  timedOut ? (
                    <>
                      <span>{t("Unable to verify the restart.")}</span>
                      <Button onClick={() => setTimedOut(false)}>
                        {t("Check again")}
                      </Button>
                    </>
                  ) : (
                    t(
                      restartMode === "exit"
                        ? "Waiting for the host to restart Thebe."
                        : "Verifying restart…"
                    )
                  )
                }
              />
            )}
            {(status ?? core)?.version.quiesced === true && (
              <Banner type="warning" description={maintenance} />
            )}
            {warning && (
              <Banner
                type="warning"
                description={[warning, ...(status?.errors ?? [])].join(" ")}
                onClose={() => setWarning("")}
              />
            )}
            {error && (
              <Banner
                fullMode={false}
                type="danger"
                title={t("Request failed")}
                description={error}
                onClose={() => setError("")}
              />
            )}
            {notice && (
              <Banner
                fullMode={false}
                type="success"
                title={t("Operation complete")}
                description={notice}
                onClose={() => setNotice("")}
              />
            )}
            {!warning && status && status.errors.length > 0 && (
              <Banner
                fullMode={false}
                type="warning"
                title={t("Some data could not be loaded")}
                description={
                  <ul>
                    {status.errors.map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                }
              />
            )}

            {section === "Chat" && (
              <Suspense fallback={<Spin />}>
                <AgentChat
                  token={token}
                  draftScope={chatScope}
                  openModels={() => navigate("Providers & models")}
                  follow={(signal, update, sessionId) =>
                    followMainSession(token, signal, update, sessionId)
                  }
                  skills={status?.skills ?? []}
                  apiCall={apiCall}
                  updatedAt={lastUpdated}
                  paused={paused}
                />
              </Suspense>
            )}
            {!status && section !== "Chat" && <Spin tip={t("Loading…")} />}
            <Suspense fallback={<Spin />}>
              {section === "Providers & models" && status && (
                <Models
                  apiCall={apiCall}
                  updatedAt={lastUpdated}
                  action={action}
                  busy={
                    busy ||
                    refreshing ||
                    status?.version.quiesced === true ||
                    !!restartMode
                  }
                />
              )}
              {section === "ACP" && status && (
                <Acp apiCall={apiCall} updatedAt={lastUpdated} />
              )}
              {section === "Operations" && status && (
                <Operations
                  key={lastUpdated?.getTime()}
                  apiCall={apiCall}
                  busy={busy || refreshing}
                  action={action}
                  quiesced={status?.version.quiesced === true}
                />
              )}
              {section === "Usage" && status && (
                <Usage apiCall={apiCall} updatedAt={lastUpdated} />
              )}
              {section === "Audit" && status && (
                <Audit key={session} apiCall={apiCall} />
              )}
              {section === "Overview" && status && (
                <Overview
                  updatedAt={lastUpdated}
                  restarting={!!restartMode}
                  version={status.version}
                  security={status.security}
                  apiCall={apiCall}
                  counts={{
                    schedules: status.schedules?.filter(
                      (schedule) => schedule.enabled
                    ).length,
                    skills: status.skills?.filter((skill) => skill.enabled)
                      .length,
                    servers: status.servers?.filter(
                      (server) => !server.disabled
                    ).length,
                    devices: status.devices?.filter(isPairedForPush).length,
                  }}
                  onNavigate={navigate}
                />
              )}
              {section === "System settings" && status && (
                <LineTabs
                  aria-label={t("System settings")}
                  activeKey={settingsTab}
                  tabList={[
                    { itemKey: "general", tab: zh ? "常规" : "General" },
                    {
                      itemKey: "integrations",
                      tab: zh ? "服务连接" : "Services",
                    },
                    { itemKey: "storage", tab: zh ? "存储" : "Storage" },
                  ]}
                  onChange={(key) => setSettingsTab(key as typeof settingsTab)}
                />
              )}
              {(section === "App push" ||
                (section === "System settings" && settingsTab === "general")) &&
                status && (
                  <AgentAccess
                    key={section}
                    apiCall={apiCall}
                    onPasswordChanged={
                      section === "System settings"
                        ? () => {
                            resetSession();
                            setAccountMode(true);
                            setNotice(t("Password changed. Sign in again."));
                          }
                        : undefined
                    }
                    manageAccount={section === "System settings"}
                    updatedAt={lastUpdated}
                  />
                )}
              {section === "System settings" &&
                settingsTab === "general" &&
                status && (
                  <SystemSettings
                    apiCall={apiCall}
                    security={status.security}
                    onNavigate={navigate}
                    updatedAt={lastUpdated}
                  />
                )}
              {section === "Needs attention" && status && (
                <PendingWork
                  apiCall={apiCall}
                  updated={lastUpdated ?? undefined}
                  paused={paused}
                  openChat={openChat}
                  openTasks={openTasks}
                />
              )}
              {status && (
                <Suspense fallback={<Spin />}>
                  {section === "Maintenance & backup" && (
                    <Maintenance
                      apiCall={apiCall}
                      action={action}
                      version={status.version}
                      security={status.security}
                      busy={busy}
                      restartMode={restartMode}
                      updatedAt={lastUpdated}
                      onNavigate={navigate}
                    />
                  )}
                  {section === "Media center" && (
                    <MediaCenter
                      apiCall={apiCall}
                      loadImage={loadImage}
                      paused={paused}
                      onPair={() => navigate("App push")}
                      onConfigure={() => {
                        navigate("System settings");
                        setSettingsTab("integrations");
                      }}
                    />
                  )}
                  {section === "System settings" &&
                    settingsTab !== "general" && (
                      <Connections
                        key={settingsTab}
                        apiCall={apiCall}
                        tab={settingsTab}
                        paused={paused}
                      />
                    )}
                  {section === "Events & rules" && (
                    <Events
                      apiCall={apiCall}
                      paused={paused}
                      openTasks={openTasks}
                      openPending={() => navigate("Needs attention")}
                      openSettings={() => navigate("Operations")}
                    />
                  )}
                  {section === "My Agent" && (
                    <Supervisor
                      apiCall={apiCall}
                      paused={paused}
                      openTasks={() => openTasks()}
                      openPending={() => navigate("Needs attention")}
                    />
                  )}
                  {section === "Task center" && (
                    <Tasks
                      key={ticketOpen}
                      apiCall={apiCall}
                      paused={paused}
                      openChat={openChat}
                      openPending={() => navigate("Needs attention")}
                      ticketId={ticketId}
                    />
                  )}
                  {section === "Long-term memory" && (
                    <Memory apiCall={apiCall} paused={paused} />
                  )}
                </Suspense>
              )}
              {section === "Schedules" && status && (
                <Reports apiCall={apiCall} />
              )}
              {section === "Schedules" && status && (
                <Inspections
                  apiCall={apiCall}
                  action={action}
                  busy={busy || paused}
                  updated={lastUpdated ?? undefined}
                />
              )}
              {section === "Schedules" && status?.schedules === null && (
                <Button onClick={() => void refresh()}>
                  {t("Retry schedules")}
                </Button>
              )}
              {section === "Schedules" && status?.schedules && (
                <Schedules
                  openTasks={openTasks}
                  schedules={status.schedules}
                  apiCall={apiCall}
                  action={action}
                  busy={busy || paused}
                />
              )}
              {section === "Pi plugins" && status && (
                <Card className="directory-card">
                  <PiPlugins
                    key={lastUpdated?.getTime()}
                    apiCall={apiCall}
                    disabled={
                      busy ||
                      refreshing ||
                      status?.version.quiesced === true ||
                      !!restartMode
                    }
                  />
                </Card>
              )}
              {section === "Skills" && status?.skills && (
                <Card className="directory-card">
                  <Skills
                    skills={status.skills}
                    apiCall={apiCall}
                    action={action}
                    busy={busy || paused}
                    subagents={
                      <Experts
                        apiCall={apiCall}
                        paused={paused}
                        openTasks={() => openTasks()}
                      />
                    }
                  />
                </Card>
              )}
              {section === "MCP" && status?.servers && (
                <Card className="directory-card">
                  <Mcp
                    refresh={refresh}
                    servers={status.servers}
                    machineServices={status.machineServices}
                    apiCall={apiCall}
                    action={action}
                    busy={busy || paused}
                  />
                </Card>
              )}
              {status &&
                ((section === "Schedules" && status.schedules === null) ||
                  (section === "Skills" && status.skills === null) ||
                  (section === "MCP" && status.servers === null)) && (
                  <p>{t("Unavailable")}</p>
                )}
              {section === "App push" && status && (
                <Push
                  refresh={refresh}
                  devices={status.devices}
                  pushIdentity={status.pushIdentity}
                  health={status.version}
                  apiCall={apiCall}
                  action={action}
                  busy={busy}
                />
              )}
              {section === "Notifications" && status && (
                <Notifications
                  apiCall={apiCall}
                  action={action}
                  busy={busy || paused}
                  updatedAt={lastUpdated}
                />
              )}
              {section === "Connectors" && status && (
                <Connectors
                  enabled={status.oauthEnabled}
                  connections={status.connections}
                  apiCall={apiCall}
                  action={action}
                  busy={busy || paused}
                />
              )}
            </Suspense>
          </PageBoundary>
        </IconLoader.Provider>
      </Layout.Content>
    </Workbench>
  );
}

function Root() {
  return (
    <AdminLocaleProvider>
      <App />
    </AdminLocaleProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <PageBoundary>
    <Root />
  </PageBoundary>
);

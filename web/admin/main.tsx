import "@douyinfe/semi-ui-19/react19-adapter";
import React, { useCallback, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Banner,
  Button,
  Card,
  Input,
  Layout,
  Modal,
  Nav,
  Radio,
  RadioGroup,
  Tag,
} from "@douyinfe/semi-ui-19";
import {
  IconBell,
  IconLanguage,
  IconServerStroked,
  IconLink,
  IconHistogram,
  IconCalendar,
  IconHome,
  IconHistory,
  IconShield,
  IconLive,
  IconSetting,
} from "@douyinfe/semi-icons";
import "@douyinfe/semi-ui-19/dist/css/semi.css";
import "./admin.css";
import thebeIcon from "./thebe-icon.png";
import { AdminApiError, errorMessage, request } from "./shared/api.ts";
import { AgentAccess } from "./pages/AgentAccess.tsx";
import { Connectors } from "./pages/Connectors.tsx";
import { Mcp } from "./pages/Mcp.tsx";
import { Operations } from "./pages/Operations.tsx";
import { Audit } from "./pages/Audit.tsx";
import { Overview } from "./pages/Overview.tsx";
import { Usage } from "./pages/Usage.tsx";
import { Push } from "./pages/Push.tsx";
import { Schedules } from "./pages/Schedules.tsx";
import { Skills } from "./pages/Skills.tsx";
import { AdminLocaleProvider, useAdminLocale } from "./shared/locale.tsx";
import { loadAdminStatus, type AdminStatus } from "./shared/status.ts";
import type { AdminApi } from "./shared/types.ts";

type AdminSection =
  | "Overview"
  | "Usage"
  | "Schedules"
  | "Skills"
  | "MCP"
  | "App push"
  | "Operations"
  | "Audit"
  | "Connectors";
const sectionKeys: AdminSection[] = [
  "Overview",
  "Usage",
  "Schedules",
  "Skills",
  "MCP",
  "App push",
  "Connectors",
  "Operations",
  "Audit",
];

function App() {
  const { language, setLanguage, t } = useAdminLocale();
  const [token, setToken] = useState("");
  const [draft, setDraft] = useState("");
  const [accountMode, setAccountMode] = useState(true);
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const changingPassword = newPassword !== null;
  const zh = language === "zh-CN";
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [section, setSection] = useState<AdminSection>("Overview");
  const [restartMode, setRestartMode] = useState<string | null>(null);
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
  const maintenance = t("Maintenance mode. Writes are paused.");
  const expired = t("Session expired. Sign in again.");
  const resetSession = useCallback((message = "") => {
    generation.current++;
    actionLock.current = false;
    Modal.destroyAll();
    setRestartMode(null);
    setToken("");
    setPassword("");
    setNewPassword(null);
    setConfirmation("");
    setDraft("");
    setConnected(false);
    setStatus(null);
    setBusy(false);
    setRefreshing(false);
    setLastUpdated(null);
    setSection("Overview");
    setError(message);
    setNotice("");
    setWarning("");
  }, []);
  const apiCall: AdminApi = useCallback(
    async (path, method, body) => {
      try {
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
        if (session === generation.current && path === "/v1/system/restart")
          setRestartMode(result.mode === "exit" ? "exit" : "respawn");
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

  function clearMessages() {
    setError("");
    setNotice("");
    setWarning("");
  }
  function navigate(next: AdminSection) {
    clearMessages();
    setSection(next);
  }
  async function login(event: React.FormEvent) {
    event.preventDefault();
    let value = draft.trim();
    if (
      (accountMode ? !username.trim() || !password : !value) ||
      loginLock.current
    )
      return;
    if (changingPassword) {
      if (Array.from(newPassword).length < 15 || !newPassword.trim())
        return setError(t("Use at least 15 characters"));
      if (newPassword === password)
        return setError(t("Choose a different password"));
      if (newPassword !== confirmation)
        return setError(t("Passwords do not match"));
    }
    loginLock.current = true;
    setSigningIn(true);
    clearMessages();
    try {
      if (accountMode) {
        const result = await request("", "/v1/access/login", "POST", {
          username,
          password,
          ...(changingPassword ? { newPassword } : {}),
        });
        if (result.mustChangePassword === true) {
          setNewPassword("");
          setConfirmation("");
          return;
        }
        if (typeof result.token !== "string" || !result.token)
          throw new Error("Invalid login response");
        value = result.token;
        setNewPassword(null);
        setConfirmation("");
        setPassword("");
      }
      const snapshot = await loadAdminStatus((path, method, body) =>
        request(value, path, method, body)
      );
      setToken(value);
      setDraft("");
      setStatus(snapshot);
      setLastUpdated(new Date());
      setConnected(true);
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
      setRestartMode(null);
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
      if (current()) setError(errorMessage(reason));
      return false;
    } finally {
      if (current()) {
        actionLock.current = false;
        setBusy(false);
      }
    }
  }
  const languageSwitch = (
    <Button
      theme="borderless"
      className="language-switch"
      icon={connected ? undefined : <IconLanguage />}
      aria-label={t("Switch language")}
      htmlType="button"
      onClick={() => setLanguage(language === "zh-CN" ? "en-US" : "zh-CN")}
    >
      {zh ? (connected ? "EN" : "English") : "中文"}
    </Button>
  );
  const navItems = [
    { itemKey: "Overview", text: t("Overview"), icon: <IconHome /> },
    { itemKey: "Usage", text: t("Usage"), icon: <IconHistogram /> },
    { itemKey: "Operations", text: t("Operations"), icon: <IconShield /> },
    { itemKey: "Audit", text: t("Audit"), icon: <IconHistory /> },
    { itemKey: "Schedules", text: t("Schedules"), icon: <IconCalendar /> },
    { itemKey: "Skills", text: t("Skills"), icon: <IconLive /> },
    { itemKey: "MCP", text: t("MCP"), icon: <IconSetting /> },
    { itemKey: "App push", text: t("App push"), icon: <IconBell /> },
    { itemKey: "Connectors", text: t("Connectors"), icon: <IconLink /> },
  ];

  if (!connected) {
    return (
      <main className="login-shell">
        <section className="login-panel" aria-labelledby="login-title">
          <h1 id="login-title">
            <img src={thebeIcon} alt="" width="44" height="44" />
            {changingPassword ? (
              t("Set a new password")
            ) : (
              <>
                {zh ? "登录" : "Sign in to"} <span>Thebe</span>
              </>
            )}
          </h1>
          <p className="login-host">
            <IconServerStroked />
            {location.host}
          </p>
          <Card className="login-card">
            <form
              aria-labelledby="login-title"
              aria-busy={signingIn}
              onSubmit={(event) => void login(event)}
            >
              {changingPassword ? (
                <React.Fragment key="change">
                  <p className="login-help">
                    {t(
                      "Change the initial admin password to continue. Use at least 15 characters."
                    )}
                  </p>
                  <input
                    type="hidden"
                    autoComplete="username"
                    value={username}
                  />
                  <label className="field-label" htmlFor="new-password">
                    {t("New password")}
                  </label>
                  <Input
                    id="new-password"
                    mode="password"
                    autoComplete="new-password"
                    required
                    maxLength={512}
                    disabled={signingIn}
                    value={newPassword}
                    onChange={setNewPassword}
                  />
                  <label className="field-label" htmlFor="confirm-password">
                    {t("Confirm password")}
                  </label>
                  <Input
                    id="confirm-password"
                    mode="password"
                    autoComplete="new-password"
                    required
                    maxLength={512}
                    disabled={signingIn}
                    value={confirmation}
                    onChange={setConfirmation}
                  />
                </React.Fragment>
              ) : (
                <>
                  <RadioGroup
                    className="login-method"
                    type="button"
                    buttonSize="large"
                    name="login-method"
                    aria-label={t("Sign-in method")}
                    value={accountMode ? "account" : "key"}
                    disabled={signingIn}
                    onChange={({ target }) => {
                      setAccountMode(target.value === "account");
                      setDraft("");
                      setPassword("");
                      clearMessages();
                    }}
                  >
                    <Radio value="account">{t("Account")}</Radio>
                    <Radio value="key">{t("Access key")}</Radio>
                  </RadioGroup>
                  {accountMode ? (
                    <>
                      <label className="field-label" htmlFor="agent-username">
                        {t("Username")}
                      </label>
                      <Input
                        id="agent-username"
                        disabled={signingIn}
                        required
                        autoComplete="username"
                        maxLength={64}
                        value={username}
                        onChange={setUsername}
                      />
                      <label className="field-label" htmlFor="agent-password">
                        {t("Password")}
                      </label>
                      <Input
                        id="agent-password"
                        disabled={signingIn}
                        required
                        autoComplete="current-password"
                        mode="password"
                        maxLength={512}
                        value={password}
                        onChange={setPassword}
                      />
                    </>
                  ) : (
                    <>
                      <label className="field-label" htmlFor="core-token">
                        {t("Access key")}
                      </label>
                      <Input
                        id="core-token"
                        disabled={signingIn}
                        autoComplete="off"
                        mode="password"
                        value={draft}
                        onChange={setDraft}
                        required
                      />
                    </>
                  )}
                </>
              )}
              {location.protocol === "http:" &&
                !["localhost", "127.0.0.1", "[::1]"].includes(
                  location.hostname
                ) && (
                  <Banner
                    type="warning"
                    fullMode={false}
                    closeIcon={null}
                    description={t(
                      "HTTP sends credentials without encryption. Use HTTPS on shared networks."
                    )}
                  />
                )}
              {error && (
                <Banner
                  type="danger"
                  fullMode={false}
                  closeIcon={null}
                  description={<span role="alert">{error}</span>}
                />
              )}
              <Button
                className="login-submit"
                type="primary"
                theme="solid"
                htmlType="submit"
                loading={signingIn}
                disabled={
                  signingIn ||
                  (changingPassword && (!newPassword || !confirmation)) ||
                  (accountMode ? !username.trim() || !password : !draft.trim())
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
              ) : (
                <p className="login-help">
                  {accountMode ? (
                    <>
                      {t(
                        "For the initial admin password, open this file in the Thebe configuration directory."
                      )}
                      <code>web-initial-password</code>
                    </>
                  ) : (
                    t("Use a full-access key. It stays in this page session.")
                  )}
                </p>
              )}
            </form>
          </Card>
          {languageSwitch}
        </section>
      </main>
    );
  }

  return (
    <Layout className="admin-shell">
      <Layout.Sider className="admin-sider">
        <Nav
          className="admin-nav"
          selectedKeys={[section]}
          onSelect={({ itemKey }) => {
            const next = sectionKeys.find((key) => key === itemKey);
            if (next) navigate(next);
          }}
          items={navItems}
          header={{
            logo: <img className="brand-mark" src={thebeIcon} alt="" />,
            text: <span className="nav-brand">Thebe</span>,
          }}
          footer={{
            collapseButton: false,
          }}
        />
        <div className="sider-caption">
          <span aria-hidden="true" className="sider-caption-dot" />
          {t("Server administration")}
        </div>
      </Layout.Sider>
      <Layout className="admin-workspace">
        <Layout.Header className="topbar">
          <div className="topbar-context">
            <span className="topbar-overline">Thebe</span>
            <span aria-hidden="true" className="topbar-divider">
              /
            </span>
            <span>{t(section)}</span>
          </div>
          <div className="topbar-actions">
            <span className="last-updated">
              {t("Last updated")}:{" "}
              {lastUpdated
                ? lastUpdated.toLocaleTimeString(language)
                : t("Not refreshed yet")}
            </span>
            <Tag
              color={restartMode ? "orange" : "green"}
              size="small"
              className="connection-tag"
            >
              <span
                className={restartMode ? "status-dot paused" : "status-dot"}
              />{" "}
              {t(restartMode ? "Restarting" : "Connected")}
            </Tag>
            {languageSwitch}
            <Button
              theme="light"
              type="tertiary"
              loading={refreshing}
              disabled={busy}
              onClick={() => {
                clearMessages();
                void refresh();
              }}
            >
              {t("Refresh")}
            </Button>
            <Button
              theme="borderless"
              type="tertiary"
              onClick={() => {
                void request(token, "/v1/access/logout", "POST", {}).catch(
                  () => {}
                );
                resetSession();
              }}
            >
              {t("Sign out")}
            </Button>
          </div>
        </Layout.Header>
        <Layout.Content className="page-content">
          <div className="page-heading">
            <div>
              <p className="section-eyebrow">{t("Administration")}</p>
              <h1>{t(section)}</h1>
              <p className="page-description">
                {section === "Overview"
                  ? t("Monitor and manage connected services.")
                  : section === "Usage"
                    ? t("Chat and background work, grouped by UTC day.")
                    : t(
                        "Manage runtime configuration, scheduled tasks, and extensions."
                      )}
              </p>
            </div>
          </div>
          {restartMode && (
            <Banner
              type="warning"
              description={t(
                restartMode === "exit"
                  ? "Waiting for the host to restart Thebe. Refresh to reconnect."
                  : "Thebe is restarting. Refresh to reconnect."
              )}
            />
          )}
          {status?.version.quiesced === true && (
            <Banner
              type="warning"
              className="page-banner"
              description={maintenance}
            />
          )}
          {warning && (
            <Banner
              type="warning"
              className="page-banner"
              description={[warning, ...(status?.errors ?? [])].join(" ")}
              onClose={() => setWarning("")}
            />
          )}
          {error && (
            <Banner
              className="page-banner"
              fullMode={false}
              type="danger"
              title={t("Request failed")}
              description={error}
              onClose={() => setError("")}
            />
          )}
          {notice && (
            <Banner
              className="page-banner"
              fullMode={false}
              type="success"
              title={t("Operation complete")}
              description={notice}
              onClose={() => setNotice("")}
            />
          )}
          {!warning && status && status.errors.length > 0 && (
            <Banner
              className="page-banner"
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
          {!status && refreshing && <p>{t("Loading…")}</p>}
          {section === "Operations" && (
            <Operations
              key={lastUpdated?.getTime()}
              apiCall={apiCall}
              busy={busy || refreshing}
              action={action}
              quiesced={status?.version.quiesced === true}
            />
          )}
          {section === "Usage" && (
            <Usage apiCall={apiCall} updatedAt={lastUpdated} />
          )}
          {section === "Audit" && (
            <Audit key={lastUpdated?.getTime()} apiCall={apiCall} />
          )}
          {section === "Overview" && status && (
            <AgentAccess apiCall={apiCall} />
          )}
          {section === "Overview" && status && (
            <Overview
              restarting={!!restartMode}
              version={status.version}
              security={status.security}
              busy={busy}
              apiCall={apiCall}
              action={action}
              counts={{
                schedules: status.schedules?.filter(
                  (schedule) => schedule.enabled
                ).length,
                skills: status.skills?.filter((skill) => skill.enabled).length,
                servers: status.servers?.filter((server) => !server.disabled)
                  .length,
                devices: status.devices?.filter((device) => !device.revocation)
                  .length,
              }}
              onNavigate={navigate}
            />
          )}
          {section === "Schedules" && status?.schedules && (
            <Schedules
              schedules={status.schedules}
              apiCall={apiCall}
              action={action}
              busy={busy}
            />
          )}
          {section === "Skills" && status?.skills && (
            <Skills
              skills={status.skills}
              apiCall={apiCall}
              action={action}
              busy={busy}
            />
          )}
          {section === "MCP" && status?.servers && (
            <Mcp
              servers={status.servers}
              machineServices={status.machineServices}
              apiCall={apiCall}
              action={action}
              busy={busy}
            />
          )}
          {status &&
            ((section === "Schedules" && status.schedules === null) ||
              (section === "Skills" && status.skills === null) ||
              (section === "MCP" && status.servers === null)) && (
              <p>{t("Unavailable")}</p>
            )}
          {section === "App push" && status && (
            <Push
              devices={status.devices}
              pushIdentity={status.pushIdentity}
              apiCall={apiCall}
              action={action}
              busy={busy}
            />
          )}
          {section === "Connectors" && status && (
            <Connectors
              enabled={status.oauthEnabled}
              connections={status.connections}
              apiCall={apiCall}
              action={action}
              busy={busy}
            />
          )}
          <Layout.Footer className="admin-footer">
            <span>
              {t(
                "Administration actions are authenticated by the server. Keep this page on a trusted network."
              )}
            </span>
            <span>
              Thebe
              {status?.version.version
                ? ` · ${String(status.version.version)}`
                : ""}
            </span>
          </Layout.Footer>
        </Layout.Content>
      </Layout>
    </Layout>
  );
}

function Root() {
  return (
    <AdminLocaleProvider>
      <App />
    </AdminLocaleProvider>
  );
}

class ErrorBoundary extends React.Component<React.PropsWithChildren> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <main role="alert">
        <p>无法加载管理台 / Administration unavailable</p>
        <button onClick={() => location.reload()}>重新加载 / Reload</button>
      </main>
    ) : (
      this.props.children
    );
  }
}
createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <Root />
  </ErrorBoundary>
);

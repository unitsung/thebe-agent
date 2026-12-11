import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Banner,
  Button,
  Card,
  Input,
  Layout,
  Nav,
  Tag,
} from "@douyinfe/semi-ui-19";
import {
  IconBell,
  IconHistogram,
  IconHome,
  IconLive,
  IconSetting,
} from "@douyinfe/semi-icons";
import "@douyinfe/semi-ui-19/dist/css/semi.css";
import "./admin.css";
import { errorMessage, request } from "./shared/api.ts";
import { Connectors } from "./pages/Connectors.tsx";
import { Mcp } from "./pages/Mcp.tsx";
import { Overview } from "./pages/Overview.tsx";
import { Push } from "./pages/Push.tsx";
import { Schedules } from "./pages/Schedules.tsx";
import { Skills } from "./pages/Skills.tsx";
import { AdminLocaleProvider, useAdminLocale } from "./shared/locale.tsx";
import { loadAdminStatus, type AdminStatus } from "./shared/status.ts";
import type { AdminApi } from "./shared/types.ts";

type AdminSection =
  | "Overview"
  | "Schedules"
  | "Skills"
  | "MCP"
  | "App push"
  | "Connectors";
const sectionKeys: AdminSection[] = [
  "Overview",
  "Schedules",
  "Skills",
  "MCP",
  "App push",
  "Connectors",
];

function App() {
  const { language, setLanguage, t } = useAdminLocale();
  const [token, setToken] = useState("");
  const [draft, setDraft] = useState("");
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [section, setSection] = useState<AdminSection>("Overview");
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const actionLock = useRef(false);
  const generation = useRef(0);
  const refreshSequence = useRef(0);
  const apiCall: AdminApi = useCallback(
    (path, method, body) => request(token, path, method, body),
    [token]
  );

  async function refresh() {
    const requestedGeneration = generation.current;
    const sequence = ++refreshSequence.current;
    const isCurrent = () =>
      requestedGeneration === generation.current &&
      sequence === refreshSequence.current;
    setRefreshing(true);
    try {
      const snapshot = await loadAdminStatus(apiCall);
      if (!isCurrent()) return;
      setStatus(snapshot);
      setLastUpdated(new Date());
    } catch (reason) {
      if (isCurrent()) throw reason;
    } finally {
      if (isCurrent()) setRefreshing(false);
    }
  }

  useEffect(() => {
    if (!connected) return;
    const effectGeneration = generation.current;
    void refresh().catch((reason: unknown) => {
      if (generation.current !== effectGeneration) return;
      setConnected(false);
      setError(errorMessage(reason));
    });
  }, [connected]);

  async function login(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await request(draft.trim(), "/v1/health");
      setToken(draft.trim());
      setConnected(true);
      setDraft("");
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }

  async function action(
    run: () => Promise<unknown>,
    success: string,
    refreshAfter = true
  ): Promise<boolean> {
    if (actionLock.current) return false;
    actionLock.current = true;
    const actionGeneration = generation.current;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await run();
      if (generation.current !== actionGeneration) return false;
      setNotice(success);
      if (refreshAfter) await manualRefresh();
      return true;
    } catch (reason) {
      if (generation.current === actionGeneration)
        setError(errorMessage(reason));
      return false;
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  }

  function logout() {
    generation.current += 1;
    setToken("");
    setConnected(false);
    setStatus(null);
    setRefreshing(false);
    setLastUpdated(null);
    setError("");
    setNotice("");
  }

  async function manualRefresh() {
    const refreshGeneration = generation.current;
    setError("");
    try {
      await refresh();
    } catch (reason) {
      if (generation.current === refreshGeneration)
        setError(errorMessage(reason));
    }
  }

  const navItems = [
    { itemKey: "Overview", text: t("Overview"), icon: <IconHome /> },
    { itemKey: "Schedules", text: t("Schedules"), icon: <IconHistogram /> },
    { itemKey: "Skills", text: t("Skills"), icon: <IconLive /> },
    { itemKey: "MCP", text: t("MCP"), icon: <IconSetting /> },
    { itemKey: "App push", text: t("App push"), icon: <IconBell /> },
    { itemKey: "Connectors", text: t("Connectors"), icon: <IconSetting /> },
  ];

  if (!connected) {
    return (
      <main className="login-shell">
        <section className="login-brand">
          <div className="brand-mark">T</div>
          <p className="login-kicker">THEBE AGENT</p>
          <h1>{t("Core administration")}</h1>
          <p>{t("Core status and essential operations")}</p>
          <div className="login-rule" />
          <span>{t("Core administration only")}</span>
        </section>
        <Card className="login-card">
          <form onSubmit={(event) => void login(event)}>
            <div className="login-heading">
              <h2>{t("Administration")}</h2>
              <p>
                {t(
                  "Sign in with a full access Core token. The token stays in this page session."
                )}
              </p>
            </div>
            <label className="field-label" htmlFor="core-token">
              {t("Core token")}
            </label>
            <Input
              id="core-token"
              autoComplete="off"
              mode="password"
              value={draft}
              onChange={(value) => setDraft(value)}
              required
            />
            <Button
              className="login-submit"
              type="primary"
              theme="solid"
              htmlType="submit"
              block
            >
              {t("Sign in")}
            </Button>
            {error && (
              <Banner
                className="login-error"
                fullMode={false}
                type="danger"
                description={error}
              />
            )}
          </form>
        </Card>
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
            if (next) setSection(next);
          }}
          items={navItems}
          header={{
            logo: <span className="brand-mark brand-mark-small">T</span>,
            text: (
              <span className="nav-brand">
                Thebe <b>Agent</b>
              </span>
            ),
          }}
          footer={{
            collapseButton: false,
          }}
        />
        <div className="sider-caption">
          <span className="sider-caption-dot" />
          {t("Core administration only")}
        </div>
      </Layout.Sider>
      <Layout className="admin-workspace">
        <Layout.Header className="topbar">
          <div className="topbar-context">
            <span className="topbar-overline">THEBE AGENT</span>
            <span className="topbar-divider">/</span>
            <span>{t(section)}</span>
          </div>
          <div className="topbar-actions">
            <span className="last-updated">
              {t("Last updated")}:{" "}
              {lastUpdated
                ? lastUpdated.toLocaleTimeString(language)
                : t("Not refreshed yet")}
            </span>
            <Tag color="green" size="small" className="connection-tag">
              <span className="status-dot" /> {t("Connected")}
            </Tag>
            <Button
              theme="borderless"
              className="language-switch"
              onClick={() =>
                setLanguage(language === "zh-CN" ? "en-US" : "zh-CN")
              }
            >
              {language === "zh-CN" ? "EN" : "中文"}
            </Button>
            <Button
              theme="light"
              type="tertiary"
              loading={refreshing}
              onClick={() => void manualRefresh()}
            >
              {t("Refresh")}
            </Button>
            <Button theme="borderless" type="tertiary" onClick={logout}>
              {t("Sign out")}
            </Button>
          </div>
        </Layout.Header>
        <Layout.Content className="page-content">
          <div className="page-heading">
            <div>
              <p className="section-eyebrow">{t("Agent administration")}</p>
              <h1>{t(section)}</h1>
              <p className="page-description">
                {section === "Overview"
                  ? t(
                      "Monitor and manage the services connected to this Core instance."
                    )
                  : t(
                      "Manage runtime configuration, scheduled tasks, and extensions."
                    )}
              </p>
            </div>
          </div>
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
          {status && status.errors.length > 0 && (
            <Banner
              className="page-banner"
              fullMode={false}
              type="warning"
              title={t("Some Core data could not be loaded")}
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
          {section === "Overview" && status && (
            <Overview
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
              onNavigate={setSection}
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
              tools={status.tools}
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
              setError={setError}
            />
          )}
          <Layout.Footer className="admin-footer">
            <span>
              {t(
                "Administration actions are authenticated by Core. Keep this page on a trusted network."
              )}
            </span>
            <span>
              THEBE AGENT ·{" "}
              {status?.version.version
                ? String(status.version.version)
                : "Core"}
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

createRoot(document.getElementById("root")!).render(<Root />);

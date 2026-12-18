import { healthWarnings } from "../shared/types.ts";
import { Banner, Button, Card, Modal, Tag } from "@douyinfe/semi-ui-19";
import type { AdminAction, AdminApi, Json } from "../shared/types.ts";
import { useAdminLocale } from "../shared/locale.tsx";

export function Overview({
  version,
  restarting,
  security,
  busy,
  apiCall,
  action,
  counts,
  onNavigate,
}: {
  version: Json | null;
  restarting: boolean;
  security: Json | null;
  busy: boolean;
  apiCall: AdminApi;
  action: AdminAction;
  counts: {
    schedules: number | undefined;
    skills: number | undefined;
    servers: number | undefined;
    devices: number | undefined;
  };
  onNavigate: (section: "Schedules" | "Skills" | "MCP" | "App push") => void;
}) {
  const { t } = useAdminLocale();
  const oauthEnabled = Boolean(
    version?.capabilities &&
    Array.isArray(version.capabilities) &&
    version.capabilities.includes("mcp-oauth")
  );
  const warnings = healthWarnings(version, security, t);
  const paused = version?.quiesced === true;
  const toggleMaintenance = () => {
    const title = t(paused ? "End maintenance" : "Start maintenance");
    Modal.confirm({
      title,
      content: t(
        paused ? "Resume Core writes?" : "Pause Core writes before maintenance?"
      ),
      okText: title,
      cancelText: t("Cancel"),
      onOk: () =>
        action(
          () =>
            apiCall(
              paused ? "/v1/system/unquiesce" : "/v1/system/quiesce",
              "POST",
              {}
            ),
          t(paused ? "Writes resumed." : "Maintenance started.")
        ),
    });
  };
  const restart = () => {
    Modal.confirm({
      title: t("Restart Core"),
      content: t("Restart Core now? Active requests will drain first."),
      okText: t("Restart Core"),
      cancelText: t("Cancel"),
      okType: "danger",
      onOk: () =>
        action(() => apiCall("/v1/system/restart", "POST", {}), "", false),
    });
  };

  const metrics = [
    {
      label: t("Scheduled tasks"),
      value: counts.schedules,
      note: t("Enabled"),
    },
    { label: t("Enabled skills"), value: counts.skills, note: t("Enabled") },
    {
      label: t("Enabled MCP servers"),
      value: counts.servers,
      note: t("Enabled"),
    },
    {
      label: t("Paired App devices"),
      value: counts.devices,
      note: t("Active"),
    },
  ];
  const shortcuts = [
    { title: t("View schedules"), section: "Schedules" as const, icon: "01" },
    { title: t("Manage skills"), section: "Skills" as const, icon: "02" },
    { title: t("Check MCP services"), section: "MCP" as const, icon: "03" },
    {
      title: t("Pair an App device"),
      section: "App push" as const,
      icon: "04",
    },
  ];

  return (
    <>
      <div className="metric-grid">
        {metrics.map((metric, index) => (
          <Card
            key={metric.label}
            className={`metric-card metric-accent-${index}`}
          >
            <span className="metric-label">{metric.label}</span>
            <strong className="metric-value">{metric.value ?? "—"}</strong>
            <span className="metric-note">
              <span
                aria-hidden="true"
                className={
                  metric.value === undefined
                    ? "metric-dot unavailable"
                    : "metric-dot"
                }
              />
              {metric.value === undefined ? t("Unavailable") : metric.note}
            </span>
          </Card>
        ))}
      </div>

      <div className="overview-grid">
        <Card className="overview-runtime" title={t("Runtime")}>
          <div className="runtime-status-row">
            <div>
              <span className="runtime-version-label">{t("Core version")}</span>
              <strong className="runtime-version">
                {String(version?.version ?? "—")}
              </strong>
            </div>
            <Tag
              color={
                !version
                  ? "grey"
                  : restarting || version.quiesced
                    ? "orange"
                    : "green"
              }
            >
              <span
                aria-hidden="true"
                className={
                  !version
                    ? "status-dot unavailable"
                    : restarting || version.quiesced
                      ? "status-dot paused"
                      : "status-dot"
                }
              />
              {!version
                ? t("Unavailable")
                : restarting
                  ? t("Restarting")
                  : version.quiesced
                    ? t("Quiesced")
                    : t("Active")}
            </Tag>
          </div>
          <dl className="runtime-details">
            <div>
              <dt>{t("Runtime")}</dt>
              <dd>{String(version?.runtimeId ?? t("Unavailable"))}</dd>
            </div>
            <div>
              <dt>{t("OAuth connector")}</dt>
              <dd>
                <Tag color={oauthEnabled ? "green" : "grey"}>
                  {oauthEnabled ? t("Enabled") : t("Unavailable")}
                </Tag>
              </dd>
            </div>
          </dl>
          <div className="runtime-actions">
            <Button
              theme="light"
              disabled={busy || restarting}
              onClick={toggleMaintenance}
            >
              {t(paused ? "End maintenance" : "Start maintenance")}
            </Button>
            <Button
              type="danger"
              theme="light"
              disabled={busy || restarting}
              onClick={restart}
            >
              {t("Restart Core")}
            </Button>
          </div>
        </Card>

        <Card className="quick-card" title={t("Quick actions")}>
          <p className="card-description">
            {t("Review scheduled work, integrations, and device pairing.")}
          </p>
          <div className="quick-links">
            {shortcuts.map((shortcut) => (
              <button
                type="button"
                className="quick-link"
                key={shortcut.section}
                onClick={() => onNavigate(shortcut.section)}
              >
                <span className="quick-index">{shortcut.icon}</span>
                <span>{shortcut.title}</span>
                <span className="quick-arrow">↗</span>
              </button>
            ))}
          </div>
        </Card>
      </div>

      <Card className="diagnostic-card" title={t("Deployment diagnostics")}>
        <p className="card-description">
          {t("Values are returned by Core’s redacted security endpoint.")}
        </p>
        {warnings.length > 0 && (
          <Banner
            type="warning"
            description={
              <ul>
                {warnings.map((warning, i) => (
                  <li key={i}>{warning}</li>
                ))}
              </ul>
            }
          />
        )}
        <pre>
          {security ? JSON.stringify(security, null, 2) : t("Unavailable")}
        </pre>
      </Card>
    </>
  );
}

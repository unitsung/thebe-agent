import { healthWarnings } from "../shared/types.ts";
import {
  Banner,
  Button,
  Card,
  Modal,
  Tag,
  Typography,
  Space,
  Descriptions,
  Collapse,
  JsonViewer,
} from "@douyinfe/semi-ui-19";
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
        paused ? "Resume writes?" : "Pause writes before maintenance?"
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
      title: t("Restart Thebe"),
      content: t("Restart Thebe now? Active requests will drain first."),
      okText: t("Restart Thebe"),
      cancelText: t("Cancel"),
      okType: "danger",
      onOk: () =>
        action(() => apiCall("/v1/system/restart", "POST", {}), "", false),
    });
  };

  const metrics = [
    { label: t("Enabled schedules"), value: counts.schedules },
    { label: t("Enabled skills"), value: counts.skills },
    { label: t("Enabled MCP servers"), value: counts.servers },
    { label: t("Paired push devices"), value: counts.devices },
  ];
  const shortcuts = [
    { title: t("View schedules"), section: "Schedules" as const },
    { title: t("Manage skills"), section: "Skills" as const },
    { title: t("Check MCP services"), section: "MCP" as const },
    {
      title: t("Pair an App device"),
      section: "App push" as const,
    },
  ];

  return (
    <>
      <div className="metric-grid">
        {metrics.map(({ label, value }) => (
          <Card key={label}>
            <Typography.Text type="secondary">{label}</Typography.Text>
            <Typography.Title heading={3}>
              {value ?? t("Unavailable")}
            </Typography.Title>
          </Card>
        ))}
      </div>

      <div className="overview-grid">
        <Card title={t("Runtime")}>
          <Space wrap>
            <Typography.Text strong>
              {t("Thebe version")} {String(version?.version ?? "—")}
            </Typography.Text>
            <Tag
              color={
                !version
                  ? "grey"
                  : restarting || version.quiesced
                    ? "orange"
                    : "green"
              }
            >
              {!version
                ? t("Unavailable")
                : restarting
                  ? t("Restarting")
                  : version.quiesced
                    ? t("Quiesced")
                    : t("Active")}
            </Tag>
          </Space>
          <Descriptions
            data={[
              {
                key: t("Runtime"),
                value: String(version?.runtimeId ?? t("Unavailable")),
              },
              {
                key: t("OAuth connector"),
                value: (
                  <Tag color={oauthEnabled ? "green" : "grey"}>
                    {oauthEnabled ? t("Enabled") : t("Unavailable")}
                  </Tag>
                ),
              },
            ]}
          />
          <Space wrap>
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
              {t("Restart Thebe")}
            </Button>
          </Space>
        </Card>
        <Card title={t("Quick actions")}>
          <div className="quick-links">
            {shortcuts.map((shortcut) => (
              <Button
                theme="light"
                key={shortcut.section}
                onClick={() => onNavigate(shortcut.section)}
              >
                {shortcut.title}
              </Button>
            ))}
          </div>
        </Card>
      </div>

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
      <Collapse>
        <Collapse.Panel
          header={t("Deployment diagnostics")}
          itemKey="diagnostics"
        >
          {security ? (
            <JsonViewer
              value={JSON.stringify(security, null, 2)}
              width="100%"
              height={320}
              options={{ readOnly: true }}
            />
          ) : (
            t("Unavailable")
          )}
        </Collapse.Panel>
      </Collapse>
    </>
  );
}

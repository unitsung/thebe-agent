import { lazy, Suspense, useState, useEffect } from "react";
import {
  IconBell,
  IconCalendar,
  IconPuzzle,
  IconServer,
  IconSetting,
  IconRefresh,
  IconArrowRight,
} from "@douyinfe/semi-icons";
import { compactTokens, validReport } from "./usage/costs.ts";
import type { TokenUsageReport } from "../../../src/agent/observability/usage/types.ts";
import { healthWarnings } from "../shared/types.ts";
import {
  Avatar,
  Banner,
  Empty,
  Spin,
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

const TokenChart = lazy(() => import("./usage/TokenChart.tsx"));
export function Overview({
  updatedAt,
  version,
  restarting,
  security,
  busy,
  apiCall,
  action,
  counts,
  onNavigate,
}: {
  updatedAt: Date | null;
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
  onNavigate: (
    section: "Usage" | "Schedules" | "Skills" | "MCP" | "App push"
  ) => void;
}) {
  const { t } = useAdminLocale();
  const [report, setReport] = useState<TokenUsageReport | null>();
  useEffect(() => {
    let active = true;
    void apiCall("/v1/usage/tokens?days=7")
      .then((data) => {
        if (active) setReport(validReport(data, 7) ? data : null);
      })
      .catch(() => {
        if (active) setReport(null);
      });
    return () => {
      active = false;
    };
  }, [apiCall, updatedAt]);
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
    {
      label: "Enabled schedules",
      value: counts.schedules,
      color: "blue",
      icon: <IconCalendar size="large" />,
      section: "Schedules",
    },
    {
      label: "Enabled skills",
      value: counts.skills,
      color: "purple",
      icon: <IconPuzzle size="large" />,
      section: "Skills",
    },
    {
      label: "Enabled MCP servers",
      value: counts.servers,
      color: "cyan",
      icon: <IconServer size="large" />,
      section: "MCP",
    },
    {
      label: "Paired push devices",
      value: counts.devices,
      color: "orange",
      icon: <IconBell size="large" />,
      section: "App push",
    },
  ] as const;
  return (
    <>
      <div className="metric-grid">
        {metrics.map((m) => (
          <Card key={m.section} bodyStyle={{ padding: 0 }}>
            <Button
              type="tertiary"
              theme="borderless"
              onClick={() => onNavigate(m.section)}
            >
              <Avatar
                size="small"
                shape="circle"
                alt=""
                style={{
                  backgroundColor: `rgba(var(--semi-${m.color}-5), 0.12)`,
                  color: `rgb(var(--semi-${m.color}-6))`,
                }}
              >
                {m.icon}
              </Avatar>
              <span className="metric-label">
                {t(m.label)}
                <strong>{m.value ?? "—"}</strong>
              </span>
            </Button>
          </Card>
        ))}
      </div>
      <div className="overview-grid">
        <Card
          title={t("Daily usage") + " · " + t("Last 7 days")}
          headerExtraContent={
            <Button
              theme="borderless"
              icon={<IconArrowRight />}
              title={t("Usage")}
              aria-label={t("Usage")}
              onClick={() => onNavigate("Usage")}
            />
          }
        >
          {report === undefined ? (
            <Spin />
          ) : !report ? (
            <Empty description={t("Usage data is unavailable.")} />
          ) : !report.totals.runs ? (
            <Empty description={t("No usage recorded in this period.")} />
          ) : (
            <>
              <Typography.Title heading={4} title={String(report.totals.total)}>
                {compactTokens(report.totals.total)} tokens
              </Typography.Title>
              <Suspense fallback={<Spin />}>
                <TokenChart report={report} />
              </Suspense>
            </>
          )}
        </Card>
        <Card title={t("Token mix")}>
          {report?.totals.total ? (
            <>
              <Typography.Text type="secondary">
                {t("Metered runs")} · {report.totals.runs}
              </Typography.Text>
              <Suspense fallback={<Spin />}>
                <TokenChart report={report} mix />
              </Suspense>
            </>
          ) : report === undefined ? (
            <Spin />
          ) : (
            <Empty
              description={t(
                report ? "No usage recorded in this period." : "Unavailable"
              )}
            />
          )}
        </Card>
      </div>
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
            icon={<IconSetting />}
            onClick={toggleMaintenance}
          >
            {t(paused ? "End maintenance" : "Start maintenance")}
          </Button>
          <Button
            type="danger"
            theme="light"
            disabled={busy || restarting}
            icon={<IconRefresh />}
            onClick={restart}
          >
            {t("Restart Thebe")}
          </Button>
        </Space>
      </Card>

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

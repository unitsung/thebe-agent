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
import {
  compactTokens,
  validReport,
  estimated,
  dollars,
} from "./usage/costs.ts";
import type { AuditPage } from "./operations/Audit.tsx";
import { when } from "../shared/types.ts";
import type { TokenUsageReport } from "../../../src/agent/observability/usage/types.ts";
import { healthWarnings } from "../shared/types.ts";
import {
  Avatar,
  List,
  RadioGroup,
  Radio,
  Banner,
  Empty,
  Spin,
  Button,
  Card,
  Modal,
  Tag,
  Typography,
  Space,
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
    section: "Usage" | "Schedules" | "Skills" | "MCP" | "App push" | "Audit"
  ) => void;
}) {
  const { t, language } = useAdminLocale();
  const [audit, setAudit] = useState<AuditPage["entries"] | null>();
  const [trend, setTrend] = useState<"cost" | "runs">();
  const [report, setReport] = useState<TokenUsageReport | null>();
  const totals = report?.totals;
  const budget = report?.costBudget;
  const priced = !!totals && totals.runs > (totals.unpricedRuns ?? 0);
  const series = priced ? (trend ?? "cost") : "runs";
  useEffect(() => {
    let active = true;
    void apiCall("/v1/audit?limit=50")
      .then((data) => {
        if (active) setAudit(Array.isArray(data.entries) ? data.entries : null);
      })
      .catch(() => {
        if (active) setAudit(null);
      });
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
      icon: <IconCalendar size="extra-large" />,
      section: "Schedules",
    },
    {
      label: "Enabled skills",
      value: counts.skills,
      color: "purple",
      icon: <IconPuzzle size="extra-large" />,
      section: "Skills",
    },
    {
      label: "Enabled MCP servers",
      value: counts.servers,
      color: "cyan",
      icon: <IconServer size="extra-large" />,
      section: "MCP",
    },
    {
      label: "Paired push devices",
      value: counts.devices,
      color: "orange",
      icon: <IconBell size="extra-large" />,
      section: "App push",
    },
  ] as const;
  return (
    <>
      <Card bodyStyle={{ padding: 8 }}>
        <div className="metric-grid">
          {metrics.map((m) => (
            <Button
              key={m.section}
              type="tertiary"
              theme="borderless"
              onClick={() => onNavigate(m.section)}
            >
              <Avatar
                size="default"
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
          ))}
        </div>
      </Card>
      <div className="overview-grid">
        <Card
          title={t("Spending and runs") + " · " + t("Last 7 days")}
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
          {report && totals && budget ? (
            <>
              <div className="spend-summary">
                {[
                  [t("Estimated cost"), estimated(totals, language, t)],
                  [
                    t("Month to date") + " · UTC",
                    budget.unpricedRuns && !budget.estimatedUsd
                      ? t("Price unknown")
                      : dollars(budget.estimatedUsd, language) +
                        (budget.unpricedRuns ? " · " + t("Partial") : ""),
                  ],
                  [t("Metered runs"), totals.runs.toLocaleString(language)],
                ].map(([label, value]) => (
                  <Space vertical align="start" spacing={2} key={label}>
                    <Typography.Text size="small" type="secondary">
                      {label}
                    </Typography.Text>
                    <Typography.Title heading={5}>{value}</Typography.Title>
                  </Space>
                ))}
              </div>
              <Space wrap>
                <RadioGroup
                  type="button"
                  name="overview-trend"
                  aria-label={t("Spending and runs")}
                  value={series}
                  onChange={({ target }) =>
                    setTrend(target.value === "cost" ? "cost" : "runs")
                  }
                >
                  <Radio value="cost" disabled={!priced}>
                    {t("Estimated cost")}
                  </Radio>
                  <Radio value="runs">{t("Metered runs")}</Radio>
                </RadioGroup>
                {!!totals.unpricedRuns && (
                  <Button
                    size="small"
                    theme="borderless"
                    icon={<IconArrowRight />}
                    onClick={() => onNavigate("Usage")}
                  >
                    {t("Runs without verified prices")} · {totals.unpricedRuns}
                  </Button>
                )}
              </Space>
              {totals.runs ? (
                <Suspense fallback={<Spin />}>
                  <TokenChart report={report} trend={series} />
                </Suspense>
              ) : (
                <Empty description={t("No usage recorded in this period.")} />
              )}
            </>
          ) : report === undefined ? (
            <Spin />
          ) : (
            <Empty description={t("Usage data is unavailable.")} />
          )}
        </Card>
        <Card
          title={t("Recent audit")}
          headerExtraContent={
            <Button
              theme="borderless"
              icon={<IconArrowRight />}
              title={t("Audit")}
              aria-label={t("Audit")}
              onClick={() => onNavigate("Audit")}
            />
          }
        >
          {audit === undefined ? (
            <Spin />
          ) : !audit?.length ? (
            <Empty
              description={t(audit ? "No retained audit data" : "Unavailable")}
            />
          ) : (
            <>
              <Space wrap spacing="tight">
                <Typography.Text type="secondary" size="small">
                  {t("Latest records")} · {audit.length}
                </Typography.Text>
                {(["ok", "error", "denied"] as const).map((result) => (
                  <Tag
                    key={result}
                    color={
                      result === "ok"
                        ? "green"
                        : result === "error"
                          ? "red"
                          : "orange"
                    }
                  >
                    {t(result)}{" "}
                    {audit.filter((a) => a.result === result).length}
                  </Tag>
                ))}
              </Space>
              <List
                className="overview-events"
                size="small"
                dataSource={audit.slice(0, 5)}
                renderItem={(item: AuditPage["entries"][number]) => (
                  <List.Item key={item.id}>
                    <div className="event-text">
                      <Typography.Text strong ellipsis={{ showTooltip: true }}>
                        {item.method}
                      </Typography.Text>
                      <Typography.Text size="small" type="secondary">
                        {when(item.timestamp, language)}
                        {item.durationMs != null &&
                          " · " + item.durationMs + " ms"}
                      </Typography.Text>
                    </div>
                    {item.result && (
                      <Typography.Text
                        size="small"
                        type={
                          item.result === "ok"
                            ? "success"
                            : item.result === "error"
                              ? "danger"
                              : "warning"
                        }
                      >
                        {t(item.result)}
                      </Typography.Text>
                    )}
                  </List.Item>
                )}
              />
            </>
          )}
        </Card>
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
      <Card>
        <div className="runtime-summary">
          <Space vertical align="start" spacing="tight">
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
            <Space wrap spacing="tight">
              <Typography.Text type="secondary">
                {t("Runtime")} ·{" "}
                {String(version?.runtimeId ?? t("Unavailable"))}
              </Typography.Text>
              <Typography.Text type="tertiary">·</Typography.Text>
              <Typography.Text type="secondary">
                {t("OAuth connector")} ·{" "}
                {oauthEnabled ? t("Enabled") : t("Unavailable")}
              </Typography.Text>
            </Space>
          </Space>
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
        </div>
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

import React, { useCallback, useEffect, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Collapse,
  IconRefresh,
  Spin,
  Tag,
  Typography,
} from "../semi/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import type { AgentClient } from "../lib/agent-client.ts";

type DoctorTone = "good" | "notice" | "unknown";

type TagColorValue = React.ComponentProps<typeof Tag>["color"];

interface DoctorReport {
  text: string;
  tone: DoctorTone;
}

interface DoctorCheck {
  id: string;
  label: string;
  read: (client: AgentClient) => Promise<unknown>;
  report: (data: any) => DoctorReport;
}

interface DoctorResult {
  status: "fulfilled" | "rejected";
  value?: any;
  reason?: unknown;
  check: DoctorCheck;
}

const TONE_COLOR: Record<DoctorTone, TagColorValue> = {
  good: "green",
  notice: "amber",
  unknown: "grey",
};

const CAPABILITY_LABEL: Record<string, string> = {
  tickets: "工单任务",
  "main-session": "主会话",
  policy: "策略控制",
  decisions: "审批决策",
  notifications: "消息通知",
  skills: "技能系统",
  mcp: "MCP 扩展",
  im: "即时通讯",
  usage: "用量统计",
  push: "设备推送",
  files: "文件读写",
  devices: "设备管理",
  telemetry: "系统状态",
};

const checks: DoctorCheck[] = [
  {
    id: "health",
    label: "核心连接",
    read: (client) => client.health(),
    report: (data) => ({
      text: data.ok === true ? "在线" : "状态未知",
      tone: data.ok === true ? "good" : "unknown",
    }),
  },
  {
    id: "maintenance",
    label: "运行状态",
    read: (client) => client.systemStatus(),
    report: (data) => {
      if (typeof data.quiesced !== "boolean")
        return { text: "状态未知", tone: "unknown" };
      return data.quiesced
        ? { text: "维护中", tone: "notice" }
        : { text: "可用", tone: "good" };
    },
  },
  {
    id: "sandbox",
    label: "运行隔离",
    read: (client) => client.isolation(),
    report: (data) => {
      if (typeof data.sandbox?.enforced !== "boolean")
        return { text: "状态未知", tone: "unknown" };
      if (!data.sandbox.enforced) return { text: "未启用", tone: "notice" };
      return data.sandbox.verified
        ? { text: "已启用", tone: "good" }
        : { text: "运行时提供，未经校验", tone: "notice" };
    },
  },
];

export function Doctor({
  client,
  bodyProps,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
}): React.JSX.Element {
  const { t } = useI18n();
  const [results, setResults] = useState<DoctorResult[] | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    const response = await Promise.allSettled(
      checks.map((check) => check.read(client))
    );
    setResults(
      response.map((item, index) => ({ ...item, check: checks[index]! }))
    );
    setLoading(false);
  }, [client]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const health = results?.find(
    (item) => item.check.id === "health" && item.status === "fulfilled"
  )?.value;
  const isolation = results?.find(
    (item) => item.check.id === "sandbox" && item.status === "fulfilled"
  )?.value;
  const warnings: string[] = Array.isArray(isolation?.warnings)
    ? isolation.warnings.filter(
        (warning: unknown): warning is string => typeof warning === "string"
      )
    : [];
  const capabilities: string[] = Array.isArray(health?.capabilities)
    ? health.capabilities
        .filter(
          (capability: unknown): capability is string =>
            typeof capability === "string" && Boolean(capability.trim())
        )
        .map((capability: string) =>
          t(CAPABILITY_LABEL[capability] ?? capability)
        )
    : [];

  const hasDetails = Boolean(
    health?.runtimeId ||
    health?.version ||
    capabilities.length ||
    warnings.length ||
    isolation?.sandbox?.reason
  );

  return (
    <SemiSurface
      bodyProps={bodyProps}
      className="panel-scroll"
      aria-busy={loading}
    >
      <div className="panel-heading">
        <Typography.Title heading={4} component="h2" style={{ margin: 0 }}>
          {t("系统健康检查")}
        </Typography.Title>
        <Button
          theme="light"
          icon={<IconRefresh />}
          loading={loading}
          disabled={loading}
          onClick={refresh}
        >
          {t("刷新检查")}
        </Button>
      </div>
      <Spin spinning={loading && !results}>
        <Card bodyStyle={{ padding: "12px 16px" }}>
          <dl className="doctor-checks" aria-live="polite">
            {checks.map((check) => {
              const item = results?.find(
                (result) => result.check.id === check.id
              );
              const report: DoctorReport =
                item?.status === "fulfilled"
                  ? check.report(item.value)
                  : {
                      text: item ? t("无法读取") : t("检查中…"),
                      tone: "unknown",
                    };
              return (
                <div key={check.id} className="doctor-check-row">
                  <dt>{t(check.label)}</dt>
                  <dd>
                    <Tag
                      color={TONE_COLOR[report.tone] ?? "grey"}
                      type="light"
                      shape="circle"
                    >
                      {t(report.text)}
                    </Tag>
                  </dd>
                </div>
              );
            })}
          </dl>
        </Card>
      </Spin>
      {results?.some((item) => item.status === "rejected") ? (
        <div role="status">
          <Banner
            fullMode={false}
            bordered
            closeIcon={null}
            type="warning"
            description={t("部分状态暂时无法读取，请刷新检查。")}
          />
        </div>
      ) : null}
      {hasDetails ? (
        <Collapse>
          <Collapse.Panel header={t("运行详情")} itemKey="details">
            <div className="doctor-details-body">
              {typeof health?.runtimeId === "string" ? (
                <p>{t("运行时：{value}", { value: health.runtimeId })}</p>
              ) : null}
              {typeof health?.version === "string" ? (
                <p>{t("核心版本：{value}", { value: health.version })}</p>
              ) : null}
              {capabilities.length ? (
                <p>
                  {t("已启用能力：{value}", {
                    value: capabilities.join(t("、")),
                  })}
                </p>
              ) : null}
              {typeof isolation?.sandbox?.reason === "string" ? (
                <p>{isolation.sandbox.reason}</p>
              ) : null}
              {warnings.length ? (
                <ul>
                  {warnings.map((warning, index) => (
                    <li key={`${index}-${warning}`}>{warning}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          </Collapse.Panel>
        </Collapse>
      ) : null}
    </SemiSurface>
  );
}

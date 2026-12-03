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
} from "./semi/index.js";
import { SemiSurface } from "./semi/SemiSurface.jsx";

const TONE_COLOR = {
  good: "green",
  notice: "amber",
  unknown: "grey",
};

const checks = [
  {
    id: "health",
    label: "Agent 连接",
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
        : { text: "运行时提供，未经 Core 检查", tone: "notice" };
    },
  },
];

export function Doctor({ client, bodyProps, onCheckHealth }) {
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    const response = await Promise.allSettled(
      checks.map((check) => check.read(client))
    );
    setResults(
      response.map((item, index) => ({ ...item, check: checks[index] }))
    );
    setLoading(false);
  }, [client]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const health = results?.find(
    (item) => item.check.id === "health" && item.status === "fulfilled"
  )?.value;
  useEffect(() => {
    if (results) onCheckHealth(health);
  }, [health, onCheckHealth, results]);
  const isolation = results?.find(
    (item) => item.check.id === "sandbox" && item.status === "fulfilled"
  )?.value;
  const warnings = Array.isArray(isolation?.warnings)
    ? isolation.warnings.filter((warning) => typeof warning === "string")
    : [];
  const capabilities = Array.isArray(health?.capabilities)
    ? health.capabilities.filter(
        (capability) => typeof capability === "string" && capability.trim()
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
      className="doctor-surface"
      aria-busy={loading}
    >
      <div className="doctor-heading">
        <Typography.Title heading={4} component="h2" style={{ margin: 0 }}>
          连接检查
        </Typography.Title>
        <Button
          theme="light"
          icon={<IconRefresh />}
          loading={loading}
          disabled={loading}
          onClick={refresh}
        >
          刷新检查
        </Button>
      </div>
      <Spin spinning={loading && !results}>
        <Card bodyStyle={{ padding: "12px 16px" }}>
          <dl className="doctor-checks" aria-live="polite">
            {checks.map((check) => {
              const item = results?.find(
                (result) => result.check.id === check.id
              );
              const report =
                item?.status === "fulfilled"
                  ? check.report(item.value)
                  : { text: item ? "无法读取" : "检查中…", tone: "unknown" };
              return (
                <div key={check.id} className="doctor-check-row">
                  <dt>{check.label}</dt>
                  <dd>
                    <Tag
                      color={TONE_COLOR[report.tone] ?? "grey"}
                      type="light"
                      shape="circle"
                    >
                      {report.text}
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
            description="部分状态暂时无法读取，请刷新检查。"
          />
        </div>
      ) : null}
      {hasDetails ? (
        <Collapse>
          <Collapse.Panel header="技术详情" itemKey="details">
            <div className="doctor-details-body">
              {typeof health?.runtimeId === "string" ? (
                <p>运行时 {health.runtimeId}</p>
              ) : null}
              {typeof health?.version === "string" ? (
                <p>Agent 版本 {health.version}</p>
              ) : null}
              {capabilities.length ? (
                <p>已启用能力：{capabilities.join("、")}</p>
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

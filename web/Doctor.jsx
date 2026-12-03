import React, { useCallback, useEffect, useState } from "react";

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

  return (
    <div {...bodyProps} className="window-body doctor" aria-busy={loading}>
      <div className="doctor-heading">
        <h2>连接检查</h2>
        <button
          className="secondary"
          type="button"
          disabled={loading}
          onClick={refresh}
        >
          刷新检查
        </button>
      </div>
      <dl className="checks" aria-live="polite">
        {checks.map((check) => {
          const item = results?.find((result) => result.check.id === check.id);
          const report =
            item?.status === "fulfilled"
              ? check.report(item.value)
              : { text: item ? "无法读取" : "检查中…", tone: "unknown" };
          return (
            <div key={check.id}>
              <dt>{check.label}</dt>
              <dd data-tone={report.tone}>{report.text}</dd>
            </div>
          );
        })}
      </dl>
      {results?.some((item) => item.status === "rejected") ? (
        <p role="status" className="doctor-note">
          部分状态暂时无法读取，请刷新检查。
        </p>
      ) : null}
      {health?.runtimeId ||
      health?.version ||
      capabilities.length ||
      warnings.length ||
      isolation?.sandbox?.reason ? (
        <details className="doctor-details">
          <summary>技术详情</summary>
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
        </details>
      ) : null}
    </div>
  );
}

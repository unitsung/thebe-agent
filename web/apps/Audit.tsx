import React, { useEffect, useRef, useState } from "react";
import {
  Button,
  Descriptions,
  Empty,
  IconRefresh,
  IconSearch,
  Input,
  Select,
  SideSheet,
  Space,
  Table,
  Tag,
  Typography,
} from "../semi/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import { formatTimestamp } from "../settings/model.ts";
import { Feedback, useAction, useLoader } from "../settings/ui.tsx";
import type {
  AgentClient,
  AuditQuery,
  AuditResult,
} from "../lib/agent-client.ts";
import "../styles/audit.css";

type TagColorValue = React.ComponentProps<typeof Tag>["color"];

interface AuditRecord {
  id: string;
  timestamp: string;
  method: string;
  parameterHash: string;
  summary?: string;
  responseBytes: number;
  budgetConsumed: number;
  redactionFired: boolean;
  identity?: string;
  version?: string;
  source?: string;
  sessionId?: string;
  subjectId?: string;
  result?: AuditResult;
  durationMs?: number;
}

interface AuditPage {
  entries?: AuditRecord[];
  nextCursor?: string;
}

const RESULT_COLOR: Record<string, TagColorValue> = {
  ok: "green",
  error: "red",
  denied: "amber",
};

const RESULT_LABEL: Record<string, string> = {
  ok: "成功",
  error: "错误",
  denied: "已拒绝",
};

export function Audit({
  client,
  bodyProps,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
}): React.JSX.Element {
  const { t } = useI18n();
  const applied = useRef<AuditQuery>({ limit: 50 });
  const loader = useLoader<AuditPage>(() => client.listAudit(applied.current));
  const moreAction = useAction();
  const [entries, setEntries] = useState<AuditRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>();
  const [result, setResult] = useState<AuditResult | "">("");
  const [method, setMethod] = useState("");
  const [identity, setIdentity] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [selected, setSelected] = useState<AuditRecord | null>(null);

  useEffect(() => {
    if (loader.status !== "ready") return;
    setEntries(loader.data?.entries ?? []);
    setNextCursor(loader.data?.nextCursor);
    setSelected(null);
  }, [loader.data, loader.status]);

  function applyFilters() {
    applied.current = {
      limit: 50,
      result: result || undefined,
      method: method.trim() || undefined,
      identity: identity.trim() || undefined,
      sessionId: sessionId.trim() || undefined,
    };
    void loader.reload();
  }

  function resetFilters() {
    setResult("");
    setMethod("");
    setIdentity("");
    setSessionId("");
    applied.current = { limit: 50 };
    void loader.reload();
  }

  async function loadMore() {
    if (!nextCursor) return;
    const page = await moreAction.run(() =>
      client.listAudit({ ...applied.current, cursor: nextCursor })
    );
    if (!page.ok) return;
    setEntries((current) => [...current, ...(page.result.entries ?? [])]);
    setNextCursor(page.result.nextCursor);
  }

  function resultTag(value: AuditResult | undefined) {
    if (!value) return <span className="audit-muted">—</span>;
    return (
      <Tag size="small" type="light" color={RESULT_COLOR[value] ?? "grey"}>
        {t(RESULT_LABEL[value] ?? value)}
      </Tag>
    );
  }

  const columns = [
    {
      title: t("时间"),
      dataIndex: "timestamp",
      width: 150,
      render: (value: string) => (
        <span className="audit-time">{formatTimestamp(value)}</span>
      ),
    },
    {
      title: t("方法"),
      dataIndex: "method",
      render: (value: string) => (
        <Typography.Text strong className="audit-method">
          {value}
        </Typography.Text>
      ),
    },
    {
      title: t("结果"),
      dataIndex: "result",
      width: 96,
      render: (value: AuditResult | undefined) => resultTag(value),
    },
    {
      title: t("身份"),
      dataIndex: "identity",
      width: 150,
      render: (value: string | undefined) =>
        value ? (
          <span className="audit-identity">{value}</span>
        ) : (
          <span className="audit-muted">—</span>
        ),
    },
    {
      title: t("耗时"),
      dataIndex: "durationMs",
      width: 96,
      align: "right" as const,
      render: (value: number | undefined) =>
        typeof value === "number" ? (
          <span className="audit-duration">{value} ms</span>
        ) : (
          <span className="audit-muted">—</span>
        ),
    },
  ];

  const detailData = selected
    ? [
        { key: t("时间"), value: formatTimestamp(selected.timestamp) },
        {
          key: t("方法"),
          value: <Typography.Text code>{selected.method}</Typography.Text>,
        },
        { key: t("结果"), value: resultTag(selected.result) },
        { key: t("身份"), value: selected.identity || "—" },
        { key: t("来源"), value: selected.source || "—" },
        { key: t("会话 ID"), value: selected.sessionId || "—" },
        { key: t("对象 ID"), value: selected.subjectId || "—" },
        {
          key: t("耗时"),
          value:
            typeof selected.durationMs === "number"
              ? `${selected.durationMs} ms`
              : "—",
        },
        { key: t("响应字节"), value: selected.responseBytes },
        { key: t("Token 消耗"), value: selected.budgetConsumed },
        {
          key: t("已脱敏"),
          value: selected.redactionFired ? t("是") : t("否"),
        },
        {
          key: t("参数哈希"),
          value: (
            <Typography.Text code copyable className="audit-hash">
              {selected.parameterHash}
            </Typography.Text>
          ),
        },
      ]
    : [];

  return (
    <SemiSurface bodyProps={bodyProps} className="panel-scroll audit-app">
      <div className="panel-heading">
        <div className="audit-heading-copy">
          <Typography.Title heading={4} component="h2">
            {t("审计日志")}
          </Typography.Title>
          <Typography.Text type="tertiary" size="small">
            {t("审查工具调用、权限决策与系统安全审计记录")}
          </Typography.Text>
        </div>
        <Button
          icon={<IconRefresh />}
          loading={loader.status === "loading"}
          onClick={() => void loader.reload()}
        >
          {t("刷新")}
        </Button>
      </div>

      <Feedback message={moreAction.message} error={moreAction.error} />

      <div className="audit-toolbar">
        <Select
          className="audit-filter-result"
          value={result || undefined}
          placeholder={t("全部结果")}
          optionList={[
            { value: "ok", label: t("成功") },
            { value: "error", label: t("错误") },
            { value: "denied", label: t("拒绝") },
          ]}
          onChange={(next) => setResult(String(next) as AuditResult | "")}
        />
        <Input
          className="audit-filter-method"
          prefix={<IconSearch size="small" />}
          value={method}
          placeholder={t("方法，例如 /v1/tickets")}
          onChange={setMethod}
          onEnterPress={applyFilters}
        />
        <Input
          className="audit-filter-identity"
          value={identity}
          placeholder={t("身份")}
          onChange={setIdentity}
          onEnterPress={applyFilters}
        />
        <Input
          className="audit-filter-session"
          value={sessionId}
          placeholder={t("会话 ID")}
          onChange={setSessionId}
          onEnterPress={applyFilters}
        />
        <Space spacing={8}>
          <Button theme="solid" type="primary" onClick={applyFilters}>
            {t("筛选")}
          </Button>
          <Button onClick={resetFilters}>{t("重置")}</Button>
        </Space>
      </div>

      <Table
        className="audit-table"
        columns={columns}
        dataSource={entries}
        rowKey="id"
        size="small"
        pagination={false}
        loading={loader.status === "loading"}
        empty={
          <Empty
            style={{ padding: "36px 0" }}
            description={t("没有匹配的审计记录。")}
          />
        }
        onRow={(record: AuditRecord) => ({
          onClick: () => setSelected(record),
        })}
      />

      {nextCursor ? (
        <div className="audit-more">
          <Button loading={moreAction.busy} onClick={() => void loadMore()}>
            {t("加载更多")}
          </Button>
        </div>
      ) : null}

      <SideSheet
        visible={Boolean(selected)}
        onCancel={() => setSelected(null)}
        title={t("记录详情")}
        width={440}
        placement="right"
        closeOnEsc
      >
        {selected ? (
          <div className="audit-detail">
            <Descriptions
              data={detailData}
              column={1}
              size="small"
              align="left"
            />
            {selected.summary ? (
              <div className="audit-detail-block">
                <Typography.Text strong>{t("摘要")}</Typography.Text>
                <pre className="audit-detail-pre">{selected.summary}</pre>
              </div>
            ) : null}
          </div>
        ) : null}
      </SideSheet>
    </SemiSurface>
  );
}

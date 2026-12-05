import React, { useEffect, useRef, useState } from "react";
import {
  Button,
  Empty,
  Input,
  Select,
  Tag,
  Typography,
} from "../semi/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import { formatTimestamp } from "../settings/model.ts";
import { Feedback, Section, useAction, useLoader } from "../settings/ui.tsx";
import type {
  AgentClient,
  AuditQuery,
  AuditResult,
} from "../lib/agent-client.ts";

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

  async function loadMore() {
    if (!nextCursor) return;
    const page = await moreAction.run(() =>
      client.listAudit({ ...applied.current, cursor: nextCursor })
    );
    if (!page.ok) return;
    setEntries((current) => [...current, ...(page.result.entries ?? [])]);
    setNextCursor(page.result.nextCursor);
  }

  return (
    <SemiSurface bodyProps={bodyProps} className="panel-scroll">
      <div className="panel-heading">
        <Typography.Title heading={4} component="h2">
          {t("审计日志")}
        </Typography.Title>
        <Button
          loading={loader.status === "loading"}
          onClick={() => void loader.reload()}
        >
          {t("刷新")}
        </Button>
      </div>
      <Feedback message={moreAction.message} error={moreAction.error} />
      <Section title={t("筛选")}>
        <div className="st-actions">
          <Select
            style={{ width: 140 }}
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
            style={{ width: 180 }}
            value={method}
            placeholder={t("方法，例如 /v1/tickets")}
            onChange={setMethod}
          />
          <Input
            style={{ width: 160 }}
            value={identity}
            placeholder={t("身份")}
            onChange={setIdentity}
          />
          <Input
            style={{ width: 200 }}
            value={sessionId}
            placeholder={t("会话 ID")}
            onChange={setSessionId}
          />
          <Button theme="solid" type="primary" onClick={applyFilters}>
            {t("应用")}
          </Button>
          <Button
            onClick={() => {
              setResult("");
              setMethod("");
              setIdentity("");
              setSessionId("");
              applied.current = { limit: 50 };
              void loader.reload();
            }}
          >
            {t("清除筛选")}
          </Button>
        </div>
      </Section>
      <Section title={t("记录")}>
        {entries.length ? (
          <>
            <ul className="worker-log">
              {entries.map((record) => (
                <li key={record.id}>
                  <Button
                    theme={selected?.id === record.id ? "light" : "borderless"}
                    onClick={() => setSelected(record)}
                  >
                    {formatTimestamp(record.timestamp)} · {record.method}
                  </Button>
                  {record.result ? (
                    <Tag
                      size="small"
                      type="light"
                      color={RESULT_COLOR[record.result] ?? "grey"}
                    >
                      {t(RESULT_LABEL[record.result] ?? record.result)}
                    </Tag>
                  ) : null}
                  {record.identity ? (
                    <Typography.Text type="tertiary" size="small">
                      {record.identity}
                    </Typography.Text>
                  ) : null}
                  {record.summary ? (
                    <p className="worker-text">{record.summary}</p>
                  ) : null}
                </li>
              ))}
            </ul>
            {nextCursor ? (
              <Button loading={moreAction.busy} onClick={() => void loadMore()}>
                {t("加载更多")}
              </Button>
            ) : null}
          </>
        ) : (
          <Empty description={t("没有匹配的审计记录。")} />
        )}
      </Section>
      {selected ? (
        <Section title={t("记录详情")}>
          <dl className="st-facts">
            <dt>{t("时间")}</dt>
            <dd>{formatTimestamp(selected.timestamp)}</dd>
            <dt>{t("方法")}</dt>
            <dd>{selected.method}</dd>
            <dt>{t("结果")}</dt>
            <dd>
              {selected.result
                ? t(RESULT_LABEL[selected.result] ?? selected.result)
                : "—"}
            </dd>
            <dt>{t("身份")}</dt>
            <dd>{selected.identity || "—"}</dd>
            <dt>{t("来源")}</dt>
            <dd>{selected.source || "—"}</dd>
            <dt>{t("会话 ID")}</dt>
            <dd>{selected.sessionId || "—"}</dd>
            <dt>{t("对象 ID")}</dt>
            <dd>{selected.subjectId || "—"}</dd>
            <dt>{t("耗时")}</dt>
            <dd>
              {typeof selected.durationMs === "number"
                ? `${selected.durationMs} ms`
                : "—"}
            </dd>
            <dt>{t("响应字节")}</dt>
            <dd>{selected.responseBytes}</dd>
            <dt>{t("Token 消耗")}</dt>
            <dd>{selected.budgetConsumed}</dd>
            <dt>{t("已脱敏")}</dt>
            <dd>{selected.redactionFired ? t("是") : t("否")}</dd>
            <dt>{t("参数哈希")}</dt>
            <dd>
              <Typography.Text code copyable>
                {selected.parameterHash}
              </Typography.Text>
            </dd>
          </dl>
        </Section>
      ) : null}
    </SemiSurface>
  );
}

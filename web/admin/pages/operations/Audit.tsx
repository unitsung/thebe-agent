import { useEffect, useMemo, useState } from "react";
import {
  Banner,
  Button,
  Input,
  List,
  Select,
  Tabs,
  Spin,
  Table,
  Empty,
  SideSheet,
  Descriptions,
  Typography,
  Tag,
} from "@douyinfe/semi-ui-19";
import {
  IconSearch,
  IconClose,
  IconRefresh,
  IconDownload,
} from "@douyinfe/semi-icons";
import type { AuditPage } from "./audit-export.ts";
import type { AgentArtifact } from "../../../../src/agent/activity/artifacts/types.ts";
import { PageActions, PageAction } from "../../shell/PageActions.tsx";
import { CursorPager, setPageSize, usePageSize } from "../../shared/Pager.tsx";
import { saveBlob } from "../../shared/download.ts";
import type { AdminApi } from "../../shared/types.ts";
import { when } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { AdminApiError } from "../../shared/api.ts";
import {
  auditRecords,
  auditCsv,
  blankFilters,
  logPath,
  operationRecords,
  receiptCsv,
} from "./audit-export.ts";
import { useCompactTable } from "../../shared/useCompactTable.ts";
import "./audit.css";
import { ReceiptDetails } from "./ReceiptDetails.tsx";
import { formatDay } from "../../shared/format.ts";
export type { AuditPage };

export function AuditDetails({
  entry,
}: {
  entry: AuditPage["entries"][number];
}) {
  const { language, t } = useAdminLocale();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        className="audit-method"
        theme="borderless"
        size="small"
        title={entry.method}
        aria-label={t("Details") + " · " + entry.method}
        onClick={() => setOpen(true)}
      >
        {entry.method}
      </Button>
      {open && (
        <SideSheet
          title={t("Audit") + " · " + t("Details")}
          visible
          closeOnEsc
          width="min(490px,100vw)"
          onCancel={() => setOpen(false)}
        >
          <Descriptions
            align="left"
            data={[
              { key: t("Method"), value: entry.method },
              { key: t("Time"), value: when(entry.timestamp, language) },
              { key: t("Result"), value: t(entry.result ?? "—") },
              {
                key: t("Duration"),
                value:
                  entry.durationMs == null ? "—" : entry.durationMs + " ms",
              },
              { key: t("Identity"), value: entry.identity ?? "—" },
              { key: t("Event source"), value: entry.source ?? "—" },
              {
                key: t("Response size"),
                value:
                  entry.responseBytes == null
                    ? "—"
                    : entry.responseBytes.toLocaleString(language) + " B",
              },
              {
                key: t("Redaction applied"),
                value:
                  entry.redactionFired == null
                    ? "—"
                    : t(entry.redactionFired ? "Yes" : "No"),
              },
              { key: t("Session ID"), value: entry.sessionId ?? "—" },
              {
                key: language === "zh-CN" ? "对象 ID" : "Subject ID",
                value: entry.subjectId ?? "—",
              },
              {
                key: language === "zh-CN" ? "参数哈希" : "Parameter hash",
                value: entry.parameterHash ? (
                  <Typography.Text copyable code>
                    {entry.parameterHash}
                  </Typography.Text>
                ) : (
                  "—"
                ),
              },
              {
                key: language === "zh-CN" ? "消耗额度" : "Budget consumed",
                value: entry.budgetConsumed ?? "—",
              },
              {
                key: t("Event ID"),
                value: <Typography.Text copyable>{entry.id}</Typography.Text>,
              },
              { key: t("Summary"), value: entry.summary ?? "—" },
            ]}
            style={{ overflowWrap: "anywhere" }}
          />
        </SideSheet>
      )}
    </>
  );
}

export function Audit({ apiCall }: { apiCall: AdminApi }) {
  const { language } = useAdminLocale();
  const [receipts, setReceipts] = useState(false);
  return (
    <section className="page-panel">
      <Tabs
        type="line"
        activeKey={receipts ? "receipts" : "audit"}
        onChange={(key) => setReceipts(key === "receipts")}
        tabList={[
          {
            itemKey: "audit",
            tab: language === "zh-CN" ? "审计记录" : "Audit events",
          },
          {
            itemKey: "receipts",
            tab: language === "zh-CN" ? "操作回执" : "Operation receipts",
          },
        ]}
      />
      <LogView key={String(receipts)} apiCall={apiCall} receipts={receipts} />
    </section>
  );
}

function LogView({
  apiCall,
  receipts,
}: {
  apiCall: AdminApi;
  receipts: boolean;
}) {
  const { language, t } = useAdminLocale();
  const zh = language === "zh-CN";
  const compact = useCompactTable(740);
  const [draft, edit] = useState(blankFilters);
  const [filters, apply] = useState(blankFilters);
  const [cursors, setCursors] = useState<string[]>([]);
  const [offset, setOffset] = useState(0);
  const size = usePageSize();
  const query = useMemo(
    () => ({ apiCall, filters, cursors, receipts, size }),
    [apiCall, filters, cursors, receipts, size]
  );
  const [response, setResponse] = useState<{
    query: typeof query;
    page?: AuditPage;
    artifacts?: AgentArtifact[];
    error?: "permission" | "failed";
  }>();
  useEffect(() => {
    let current = true;
    void apiCall(logPath(filters, receipts, cursors.at(-1), size))
      .then((data) => {
        if (!current) return;
        setResponse(
          receipts
            ? { query, artifacts: operationRecords(data, filters) }
            : { query, page: auditRecords(data, cursors, filters, size) }
        );
      })
      .catch((error) => {
        if (current)
          setResponse({
            query,
            error:
              error instanceof AdminApiError &&
              [401, 403].includes(error.status)
                ? "permission"
                : "failed",
          });
      });
    return () => {
      current = false;
    };
  }, [query, apiCall, cursors, receipts, filters, size]);
  const result = response?.query === query ? response : undefined;
  const page = result?.page;
  const start = offset * size;
  const rows = result?.artifacts?.slice(start, start + size);
  const count = rows?.length ?? page?.entries.length ?? 0;
  const index = receipts ? offset : cursors.length;
  const next = receipts
    ? (result?.artifacts?.length ?? 0) > start + size
    : !!page?.nextCursor;
  const dirty = Object.keys(blankFilters).some(
    (key) =>
      draft[key as keyof typeof draft] !== filters[key as keyof typeof draft]
  );
  function load(values: typeof draft) {
    apply(values);
    setCursors([]);
    setOffset(0);
  }
  function download() {
    if (!count || dirty) return;
    const value = rows ? receiptCsv(rows) : auditCsv(page!.entries);
    const name =
      (receipts ? "operation-receipts" : "audit") +
      "-" +
      formatDay(new Date()) +
      "-" +
      (index + 1) +
      ".csv";
    saveBlob(name, new Blob([value], { type: "text/csv;charset=utf-8" }));
  }
  const field = (
    key: "identity" | "method" | "sessionId" | "runId",
    label: string
  ) => (
    <Input
      style={{ flex: "1 1 106px", minWidth: 0 }}
      value={draft[key]}
      aria-label={label}
      placeholder={label}
      showClear
      onChange={(value) => edit({ ...draft, [key]: value })}
    />
  );
  const reset = zh ? "清空筛选" : "Reset filters";
  const csvLabel = zh ? "导出本页元数据 CSV" : "Export page metadata as CSV";
  const time = (value: string) => when(value, language);
  return (
    <>
      <PageActions>
        <PageAction
          id="audit-refresh"
          label={t("Refresh")}
          icon={<IconRefresh />}
          loading={!result}
          onClick={() => load(filters)}
        />
        <PageAction
          id="audit-export"
          label={csvLabel}
          icon={<IconDownload />}
          disabled={!count || dirty}
          onClick={download}
        />
      </PageActions>
      <form
        className={receipts ? "row-actions" : "row-actions audit-query"}
        onSubmit={(event) => {
          event.preventDefault();
          load(draft);
        }}
      >
        {!receipts && (
          <Select
            style={{ flex: "1 1 106px", minWidth: 0, width: "100%" }}
            value={draft.result}
            aria-label={t("Result")}
            onChange={(value) => edit({ ...draft, result: String(value) })}
            optionList={[
              { label: t("All statuses"), value: "" },
              ...["ok", "error", "denied"].map((value) => ({
                label: t(value),
                value,
              })),
            ]}
          />
        )}
        {!receipts && field("method", t("Method"))}
        {!receipts && field("identity", t("Identity"))}
        {field("sessionId", t("Session ID"))}
        {receipts && field("runId", zh ? "运行 ID" : "Run ID")}
        <div className="audit-query-actions">
          <Button
            htmlType="submit"
            id="audit-apply"
            theme="solid"
            aria-label={t("Filter")}
            title={t("Filter")}
            icon={<IconSearch />}
          />
          <Button
            htmlType="button"
            theme="borderless"
            aria-label={reset}
            title={reset}
            icon={<IconClose />}
            onClick={() => {
              edit(blankFilters);
              load(blankFilters);
            }}
          />
        </div>
      </form>
      <Typography.Text size="small" type="secondary">
        {dirty
          ? zh
            ? "应用筛选后可导出本页。"
            : "Apply filters before exporting this page."
          : receipts
            ? zh
              ? "按 ID 精确匹配，最多显示最近 100 份已保存的回执。"
              : "Exact IDs. Up to the latest 100 stored receipts."
            : zh
              ? "精确匹配。时间按本地时区显示和导出。"
              : "Exact matches. Times are shown and exported in local time."}
      </Typography.Text>
      {!result ? (
        <Spin />
      ) : result.error ? (
        <Banner
          type="danger"
          closeIcon={null}
          description={
            result.error === "permission"
              ? zh
                ? "没有读取这些记录的权限。"
                : "Permission to read these records is required."
              : zh
                ? "未能读取记录，请刷新重试。"
                : "Records unavailable. Refresh to try again."
          }
        />
      ) : (
        <>
          {!count ? (
            <Empty description={t("No matching items")} />
          ) : compact ? (
            <List className="audit-list">
              {rows
                ? rows.map((entry) => (
                    <List.Item
                      key={entry.artifactId}
                      main={
                        <div>
                          <ReceiptDetails entry={entry} apiCall={apiCall} />
                          <div>
                            <Typography.Text type="tertiary" size="small">
                              {time(entry.createdAt)}
                            </Typography.Text>
                          </div>
                        </div>
                      }
                      extra={entry.resource?.kind}
                    />
                  ))
                : page?.entries.map((entry) => (
                    <List.Item
                      key={entry.id}
                      main={
                        <div>
                          <AuditDetails entry={entry} />
                          <div>
                            <Typography.Text type="tertiary" size="small">
                              {time(entry.timestamp)}
                            </Typography.Text>
                          </div>
                        </div>
                      }
                      extra={
                        entry.result && (
                          <Tag
                            color={
                              entry.result === "ok"
                                ? "green"
                                : entry.result === "error"
                                  ? "red"
                                  : "orange"
                            }
                          >
                            {t(entry.result)}
                          </Tag>
                        )
                      }
                    />
                  ))}
            </List>
          ) : (
            <div className="table-wrap">
              {rows ? (
                <Table
                  rowKey="artifactId"
                  size="small"
                  pagination={false}
                  scroll={{ x: "max(100%, 680px)" }}
                  dataSource={rows}
                  columns={[
                    { title: t("Time"), dataIndex: "createdAt", render: time },
                    {
                      title: zh ? "操作" : "Operation",
                      dataIndex: "title",
                      render: (_, entry) => (
                        <ReceiptDetails entry={entry} apiCall={apiCall} />
                      ),
                    },
                    {
                      title: zh ? "资源" : "Resource",
                      render: (_, entry) => entry.resource?.kind ?? "—",
                    },
                    {
                      title: t("Session ID"),
                      dataIndex: "sessionId",
                      render: (value?: string) => value ?? "—",
                    },
                    {
                      title: zh ? "运行 ID" : "Run ID",
                      dataIndex: "runId",
                      render: (value?: string) => value ?? "—",
                    },
                  ]}
                />
              ) : (
                <Table
                  rowKey="id"
                  size="small"
                  pagination={false}
                  scroll={{ x: "max(100%, 680px)" }}
                  dataSource={page?.entries}
                  columns={[
                    { title: t("Time"), dataIndex: "timestamp", render: time },
                    {
                      title: t("Method"),
                      dataIndex: "method",
                      render: (_, entry) => <AuditDetails entry={entry} />,
                    },
                    {
                      title: t("Result"),
                      dataIndex: "result",
                      render: (value?: string) =>
                        value ? (
                          <Tag
                            color={
                              value === "ok"
                                ? "green"
                                : value === "error"
                                  ? "red"
                                  : "orange"
                            }
                          >
                            {t(value)}
                          </Tag>
                        ) : (
                          "—"
                        ),
                    },
                    {
                      title: t("Identity"),
                      dataIndex: "identity",
                      render: (value?: string) => value ?? "—",
                    },
                    {
                      title: t("Event source"),
                      dataIndex: "source",
                      render: (value?: string) => value ?? "—",
                    },
                    {
                      title: t("Duration"),
                      dataIndex: "durationMs",
                      render: (value?: number) =>
                        value == null ? "—" : value + " ms",
                    },
                  ]}
                />
              )}
            </div>
          )}
          {(!!index || !!count) && (
            <CursorPager
              pageSize={size}
              onSizeChange={(next) => {
                setPageSize(next);
                setCursors([]);
                setOffset(0);
              }}
              label={
                zh
                  ? "第 " + (index + 1) + " 页 · " + count + " 条"
                  : "Page " + (index + 1) + " · " + count + " records"
              }
              onPrevious={
                !index || dirty
                  ? undefined
                  : () =>
                      receipts
                        ? setOffset(offset - 1)
                        : setCursors(cursors.slice(0, -1))
              }
              onNext={
                !next || dirty
                  ? undefined
                  : () => {
                      if (receipts) setOffset(offset + 1);
                      else if (page?.nextCursor)
                        setCursors([...cursors, page.nextCursor]);
                    }
              }
            />
          )}
        </>
      )}
    </>
  );
}

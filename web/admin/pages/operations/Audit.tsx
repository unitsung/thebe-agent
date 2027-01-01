import { useEffect, useState } from "react";
import { Banner, Button, Card, Form, Table, Empty } from "@douyinfe/semi-ui-19";
export type AuditPage = {
  entries: Array<{
    id: string;
    timestamp: string;
    identity?: string;
    method: string;
    result?: string;
    summary?: string;
    durationMs?: number;
  }>;
  nextCursor?: string;
};
import type { AdminApi } from "../../shared/types.ts";
import { when } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { errorMessage } from "../../shared/api.ts";
import { auditPath } from "./operations-input.ts";

export function Audit({ apiCall }: { apiCall: AdminApi }) {
  const { language, t } = useAdminLocale();
  const [filters, setFilters] = useState({
    identity: "",
    method: "",
    result: "",
  });
  const [cursors, setCursors] = useState<string[]>([]);
  const [page, setPage] = useState<AuditPage>();
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    setPage(undefined);
    setError("");
    void apiCall(auditPath(filters, cursors.at(-1)))
      .then((result) => {
        if (!current) return;
        if (!Array.isArray(result.entries)) throw new Error(t("Unavailable"));
        setPage({
          entries: result.entries,
          nextCursor:
            typeof result.nextCursor === "string"
              ? result.nextCursor
              : undefined,
        });
      })
      .catch((reason) => {
        if (current) setError(errorMessage(reason));
      });
    return () => {
      current = false;
    };
  }, [apiCall, filters, cursors, t]);
  return (
    <>
      <Card>
        <Form<typeof filters>
          className="audit-filters"
          initValues={filters}
          onSubmit={(values) => {
            setCursors([]);
            setFilters({
              identity: values.identity ?? "",
              method: values.method ?? "",
              result: values.result ?? "",
            });
          }}
        >
          <Form.Input field="identity" label={t("Identity")} />
          <Form.Input field="method" label={t("Method")} />
          <Form.Select
            field="result"
            label={t("Result")}
            optionList={[
              { label: t("All statuses"), value: "" },
              ...["ok", "denied", "error"].map((value) => ({
                label: t(value),
                value,
              })),
            ]}
          />
          <Button htmlType="submit" theme="solid">
            {t("Filter")}
          </Button>
        </Form>
      </Card>
      {error ? (
        <Banner type="danger" description={error} />
      ) : !page ? (
        <p>{t("Loading…")}</p>
      ) : (
        <>
          <div className="table-wrap">
            <Table
              showHeader={page.entries.length > 0}
              scroll={
                page.entries.length ? { x: "max(100%, 680px)" } : undefined
              }
              rowKey="id"
              dataSource={page.entries}
              pagination={false}
              empty={<Empty description={t("No matching items")} />}
              columns={[
                {
                  title: t("Time"),
                  dataIndex: "timestamp",
                  render: (value: string) => when(value, language),
                },
                {
                  title: t("Identity"),
                  dataIndex: "identity",
                  render: (value?: string) => value ?? "—",
                },
                { title: t("Method"), dataIndex: "method" },
                {
                  title: t("Result"),
                  dataIndex: "result",
                  render: (value?: string) => t(value ?? "—"),
                },
                {
                  title: t("Summary"),
                  dataIndex: "summary",
                  render: (value?: string) => value ?? "—",
                },
              ]}
            />
          </div>
          <div className="row-actions">
            <Button
              disabled={!cursors.length}
              onClick={() => setCursors(cursors.slice(0, -1))}
            >
              {t("Previous")}
            </Button>
            <Button
              disabled={!page.nextCursor}
              onClick={() => {
                if (page.nextCursor) setCursors([...cursors, page.nextCursor]);
              }}
            >
              {t("Next")}
            </Button>
          </div>
        </>
      )}
    </>
  );
}

import { useEffect, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Form,
  Table,
  Empty,
  SideSheet,
  Descriptions,
  Typography,
  Tag,
} from "@douyinfe/semi-ui-19";
import {
  IconSearch,
  IconChevronLeft,
  IconChevronRight,
} from "@douyinfe/semi-icons";
export type AuditPage = {
  entries: Array<{
    id: string;
    timestamp: string;
    identity?: string;
    method: string;
    result?: string;
    summary?: string;
    durationMs?: number;
    source?: string;
    sessionId?: string;
    responseBytes?: number;
    redactionFired?: boolean;
  }>;
  nextCursor?: string;
};
import type { AdminApi } from "../../shared/types.ts";
import { when } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { errorMessage } from "../../shared/api.ts";
import { auditPath } from "./operations-input.ts";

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
          <Button htmlType="submit" theme="solid" icon={<IconSearch />}>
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
                {
                  title: t("Method"),
                  dataIndex: "method",
                  render: (_, entry) => <AuditDetails entry={entry} />,
                },
                {
                  title: t("Duration"),
                  dataIndex: "durationMs",
                  render: (ms?: number) => (ms == null ? "—" : ms + " ms"),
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
                  title: t("Summary"),
                  dataIndex: "summary",
                  render: (value?: string) => value ?? "—",
                },
              ]}
            />
          </div>
          <div className="row-actions">
            <Button
              icon={<IconChevronLeft />}
              disabled={!cursors.length}
              onClick={() => setCursors(cursors.slice(0, -1))}
            >
              {t("Previous")}
            </Button>
            <Button
              icon={<IconChevronRight />}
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

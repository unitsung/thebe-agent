import { PageActions, PageAction } from "../../shell/PageActions.tsx";
import {
  IconRefresh,
  IconChevronLeft,
  IconChevronRight,
  IconHistogram,
} from "@douyinfe/semi-icons";
import { useEffect, useState } from "react";
import { SideSheet, Tabs, Space } from "@douyinfe/semi-ui-19";
import {
  operationsReport,
  type OperationsReport,
  type ReportPeriod,
} from "../../../../src/agent/observability/report-schema.ts";
import type { AdminApi } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";

const metrics = {
  inspections: "Inspection runs",
  passed: "Passed checks",
  inconclusive: "Inconclusive checks",
  checked: "Resources checked",
  anomalies: "Anomalies",
  repairs: "Repair attempts",
  failedRepairs: "Failed repairs",
  denied: "Declined actions",
} as const;

export function Reports({ apiCall }: { apiCall: AdminApi }) {
  const { t } = useAdminLocale();
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState<ReportPeriod>("daily");
  const [offset, setOffset] = useState(0);
  const [revision, refresh] = useState(0);
  const [data, setData] = useState<OperationsReport | null>();
  useEffect(() => {
    if (!open) return;
    let current = true;
    setData(undefined);
    void apiCall(
      "/v1/reports/operations?period=" + period + "&offset=" + offset
    ).then(
      (raw) => {
        if (current) setData(operationsReport.safeParse(raw).data ?? null);
      },
      () => {
        if (current) setData(null);
      }
    );
    return () => {
      current = false;
    };
  }, [apiCall, period, offset, revision, open]);
  return (
    <>
      <PageActions>
        <PageAction
          label={t("Operations reports")}
          icon={<IconHistogram />}
          onClick={() => setOpen(true)}
        />
      </PageActions>
      <SideSheet
        title={t("Operations reports")}
        visible={open}
        width="min(620px,100vw)"
        closeOnEsc
        onCancel={() => setOpen(false)}
      >
        <div className="operations-report">
          <Tabs
            activeKey={period}
            tabList={[
              { itemKey: "daily", tab: t("Daily report") },
              { itemKey: "weekly", tab: t("Weekly report") },
            ]}
            onChange={(key) => {
              setPeriod(key === "weekly" ? "weekly" : "daily");
              setOffset(0);
            }}
          />
          <Space>
            <PageAction
              label={t("Previous period")}
              icon={<IconChevronLeft />}
              disabled={offset === 52}
              onClick={() => setOffset(offset + 1)}
            />
            <PageAction
              label={t("Next period")}
              icon={<IconChevronRight />}
              disabled={!offset}
              onClick={() => setOffset(offset - 1)}
            />
            <PageAction
              label={t("Refresh")}
              icon={<IconRefresh />}
              onClick={() => refresh((n) => n + 1)}
            />
          </Space>
          {data === null ? (
            <p role="alert">{t("Operations report unavailable")}</p>
          ) : !data ? (
            <p>{t("Loading")}</p>
          ) : data.coverage === "disabled" ? (
            <p>{t("Audit logging is disabled")}</p>
          ) : data.coverage === "empty" ? (
            <p>{t("No retained audit data")}</p>
          ) : (
            <>
              <p>
                <strong>
                  {data.current.start.slice(0, 10)} –{" "}
                  {new Date(Date.parse(data.current.end) - 1)
                    .toISOString()
                    .slice(0, 10)}{" "}
                  UTC
                </strong>{" "}
                ·{" "}
                <a
                  download={
                    "operations-" +
                    period +
                    "-" +
                    data.current.start.slice(0, 10) +
                    ".json"
                  }
                  href={
                    "data:application/json;charset=utf-8," +
                    encodeURIComponent(JSON.stringify(data, null, 2))
                  }
                >
                  {t("Export JSON")}
                </a>
              </p>
              {data.coverage === "partial" && (
                <p role="status">
                  {t("Incomplete history. Missing records can lower totals.")}{" "}
                  {t("Retained from")} {data.retainedFrom?.slice(0, 10)} ·{" "}
                  {t("Skipped entries")} {data.skipped}
                </p>
              )}
              <table>
                <thead>
                  <tr>
                    <th>{t("Measure")}</th>
                    <th>{t("Selected period")}</th>
                    <th>{t("Prior matching interval")}</th>
                  </tr>
                </thead>
                <tbody>
                  {(Object.keys(metrics) as (keyof typeof metrics)[]).map(
                    (key) => (
                      <tr key={key}>
                        <th scope="row">{t(metrics[key])}</th>
                        <td>{data.current[key]}</td>
                        <td>{data.previous[key]}</td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
              <h4>{t("Anomalies across seven periods")}</h4>
              {data.trend.map((point) => (
                <div key={point.start} className="report-point">
                  <span>{point.start.slice(0, 10)}</span>
                  <meter
                    min={0}
                    max={Math.max(1, ...data.trend.map((p) => p.anomalies))}
                    value={point.anomalies}
                    aria-label={point.start.slice(0, 10) + " " + t("Anomalies")}
                  />
                  <span>{point.inspections ? point.anomalies : "—"}</span>
                </div>
              ))}
              <p>
                {t(
                  "A dash means no inspections were recorded. Repeated findings count each time."
                )}
              </p>
            </>
          )}
        </div>
      </SideSheet>
    </>
  );
}

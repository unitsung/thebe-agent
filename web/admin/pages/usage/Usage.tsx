import { useEffect, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Radio,
  RadioGroup,
  Typography,
  Table,
  Empty,
} from "@douyinfe/semi-ui-19";
import type {
  TokenUsageReport,
  TokenTotals,
} from "../../../../src/agent/observability/usage/types.ts";
import type { AdminApi } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { CostSettings } from "./CostSettings.tsx";
import { categories, estimated, validReport } from "./costs.ts";
import "./usage.css";

const ranges = [
  [1, "Today"],
  [7, "Last 7 days"],
  [30, "Last 30 days"],
] as const;

export function Usage({
  apiCall,
  updatedAt,
}: {
  apiCall: AdminApi;
  updatedAt: Date | null;
}) {
  const { t } = useAdminLocale();
  const [days, setDays] = useState(7);
  const [report, setReport] = useState<TokenUsageReport>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    void apiCall(`/v1/usage/tokens?days=${days}`)
      .then((data) => {
        if (!active) return;
        if (validReport(data, days)) setReport(data);
        else setFailed(true);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [apiCall, updatedAt, days, attempt]);
  return (
    <section className="usage">
      <RadioGroup
        type="button"
        name="usage-range"
        aria-label={t("Date range")}
        value={days}
        onChange={({ target }) => {
          if (Number(target.value) === days) return;
          setReport(undefined);
          setDays(Number(target.value));
        }}
      >
        {ranges.map(([value, label]) => (
          <Radio key={value} value={value}>
            {t(label)}
          </Radio>
        ))}
      </RadioGroup>
      {failed ? (
        <Banner
          type="warning"
          fullMode={false}
          closeIcon={null}
          description={
            <>
              {t("Usage data is unavailable.")}{" "}
              <Button onClick={() => setAttempt((v) => v + 1)}>
                {t("Retry")}
              </Button>
            </>
          }
        />
      ) : report ? (
        <>
          <CostSettings
            report={report}
            apiCall={apiCall}
            reload={() => setAttempt((v) => v + 1)}
          />
          <Report report={report} />
        </>
      ) : (
        <p role="status">{t("Loading…")}</p>
      )}
    </section>
  );
}

function Report({ report }: { report: TokenUsageReport }) {
  const { language, t } = useAdminLocale();
  const { totals, history, models, providers, previous } = report;
  const [selected, setSelected] = useState(history.length - 1);
  const day = history[selected]!;
  const number = (n: number) => n.toLocaleString(language);
  const money = (row: TokenTotals) => estimated(row, language, t);
  const prompt = totals.input + totals.cacheRead + totals.cacheWrite;
  const peak = Math.max(...history.map((row) => row.total), 1);
  const metrics = [
    ["Total tokens", number(totals.total)],
    ["Metered runs", number(totals.runs)],
    [
      "Cache hit rate",
      prompt
        ? (totals.cacheRead / prompt).toLocaleString(language, {
            style: "percent",
            maximumFractionDigits: 1,
          })
        : "—",
    ],
    ["Estimated cost", money(totals)],
  ] as const;
  return (
    <>
      <div className="metric-grid">
        {metrics.map(([label, value]) => (
          <Card key={label}>
            <Typography.Text type="secondary">{t(label)}</Typography.Text>
            <Typography.Title heading={4}>{value}</Typography.Title>
          </Card>
        ))}
      </div>
      {previous && (
        <div className="usage-comparison">
          <strong>
            {t("Previous period")} · {previous.from} – {previous.to} UTC
          </strong>
          <span>
            {t("Total tokens")} · {number(previous.totals.total)} (
            {(totals.total - previous.totals.total).toLocaleString(language, {
              signDisplay: "exceptZero",
            })}
            )
          </span>
          <span>
            {t("Metered runs")} · {number(previous.totals.runs)}
          </span>
          <span>
            {t("Estimated cost")} · {money(previous.totals)}
          </span>
        </div>
      )}
      {!!(totals.unpricedRuns || totals.fallbackRuns) && (
        <Typography.Text type="secondary">
          {t("Runs without verified prices")} ·{" "}
          {number(totals.unpricedRuns ?? 0)} · {t("Runs using fallback prices")}{" "}
          · {number(totals.fallbackRuns ?? 0)}
        </Typography.Text>
      )}
      {!totals.runs ? (
        <Card>
          <Empty description={t("No usage recorded in this period.")} />
        </Card>
      ) : (
        <>
          <Card title={t("Daily usage")}>
            <div>
              <strong>{day.day}</strong> · {number(day.total)} tokens ·{" "}
              {money(day)}
            </div>
            {history.length > 1 && (
              <div
                className="usage-chart"
                role="group"
                aria-label={t("Daily usage")}
              >
                {history.map((row, index) => (
                  <div className="usage-column" key={row.day}>
                    <Button
                      theme="borderless"
                      className="usage-target"
                      htmlType="button"
                      aria-label={
                        row.day + " · " + number(row.total) + " tokens"
                      }
                      aria-pressed={index === selected}
                      onClick={() => setSelected(index)}
                      onFocus={() => setSelected(index)}
                      onMouseEnter={() => setSelected(index)}
                    />
                    <span className="usage-stack">
                      {categories.map(([key]) => (
                        <span
                          key={key}
                          className={"usage-" + key}
                          style={{ height: (100 * row[key]) / peak + "%" }}
                        />
                      ))}
                    </span>
                    <span className="usage-date">
                      {history.length <= 7 || index % 7 === 0
                        ? row.day.slice(5).replace("-", "/")
                        : ""}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <div className="usage-breakdown">
              {categories.map(([key, label]) => (
                <span key={key}>
                  <i className={"usage-" + key} />
                  {t(label)} <strong>{number(day[key])}</strong>
                </span>
              ))}
            </div>
          </Card>
          <Card title={t("Usage by provider")}>
            {providers.map((row) => (
              <div className="usage-provider" key={row.providerId}>
                <strong>{row.providerId}</strong>
                <span>
                  {t("Total tokens")} · {number(row.total)}
                </span>
                <span>
                  {t("Metered runs")} · {number(row.runs)}
                </span>
                <span>
                  {t("Estimated cost")} · {money(row)}
                </span>
              </div>
            ))}
          </Card>
          <Card title={t("Usage by model")}>
            <div className="table-wrap">
              <Table
                scroll={models.length ? { x: "max(100%, 890px)" } : undefined}
                dataSource={models}
                pagination={false}
                rowKey={(row) =>
                  JSON.stringify([row?.providerId, row?.modelId])
                }
                columns={[
                  {
                    title: t("Model"),
                    dataIndex: "modelId",
                    render: (model: string, row: (typeof models)[number]) => (
                      <>
                        {model}
                        <br />
                        <Typography.Text type="secondary">
                          {row.providerId}
                        </Typography.Text>
                      </>
                    ),
                  },
                  {
                    title: t("Total tokens"),
                    dataIndex: "total",
                    render: number,
                    align: "right",
                  },
                  ...categories.map(([key, label]) => ({
                    title: t(label),
                    dataIndex: key,
                    render: number,
                    align: "right" as const,
                  })),
                  {
                    title: t("Estimated cost"),
                    dataIndex: "cost",
                    render: (_: number, row: (typeof models)[number]) =>
                      money(row),
                    align: "right",
                  },
                ]}
              />
            </div>
          </Card>
        </>
      )}
      <Typography.Paragraph type="secondary">
        {t(
          "Only runs reporting tokens are counted. Estimates exclude unpriced usage and may differ from provider invoices."
        )}
      </Typography.Paragraph>
    </>
  );
}

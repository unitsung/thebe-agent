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
import "./usage.css";

const ranges = [
  [1, "Today"],
  [7, "Last 7 days"],
  [30, "Last 30 days"],
] as const;
const categories = [
  ["input", "Uncached input"],
  ["output", "Output"],
  ["cacheRead", "Cache read"],
  ["cacheWrite", "Cache write"],
] as const;

function validTotals(row: TokenTotals) {
  return (
    row &&
    [
      row.runs,
      row.input,
      row.output,
      row.cacheRead,
      row.cacheWrite,
      row.total,
      row.cost,
    ].every((n) => Number.isFinite(n) && n >= 0)
  );
}

function validReport(value: unknown, days: number): value is TokenUsageReport {
  const data = value as TokenUsageReport;
  return (
    validTotals(data.totals) &&
    Array.isArray(data.history) &&
    data.history.length === days &&
    data.history.every(
      (row) => validTotals(row) && typeof row.day === "string"
    ) &&
    Array.isArray(data.models) &&
    data.models.every(
      (row) =>
        validTotals(row) &&
        typeof row.providerId === "string" &&
        typeof row.modelId === "string"
    )
  );
}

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
    setReport(undefined);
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
        onChange={({ target }) => setDays(Number(target.value))}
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
        <Report report={report} />
      ) : (
        <p role="status">{t("Loading…")}</p>
      )}
    </section>
  );
}

function Report({ report }: { report: TokenUsageReport }) {
  const { language, t } = useAdminLocale();
  const { totals, history, models } = report;
  const [selected, setSelected] = useState(history.length - 1);
  const day = history[selected]!;
  const number = (n: number) => n.toLocaleString(language);
  const money = (n: number) =>
    n > 0
      ? n < 0.0001
        ? "<$0.0001"
        : "$" +
          n.toLocaleString(language, {
            maximumFractionDigits: 4,
            minimumFractionDigits: 2,
          })
      : "—";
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
    ["Estimated cost", money(totals.cost)],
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
      {!totals.runs ? (
        <Card>
          <Empty description={t("No usage recorded in this period.")} />
        </Card>
      ) : (
        <>
          <Card title={t("Daily usage")}>
            <div>
              <strong>{day.day}</strong> · {number(day.total)} tokens ·{" "}
              {money(day.cost)}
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
                    render: money,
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
          "Only runs that report tokens are counted. Cost estimates exclude unpriced usage."
        )}
      </Typography.Paragraph>
    </>
  );
}

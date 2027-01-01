import { saveBlob } from "../../shared/download.ts";
import { exportUsage, spikes } from "./analytics.ts";
import { Breakdown } from "./Breakdown.tsx";
import { PageAction, PageActions } from "../../shell/PageActions.tsx";
import {
  IconRefresh,
  IconDownload,
  IconSetting,
  IconEdit,
  IconCalendar,
} from "@douyinfe/semi-icons";
import { lazy, Suspense, useEffect, useState } from "react";
import {
  Progress,
  Select,
  Spin,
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
import { categories, compactTokens, estimated, validReport } from "./costs.ts";
import { modelKey } from "../models/model-settings.ts";
import { ProviderIcon } from "../models/ModelSelect.tsx";
import "./usage.css";

const TokenChart = lazy(() => import("./TokenChart.tsx"));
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
  const { t, language } = useAdminLocale();
  const [days, setDays] = useState(7);
  const [panel, open] = useState<"budget" | "prices">();
  const [priceKey, selectPrice] = useState("");
  function price(key = "") {
    selectPrice(key);
    open("prices");
  }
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
      <div className="usage-toolbar">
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
        <PageActions>
          <PageAction
            icon={<IconDownload />}
            label={language === "zh-CN" ? "导出用量 CSV" : "Export usage CSV"}
            disabled={failed || !report?.totals.runs}
            onClick={() => {
              if (report)
                saveBlob(
                  "usage-" +
                    report.history[0]!.day +
                    "-" +
                    report.history.at(-1)!.day +
                    ".csv",
                  new Blob([exportUsage(report)], {
                    type: "text/csv;charset=utf-8",
                  })
                );
            }}
          />
          <PageAction
            icon={<IconCalendar />}
            label={t("Monthly model budget")}
            disabled={failed || !report}
            onClick={() => open("budget")}
          />
          <PageAction
            icon={<IconSetting />}
            label={t("Model prices")}
            disabled={failed || !report}
            onClick={() => price()}
          />
        </PageActions>
      </div>
      {failed ? (
        <Banner
          type="warning"
          fullMode={false}
          closeIcon={null}
          description={
            <>
              {t("Usage data is unavailable.")}{" "}
              <Button
                icon={<IconRefresh />}
                onClick={() => setAttempt((v) => v + 1)}
              >
                {t("Retry")}
              </Button>
            </>
          }
        />
      ) : report ? (
        <>
          <CostSettings
            panel={panel}
            close={() => open(undefined)}
            selected={priceKey}
            setSelected={selectPrice}
            report={report}
            apiCall={apiCall}
            reload={() => setAttempt((v) => v + 1)}
          />
          <Report report={report} price={price} />
        </>
      ) : (
        <p role="status">{t("Loading…")}</p>
      )}
    </section>
  );
}

function Report({
  report,
  price,
}: {
  report: TokenUsageReport;
  price: (key: string) => void;
}) {
  const { language, t } = useAdminLocale();
  const { totals, history, models, providers, previous } = report;
  const [selected, setSelected] = useState(history.length - 1);
  const day = history[selected] ?? history.at(-1)!;
  const zh = language === "zh-CN";
  const changes = spikes(history);
  const [trend, setTrend] = useState<"cost" | "runs">();
  const number = (n: number) => n.toLocaleString(language);
  const tokens = (n: number) => (
    <span title={number(n)} aria-label={number(n)}>
      {compactTokens(n)}
    </span>
  );
  const delta = totals.total - (previous?.totals.total ?? 0);
  const money = (row: TokenTotals) => estimated(row, language, t);
  const prompt = totals.input + totals.cacheRead + totals.cacheWrite;
  const metrics = [
    ["Total tokens", tokens(totals.total)],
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
      <div className="usage-metrics">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <Typography.Text type="secondary">{t(label)}</Typography.Text>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      {previous && (
        <div className="usage-comparison">
          <strong>
            {t("Previous period")} · {previous.from} – {previous.to} UTC
          </strong>
          <span>
            {t("Total tokens")} · {tokens(previous.totals.total)} (
            {delta > 0 ? "+" : ""}
            {tokens(delta)})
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
          {changes.length > 0 && (
            <Banner
              type="warning"
              closeIcon={false}
              description={
                <>
                  {zh
                    ? "Token 用量达到此前 7 天活跃日中位数的两倍以上（至少 3 个活跃日）"
                    : "Token use reached 2× the median of active days in the prior week (at least 3 active days)"}{" "}
                  ·{" "}
                  {changes
                    .map((c) => c.day + " ×" + c.ratio.toFixed(1))
                    .join(" · ")}
                </>
              }
            />
          )}
          <div className="usage-insights">
            <Card title={t("Daily usage") + " · UTC"}>
              {history.length > 1 && (
                <Select
                  aria-label={zh ? "趋势指标" : "Trend metric"}
                  size="small"
                  style={{ marginBottom: 12 }}
                  value={trend ?? "tokens"}
                  optionList={[
                    { value: "tokens", label: t("Total tokens") },
                    { value: "cost", label: t("Estimated cost") },
                    { value: "runs", label: t("Metered runs") },
                  ]}
                  onChange={(value) =>
                    setTrend(
                      value === "runs" || value === "cost" ? value : undefined
                    )
                  }
                />
              )}
              <div>
                <strong>{day.day}</strong> · {tokens(day.total)} tokens ·{" "}
                {money(day)}
              </div>
              {history.length > 1 && (
                <>
                  <Suspense fallback={<Spin />}>
                    <TokenChart
                      report={report}
                      trend={trend}
                      select={setSelected}
                    />
                  </Suspense>
                  <Select
                    aria-label={t("Daily usage")}
                    size="small"
                    value={selected}
                    optionList={history.map((row, value) => ({
                      value,
                      label: row.day,
                    }))}
                    onChange={(v) => setSelected(Number(v))}
                  />
                </>
              )}
              <div className="usage-breakdown">
                {categories.map(([key, label]) => (
                  <span key={key}>
                    {t(label)} <strong>{tokens(day[key])}</strong>
                  </span>
                ))}
              </div>
            </Card>
            <Card title={t("Usage by provider")}>
              {providers.map((row) => (
                <div className="usage-provider" key={row.providerId}>
                  <strong>
                    <ProviderIcon id={row.providerId} />
                    {row.providerId}
                  </strong>
                  <Progress
                    style={{ width: "100%" }}
                    percent={(100 * row.total) / Math.max(totals.total, 1)}
                    showInfo={false}
                  />
                  <span>
                    {t("Total tokens")} · {tokens(row.total)}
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
          </div>
          {report.attribution && <Breakdown data={report.attribution} />}
          <Card title={t("Usage by model")}>
            <div className="table-wrap">
              <Table
                scroll={models.length ? { x: "max(100%, 890px)" } : undefined}
                dataSource={models}
                pagination={models.length > 10 ? { pageSize: 10 } : false}
                rowKey={(row) =>
                  JSON.stringify([row?.providerId, row?.modelId])
                }
                columns={[
                  {
                    title: t("Model"),
                    dataIndex: "modelId",
                    render: (model: string, row: (typeof models)[number]) => (
                      <>
                        <ProviderIcon id={row.providerId} model={model} />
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
                    render: tokens,
                    align: "right",
                  },
                  ...categories.map(([key, label]) => ({
                    title: t(label),
                    dataIndex: key,
                    render: tokens,
                    align: "right" as const,
                  })),
                  {
                    title: t("Estimated cost"),
                    dataIndex: "cost",
                    render: (_: number, row: (typeof models)[number]) =>
                      money(row),
                    align: "right",
                  },
                  {
                    title: t("Model prices"),
                    dataIndex: "prices",
                    width: 116,
                    align: "right",
                    render: (_: unknown, row: (typeof models)[number]) => (
                      <Button
                        icon={<IconEdit />}
                        size="small"
                        theme="borderless"
                        onClick={() => price(modelKey(row))}
                      >
                        {t(
                          report.modelPrices.some(
                            (p) => modelKey(p) === modelKey(row)
                          )
                            ? "Edit prices"
                            : "Set prices"
                        )}
                      </Button>
                    ),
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

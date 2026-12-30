import { useState } from "react";
import { Button, Card, Banner } from "@douyinfe/semi-ui-19";
import type {
  TokenUsageReport,
  ModelPrice,
} from "../../../../src/agent/observability/usage/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminApi } from "../../shared/types.ts";
import { categories, dollars } from "./costs.ts";

type Props = {
  report: TokenUsageReport;
  apiCall: AdminApi;
  reload: () => void;
};

function keyOf(model: Pick<ModelPrice, "providerId" | "modelId">) {
  return JSON.stringify([model.providerId, model.modelId]);
}

export function CostSettings({ report, apiCall, reload }: Props) {
  const { t, language } = useAdminLocale();
  const { costBudget: budget, models, modelPrices } = report;
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const options = new Map(
    [...modelPrices, ...models].map((row) => [keyOf(row), row])
  );
  const model = options.get(selected);
  const price = modelPrices.find((row) => keyOf(row) === selected);
  const warning = budget.status === "warning" || budget.status === "exceeded";
  async function save(path: string, value: unknown) {
    setBusy(true);
    setFeedback("");
    try {
      await apiCall("/v1/usage/" + path, "PUT", value);
      setFeedback("Saved");
      reload();
    } catch {
      setFeedback(
        "Could not save cost settings. Check the values and try again."
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <div className="usage-cost-status" data-status={budget.status}>
        <strong>
          {t("Monthly model budget")} · {budget.month} UTC
        </strong>
        {budget.monthlyUsd === null ? (
          <span>{t("Alerts off")}</span>
        ) : (
          <>
            <span>
              {budget.unpricedRuns && !budget.estimatedUsd
                ? t("Price unknown")
                : dollars(budget.estimatedUsd, language)}{" "}
              / {dollars(budget.monthlyUsd, language)}
            </span>
            <progress
              value={Math.min(budget.estimatedUsd, budget.monthlyUsd)}
              max={budget.monthlyUsd}
              aria-label={t("Monthly model budget")}
            />
            <span>
              {t("Warn at (%)")} {budget.warningPercent}
            </span>
          </>
        )}
      </div>
      {warning && (
        <Banner
          type={budget.status === "warning" ? "warning" : "danger"}
          fullMode={false}
          closeIcon={null}
          description={t(
            budget.status === "warning"
              ? "Monthly warning threshold reached. Work continues."
              : "Monthly budget reached. Work continues."
          )}
        />
      )}
      {budget.unpricedRuns > 0 && budget.monthlyUsd !== null && (
        <p>
          {t("Runs with unverified prices this month")} · {budget.unpricedRuns}
        </p>
      )}
      <details className="usage-cost-settings">
        <summary>{t("Budget and model prices")}</summary>
        <p>
          {t("Alerts only. Leave the monthly budget empty to disable alerts.")}
        </p>
        <form
          className="usage-budget-form"
          key={JSON.stringify([budget.monthlyUsd, budget.warningPercent])}
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            void save("cost-budget", {
              monthlyUsd:
                data.get("monthlyUsd") === ""
                  ? null
                  : Number(data.get("monthlyUsd")),
              warningPercent: Number(data.get("warningPercent")),
            });
          }}
        >
          <label>
            {t("Monthly budget (USD)")}
            <input
              type="number"
              name="monthlyUsd"
              min="0.000001"
              max="1000000000"
              step="any"
              defaultValue={budget.monthlyUsd ?? ""}
            />
          </label>
          <label>
            {t("Warn at (%)")}
            <input
              type="number"
              name="warningPercent"
              required
              min="1"
              max="99"
              defaultValue={budget.warningPercent}
            />
          </label>
          <Button htmlType="submit" loading={busy}>
            {t("Save budget")}
          </Button>
        </form>
        <p>
          {t(
            "Fallback USD per million tokens applies to future runs without a positive runtime estimate. Enter zero for free tokens."
          )}
        </p>
        <label>
          {t("Model")}
          <select
            value={model ? selected : ""}
            onChange={(e) => {
              setSelected(e.target.value);
              setFeedback("");
            }}
          >
            <option value="">{t("Enter provider and model")}</option>
            {[...options].map(([key, row]) => (
              <option key={key} value={key}>
                {row.providerId} / {row.modelId}
              </option>
            ))}
          </select>
        </label>
        <form
          className="usage-price-form"
          key={JSON.stringify([selected, price])}
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const rates = Object.fromEntries(
              categories.map(([key]) => [key, Number(data.get(key))])
            );
            void save("model-price", {
              providerId: data.get("providerId"),
              modelId: data.get("modelId"),
              rates,
            });
          }}
        >
          <label>
            {t("Provider ID")}
            <input
              name="providerId"
              readOnly={!!model}
              defaultValue={model?.providerId}
              maxLength={512}
              required
            />
          </label>
          <label>
            {t("Model ID")}
            <input
              name="modelId"
              readOnly={!!model}
              defaultValue={model?.modelId}
              maxLength={512}
              required
            />
          </label>
          {categories.map(([key, label]) => (
            <label key={key}>
              {t(label)}
              <input
                type="number"
                name={key}
                min="0"
                max="1000000000"
                step="any"
                required
                defaultValue={price?.rates[key]}
              />
            </label>
          ))}
          <Button htmlType="submit" loading={busy}>
            {t("Save prices")}
          </Button>
          {price && (
            <Button
              htmlType="button"
              disabled={busy}
              onClick={() =>
                void save("model-price", { ...price, rates: null })
              }
            >
              {t("Remove prices")}
            </Button>
          )}
        </form>
        {feedback && <p role="status">{t(feedback)}</p>}
      </details>
    </Card>
  );
}

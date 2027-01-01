import { useState, useEffect } from "react";
import { IconSave, IconDelete } from "@douyinfe/semi-icons";
import {
  Form,
  Progress,
  Button,
  SideSheet,
  Banner,
  Select,
} from "@douyinfe/semi-ui-19";
import { modelKey as keyOf } from "../models/model-settings.ts";
import { ProviderIcon } from "../models/ModelSelect.tsx";
import { matchesOption, option } from "../../shared/options.tsx";
import type { RuntimeModel } from "../../../../src/agent/runtime/interface.ts";
import type { TokenUsageReport } from "../../../../src/agent/observability/usage/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminApi } from "../../shared/types.ts";
import { categories, dollars } from "./costs.ts";

type Props = {
  report: TokenUsageReport;
  apiCall: AdminApi;
  reload: () => void;
  panel?: "budget" | "prices";
  close: () => void;
  selected: string;
  setSelected: (value: string) => void;
};

export function CostSettings({
  report,
  apiCall,
  reload,
  panel,
  close,
  selected,
  setSelected,
}: Props) {
  const { t, language } = useAdminLocale();
  const { costBudget: budget, models, modelPrices } = report;
  const [catalog, setCatalog] = useState<RuntimeModel[]>([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    setFeedback("");
    if (panel !== "prices") return;
    let active = true;
    void apiCall("/v1/model")
      .then((data) => {
        if (active && Array.isArray(data.models)) setCatalog(data.models);
      })
      .catch(() => {
        if (active) setCatalog([]);
      });
    return () => {
      active = false;
    };
  }, [apiCall, panel]);
  const options = new Map(
    [...models, ...modelPrices, ...catalog].map((row) => [keyOf(row), row])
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
    <>
      {(budget.monthlyUsd !== null || panel === "budget") && (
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
              <Progress
                style={{ maxWidth: 320 }}
                percent={Math.min(
                  100,
                  (100 * budget.estimatedUsd) / budget.monthlyUsd
                )}
                stroke={warning ? "var(--semi-color-warning)" : undefined}
                aria-label={t("Monthly model budget")}
              />
              <span>
                {t("Warn at (%)")} {budget.warningPercent}
              </span>
            </>
          )}
        </div>
      )}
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
      <SideSheet
        title={t(panel === "budget" ? "Monthly model budget" : "Model prices")}
        visible={!!panel}
        maskClosable={false}
        width="min(510px, 100vw)"
        onCancel={() => {
          if (!busy) close();
        }}
      >
        <div className="usage-cost-settings">
          {panel === "budget" ? (
            <>
              <p>
                {t(
                  "Alerts only. Leave the monthly budget empty to disable alerts."
                )}
              </p>
              <Form
                key="budget"
                initValues={{
                  monthlyUsd: budget.monthlyUsd ?? undefined,
                  warningPercent: budget.warningPercent,
                }}
                onSubmit={(data) =>
                  void save("cost-budget", {
                    monthlyUsd:
                      data.monthlyUsd == null || String(data.monthlyUsd) === ""
                        ? null
                        : Number(data.monthlyUsd),
                    warningPercent: Number(data.warningPercent),
                  })
                }
              >
                <Form.InputNumber
                  style={{ width: "100%" }}
                  label={t("Monthly budget (USD)")}
                  field="monthlyUsd"
                  min={0.000001}
                  max={1e9}
                />
                <Form.InputNumber
                  style={{ width: "100%" }}
                  label={t("Warn at (%)")}
                  field="warningPercent"
                  min={1}
                  max={99}
                  precision={0}
                  rules={[{ required: true, message: t("Required field") }]}
                />
                <Button
                  theme="solid"
                  icon={<IconSave />}
                  htmlType="submit"
                  loading={busy}
                >
                  {t("Save budget")}
                </Button>
              </Form>
            </>
          ) : panel === "prices" ? (
            <>
              <p>
                {t(
                  "Fallback USD per million tokens applies to future runs without a positive runtime estimate. Enter zero for free tokens."
                )}
              </p>
              <label>
                {t("Model")}
                <Select
                  aria-label={t("Model")}
                  filter={matchesOption}
                  searchPosition="dropdown"
                  searchPlaceholder={t("Search models by name or ID")}
                  style={{ width: "100%" }}
                  disabled={busy}
                  value={model ? selected : ""}
                  optionList={[
                    { value: "", label: t("Enter provider and model") },
                    ...[...options].map(([key, row]) =>
                      option(
                        key,
                        row.providerId + " / " + row.modelId,
                        <ProviderIcon
                          id={row.providerId}
                          model={row.modelId}
                        />,
                        "displayName" in row ? row.displayName : ""
                      )
                    ),
                  ]}
                  onChange={(v) => {
                    setSelected(String(v));
                    setFeedback("");
                  }}
                />
              </label>
              <Form
                key={JSON.stringify([selected, price])}
                onSubmit={(data) =>
                  void save("model-price", {
                    providerId: model?.providerId ?? data.providerId.trim(),
                    modelId: model?.modelId ?? data.modelId.trim(),
                    rates: Object.fromEntries(
                      categories.map(([key]) => [key, Number(data[key])])
                    ),
                  })
                }
              >
                {!model && (
                  <>
                    {["providerId", "modelId"].map((field) => (
                      <Form.Input
                        key={field}
                        field={field}
                        label={t(
                          field === "providerId" ? "Provider ID" : "Model ID"
                        )}
                        maxLength={512}
                        validate={(value) =>
                          value?.trim() ? "" : t("Required field")
                        }
                      />
                    ))}
                  </>
                )}
                {categories.map(([key, label]) => (
                  <Form.InputNumber
                    style={{ width: "100%" }}
                    field={key}
                    key={key}
                    label={t(label)}
                    min={0}
                    max={1e9}
                    initValue={price?.rates[key]}
                    rules={[{ required: true, message: t("Required field") }]}
                  />
                ))}
                <Button
                  icon={<IconSave />}
                  theme="solid"
                  htmlType="submit"
                  loading={busy}
                >
                  {t("Save prices")}
                </Button>
                {price && (
                  <Button
                    icon={<IconDelete />}
                    type="danger"
                    htmlType="button"
                    disabled={busy}
                    onClick={() =>
                      void save("model-price", { ...price, rates: null })
                    }
                  >
                    {t("Remove prices")}
                  </Button>
                )}
              </Form>
            </>
          ) : null}
          {feedback && <p role="status">{t(feedback)}</p>}
        </div>
      </SideSheet>
    </>
  );
}

import {
  IconSave,
  IconEdit,
  IconPlus,
  IconHistogram,
} from "@douyinfe/semi-icons";
import { fieldError } from "../../shared/validation.ts";
import type { PolicyRule } from "../../../../src/agent/events/eval/types.ts";
import { summarizeComparisons } from "./comparisons.ts";
import { useEffect, useState } from "react";
import { budgetPeriods } from "../../shared/budget.ts";
import { BudgetPeriods } from "../supervisor/BudgetPeriods.tsx";
import {
  SideSheet,
  Space,
  Tag,
  Typography,
  Banner,
  Button,
  Card,
  Form,
} from "@douyinfe/semi-ui-19";
import { errorMessage } from "../../shared/api.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminApi, AdminAction, Json } from "../../shared/types.ts";
import {
  budgetInput,
  classifierChange,
  classifierMode,
  classifierName,
  policyInput,
  permissionChange,
  permissionLabels,
  permissionModes,
} from "./operations-input.ts";

type Props = {
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
  quiesced: boolean;
};
const paths = {
  "Background budget": "/v1/usage/summary",
  "Eval policy": "/v1/policy",
  "Agent defaults": "/v1/settings/agent",
  "Default permissions": "/v1/settings/permissions",
};
type Section = keyof typeof paths;
const flags = ["autoCompact", "autoSummary", "sandboxEnabled"] as const;
const labels = {
  autoCompact: "Compact context automatically",
  autoSummary: "Summarize automatically",
  sandboxEnabled: "Enable sandbox",
};

export function Operations(props: Props) {
  return (
    <div className="operations-grid">
      {(Object.keys(paths) as Section[]).map((section) => (
        <Panel key={section} {...props} section={section} />
      ))}
    </div>
  );
}

function Panel({
  section,
  apiCall,
  action,
  busy,
  quiesced,
}: Props & { section: Section }) {
  const { t, language } = useAdminLocale();
  const zh = language === "zh-CN";
  const [editing, setEditing] = useState(false);
  const [data, setData] = useState<Json>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const path = paths[section];
  useEffect(() => {
    let active = true;
    void apiCall(path).then(
      (value) => {
        if (active) setData(value);
      },
      (reason) => {
        if (active) setError(errorMessage(reason));
      }
    );
    return () => {
      active = false;
    };
  }, [apiCall, path]);

  function save(body: Json) {
    const isBudget = section === "Background budget";
    const method = isBudget || section === "Eval policy" ? "PUT" : "PATCH";
    return action(
      async () => {
        const updated = await apiCall(
          isBudget ? "/v1/usage/budget" : path,
          method,
          body
        );
        setData(updated);
        setEditing(false);
        setRevision((n) => n + 1);
      },
      t(section) + " · " + t("Saved"),
      false
    ).then((ok) => {
      if (!ok) setError(t("Could not save settings."));
      return ok;
    });
  }
  function submit(fields: Json) {
    if (!data || busy || quiesced) return;
    const field = (key: string) => String(fields[key] ?? "");
    setError("");
    try {
      switch (section) {
        case "Background budget":
          void save(
            budgetInput(
              field("dailyTokens"),
              field("thresholds"),
              field("weeklyTokens"),
              field("monthlyTokens")
            )
          );
          break;
        case "Eval policy":
          void save({
            ...policyInput(
              field("acceptMode"),
              Array.isArray(fields.rules) ? fields.rules.map(String) : []
            ),
            ...classifierChange(
              field("classifier"),
              data.classifier,
              fields.classifierMode
            ),
          });
          break;
        case "Agent defaults": {
          const patch = Object.fromEntries(
            flags
              .filter((key) => data[key] !== Boolean(fields[key]))
              .map((key) => [key, Boolean(fields[key])])
          );
          if (Object.keys(patch).length) void save(patch);
          else setEditing(false);
          break;
        }
        case "Default permissions": {
          void save(permissionChange(field("mode")));
          break;
        }
      }
    } catch (reason) {
      setError(t(errorMessage(reason)));
    }
  }
  function controls(value: Json) {
    switch (section) {
      case "Background budget": {
        const budget = value.budget as Json | undefined;
        if (
          !budget ||
          typeof budget.dailyTokens !== "number" ||
          !budgetPeriods(budget.periods) ||
          !Array.isArray(budget.thresholds)
        )
          return null;
        return (
          <>
            {budget.paused === true && (
              <Banner
                type="warning"
                description={t("Budget exhausted. Automatic work is paused.")}
              />
            )}
            <p>
              {zh
                ? "按服务器本地时间结算：每天 0 点、每周一、每月 1 日重新计数。任一额度用完，后台工作即暂停。"
                : "Counted in the server's local time, restarting daily at midnight, each Monday and on the 1st. Background work pauses when any limit is spent."}
            </p>
            <Form.Input
              field="dailyTokens"
              label={t("Daily tokens (0 pauses automatic work)")}
              inputMode="numeric"
              validate={(v) => fieldError(t, () => budgetInput(v ?? "", ""))}
              initValue={String(budget.dailyTokens)}
            />
            {(
              [
                [
                  "weeklyTokens",
                  zh
                    ? "每周 Token 上限（留空不限）"
                    : "Weekly tokens (blank for no limit)",
                ],
                [
                  "monthlyTokens",
                  zh
                    ? "每月 Token 上限（留空不限）"
                    : "Monthly tokens (blank for no limit)",
                ],
              ] as const
            ).map(([key, label]) => (
              <Form.Input
                key={key}
                field={key}
                label={label}
                inputMode="numeric"
                validate={(v) =>
                  fieldError(t, () => budgetInput("0", "", v ?? ""))
                }
                initValue={String(budget[key] ?? "")}
              />
            ))}
            <Form.Input
              field="thresholds"
              validate={(v) => fieldError(t, () => budgetInput("0", v ?? ""))}
              label={t("Alert ratios (comma separated, up to 1)")}
              initValue={budget.thresholds.join(", ")}
            />
          </>
        );
      }
      case "Eval policy": {
        if (!Array.isArray(value.rules) || typeof value.acceptMode !== "string")
          return null;
        return (
          <>
            <Form.Select
              field="acceptMode"
              label={t("Evaluation mode")}
              initValue={value.acceptMode}
              optionList={[
                { value: "off", label: t("Off") },
                { value: "observe", label: t("Observe only") },
                { value: "auto", label: t("Automatic") },
              ]}
            />
            <p>
              {t("Automatic mode can start work. Clear a rule to remove it.")}
            </p>
            <Rules initial={value.rules.map((rule) => String(rule.text))} />
            <Form.Select
              field="classifierMode"
              label={t("Comparison mode")}
              initValue={classifierMode(value.classifier)}
              optionList={[
                { value: "native", label: t("Decision model") },
                { value: "chat", label: t("Chat model") },
              ]}
            />
            <p>
              {t(
                "Use a chat model for yes or no answers. Only decision models report probabilities."
              )}
            </p>
            <Form.Input
              field="classifier"
              label={t("Comparison model (optional)")}
              placeholder={t("provider/model")}
              initValue={classifierName(value.classifier)}
              validate={(v) => fieldError(t, () => classifierChange(v ?? ""))}
            />
            <p>
              {t(
                "Leave blank to disable. For comparison only, Core sends rules, event sources, types, times and container names to this provider. Calls use the background budget."
              )}
            </p>
          </>
        );
      }
      case "Agent defaults":
        if (!flags.every((key) => typeof value[key] === "boolean")) return null;
        return flags.map((key) => (
          <Form.Checkbox
            noLabel
            key={key}
            field={key}
            initValue={value[key] === true}
          >
            {t(labels[key])}
          </Form.Checkbox>
        ));
      case "Default permissions":
        if (
          typeof value.mode !== "string" ||
          !permissionModes.includes(value.mode)
        )
          return null;
        return (
          <Form.Select
            field="mode"
            label={t("Permission mode")}
            initValue={value.mode}
            optionList={permissionModes.map((mode) => ({
              value: mode,
              label: t(permissionLabels[mode] ?? mode),
            }))}
          />
        );
    }
  }
  function summary(value: Json) {
    switch (section) {
      case "Background budget": {
        const periods = budgetPeriods((value.budget as Json).periods);
        return periods ? <BudgetPeriods periods={periods} /> : null;
      }
      case "Agent defaults":
        return (
          <Space wrap>
            {flags.map((key) => (
              <Tag key={key} color={value[key] ? "green" : "grey"}>
                {t(labels[key])} · {t(value[key] ? "Enabled" : "Disabled")}
              </Tag>
            ))}
          </Space>
        );
      case "Eval policy":
        return (
          <Space wrap>
            <Tag>
              {t(
                value.acceptMode === "auto"
                  ? "Automatic"
                  : value.acceptMode === "observe"
                    ? "Observe only"
                    : "Off"
              )}
            </Tag>
            <Typography.Text>
              {t("Rule")} ·{" "}
              {Array.isArray(value.rules) ? value.rules.length : 0}
            </Typography.Text>
            <Typography.Text type="secondary">
              {classifierName(value.classifier)}
            </Typography.Text>
          </Space>
        );
      case "Default permissions":
        return (
          <Tag color="blue">{t(permissionLabels[String(value.mode)]!)}</Tag>
        );
    }
  }
  const inputs = data && controls(data);
  const close = () => {
    if (!busy) {
      setEditing(false);
      setError("");
    }
  };
  return (
    <Card
      title={t(section)}
      headerExtraContent={
        inputs ? (
          <Button
            theme="borderless"
            icon={<IconEdit />}
            aria-label={t("Edit") + " · " + t(section)}
            title={t("Edit")}
            onClick={() => setEditing(true)}
          />
        ) : null
      }
    >
      {error && !editing && <Banner type="danger" description={error} />}
      {inputs && data ? (
        <>
          {summary(data)}
          {editing && (
            <SideSheet
              visible
              title={t(section)}
              width="min(520px,100vw)"
              maskClosable={false}
              onCancel={close}
            >
              {error && <Banner type="danger" description={error} />}
              <Form
                trigger="blur"
                key={revision}
                onSubmit={submit}
                disabled={busy || quiesced}
              >
                {inputs}
                <div className="dialog-actions">
                  <Button htmlType="button" disabled={busy} onClick={close}>
                    {t("Cancel")}
                  </Button>
                  <Button
                    icon={<IconSave />}
                    theme="solid"
                    htmlType="submit"
                    disabled={busy || quiesced}
                  >
                    {t("Save")}
                  </Button>
                </div>
              </Form>
            </SideSheet>
          )}
        </>
      ) : (
        !error && <p>{data ? t("Unavailable") : t("Loading…")}</p>
      )}
      {section === "Eval policy" &&
        data &&
        Array.isArray(data.rules) &&
        classifierName(data.classifier) && (
          <Comparisons
            key={revision}
            apiCall={apiCall}
            model={classifierName(data.classifier)}
            mode={classifierMode(data.classifier)}
            rules={data.rules}
          />
        )}
    </Card>
  );
}

function Comparisons({
  apiCall,
  model,
  mode,
  rules,
}: {
  apiCall: AdminApi;
  model: string;
  mode: ReturnType<typeof classifierMode>;
  rules: PolicyRule[];
}) {
  const { t } = useAdminLocale();
  const [report, setReport] =
    useState<ReturnType<typeof summarizeComparisons>>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    setLoading(true);
    setError("");
    setReport(undefined);
    try {
      const { decisions } = await apiCall("/v1/decisions?limit=200");
      if (!Array.isArray(decisions)) throw new Error(t("Unavailable"));
      setReport(summarizeComparisons(decisions, model, rules, mode));
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setLoading(false);
    }
  }
  return (
    <div>
      <Button icon={<IconHistogram />} loading={loading} onClick={load}>
        {t("Compare recent decisions")}
      </Button>
      {error && <Banner type="danger" description={error} />}
      {report && (
        <>
          <p>
            {model} · {mode === "chat" ? t("Chat model") : t("Decision model")}{" "}
            · {t("Latest 200 decisions")}
          </p>
          <p>
            {t("Compared")} {report.samples} · {t("Unavailable")}{" "}
            {report.unavailable}
            {report.meanMs !== undefined &&
              " · " + t("Mean latency") + " " + report.meanMs + " ms"}
          </p>
          {report.rules.length > 0 && (
            <>
              <p>
                {t("Rule differences are relative to the original assessment.")}
              </p>
              {report.rules.map((row) => (
                <p key={row.id} style={{ overflowWrap: "anywhere" }}>
                  {row.text}
                  <br />
                  {t("Compared")} {row.samples} · {t("Missed matches")}{" "}
                  {row.missed} · {t("Extra matches")} {row.extra}
                </p>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}

function Rules({ initial }: { initial: string[] }) {
  const { t } = useAdminLocale();
  const [count, setCount] = useState(Math.max(1, initial.length));
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <Form.TextArea
          key={index}
          field={`rules[${index}]`}
          label={`${t("Rule")} ${index + 1}`}
          maxLength={500}
          initValue={initial[index] ?? ""}
        />
      ))}
      {count < 20 && (
        <Button
          icon={<IconPlus />}
          htmlType="button"
          onClick={() => setCount(count + 1)}
        >
          {t("Add rule")}
        </Button>
      )}
    </>
  );
}

import { fieldError } from "../../shared/validation.ts";
import { useEffect, useState } from "react";
import { Banner, Button, Card, Modal, Form } from "@douyinfe/semi-ui-19";
import { errorMessage } from "../../shared/api.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminApi, AdminAction, Json } from "../../shared/types.ts";
import { when } from "../../shared/types.ts";
import {
  budgetInput,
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
  Runtime: "/v1/runtime",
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
        setRevision((n) => n + 1);
      },
      t(section) + " · " + t("Saved"),
      false
    );
  }
  function submit(fields: Json) {
    if (!data || busy || quiesced) return;
    const field = (key: string) => String(fields[key] ?? "");
    setError("");
    try {
      switch (section) {
        case "Background budget":
          void save(budgetInput(field("dailyTokens"), field("thresholds")));
          break;
        case "Eval policy":
          void save(
            policyInput(
              field("acceptMode"),
              Array.isArray(fields.rules) ? fields.rules.map(String) : []
            )
          );
          break;
        case "Agent defaults": {
          const patch = Object.fromEntries(
            flags
              .filter((key) => data[key] !== Boolean(fields[key]))
              .map((key) => [key, Boolean(fields[key])])
          );
          if (Object.keys(patch).length) void save(patch);
          break;
        }
        case "Default permissions": {
          const { mode, confirm } = permissionChange(field("mode"));
          if (confirm)
            Modal.confirm({
              title: t("Bypass permissions?"),
              content: t(
                "New sessions can run commands without approval, command guards or sandbox protection."
              ),
              okType: "danger",
              okText: t("Enable bypass"),
              cancelText: t("Cancel"),
              onOk: () => save({ mode }),
            });
          else void save({ mode });
          break;
        }
        case "Runtime":
          void save({ runtime: field("runtime") });
          break;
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
              {t("Remaining tokens")} · {String(budget.remainingTokens ?? "—")}
              <br />
              {t("Resets")} · {when(String(budget.resetsAt), language)}
            </p>
            <Form.Input
              field="dailyTokens"
              label={t("Daily tokens (0 pauses automatic work)")}
              inputMode="numeric"
              validate={(v) => fieldError(t, () => budgetInput(v ?? "", ""))}
              initValue={String(budget.dailyTokens)}
            />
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
      case "Runtime":
        if (value.active !== "pi" && value.active !== "dsh") return null;
        return (
          <>
            <p>
              {t("Active runtime")} · {value.active}
            </p>
            {value.source === "env" && (
              <p>{t("THEBE_RUNTIME overrides the saved runtime.")}</p>
            )}
            <Form.Select
              field="runtime"
              label={t("Runtime")}
              initValue={
                value.configured === "pi" || value.configured === "dsh"
                  ? value.configured
                  : value.active
              }
              optionList={[
                { value: "pi", label: "Pi" },
                { value: "dsh", label: "DSH" },
              ]}
            />
          </>
        );
    }
  }
  const inputs = data && controls(data);
  return (
    <Card title={t(section)}>
      {error && <Banner type="danger" description={error} />}
      {inputs ? (
        <Form
          trigger="blur"
          key={revision}
          onSubmit={submit}
          disabled={busy || quiesced}
        >
          {inputs}
          <div className="dialog-actions">
            <Button theme="solid" htmlType="submit" disabled={busy || quiesced}>
              {t("Save")}
            </Button>
          </div>
        </Form>
      ) : (
        !error && <p>{data ? t("Unavailable") : t("Loading…")}</p>
      )}
    </Card>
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
        <Button htmlType="button" onClick={() => setCount(count + 1)}>
          {t("Add rule")}
        </Button>
      )}
    </>
  );
}

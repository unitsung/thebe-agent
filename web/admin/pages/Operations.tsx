import { useEffect, useState } from "react";
import { Banner, Button, Card, Modal } from "@douyinfe/semi-ui-19";
import { errorMessage } from "../shared/api.ts";
import { useAdminLocale } from "../shared/locale.tsx";
import type { AdminApi, AdminAction, Json } from "../shared/types.ts";
import { when } from "../shared/types.ts";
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
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || busy || quiesced) return;
    const fields = new FormData(event.currentTarget);
    const field = (key: string) => String(fields.get(key) ?? "");
    setError("");
    try {
      switch (section) {
        case "Background budget":
          void save(budgetInput(field("dailyTokens"), field("thresholds")));
          break;
        case "Eval policy":
          void save(
            policyInput(field("acceptMode"), fields.getAll("rule").map(String))
          );
          break;
        case "Agent defaults": {
          const patch = Object.fromEntries(
            flags
              .filter((key) => data[key] !== fields.has(key))
              .map((key) => [key, fields.has(key)])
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
            <label>
              {t("Daily tokens (0 pauses automatic work)")}
              <input
                type="number"
                name="dailyTokens"
                min="0"
                step="1"
                required
                defaultValue={budget.dailyTokens}
              />
            </label>
            <label>
              {t("Alert ratios (comma separated, up to 1)")}
              <input
                name="thresholds"
                defaultValue={budget.thresholds.join(", ")}
              />
            </label>
          </>
        );
      }
      case "Eval policy": {
        if (!Array.isArray(value.rules) || typeof value.acceptMode !== "string")
          return null;
        return (
          <>
            <label>
              {t("Evaluation mode")}
              <select name="acceptMode" defaultValue={value.acceptMode}>
                {["off", "observe", "auto"].map((mode) => (
                  <option key={mode} value={mode}>
                    {t(
                      mode === "off"
                        ? "Off"
                        : mode === "observe"
                          ? "Observe only"
                          : "Automatic"
                    )}
                  </option>
                ))}
              </select>
            </label>
            <p className="help">
              {t("Automatic mode can start work. Clear a rule to remove it.")}
            </p>
            <Rules initial={value.rules.map((rule) => String(rule.text))} />
          </>
        );
      }
      case "Agent defaults":
        if (!flags.every((key) => typeof value[key] === "boolean")) return null;
        return flags.map((key) => (
          <label className="check" key={key}>
            <input
              name={key}
              type="checkbox"
              defaultChecked={value[key] === true}
            />
            {t(labels[key])}
          </label>
        ));
      case "Default permissions":
        if (
          typeof value.mode !== "string" ||
          !permissionModes.includes(value.mode)
        )
          return null;
        return (
          <label>
            {t("Permission mode")}
            <select name="mode" defaultValue={value.mode}>
              {permissionModes.map((mode) => (
                <option value={mode} key={mode}>
                  {t(permissionLabels[mode] ?? mode)}
                </option>
              ))}
            </select>
          </label>
        );
      case "Runtime":
        if (value.active !== "pi" && value.active !== "dsh") return null;
        return (
          <>
            <p>
              {t("Active runtime")} · {value.active}
            </p>
            {value.source === "env" && (
              <p className="help">
                {t("THEBE_RUNTIME overrides the saved runtime.")}
              </p>
            )}
            <label>
              {t("Runtime")}
              <select
                name="runtime"
                defaultValue={
                  value.configured === "pi" || value.configured === "dsh"
                    ? value.configured
                    : value.active
                }
              >
                <option value="pi">Pi</option>
                <option value="dsh">DSH</option>
              </select>
            </label>
          </>
        );
    }
  }
  const inputs = data && controls(data);
  return (
    <Card className="admin-card" title={t(section)}>
      {error && <Banner type="danger" description={error} />}
      {inputs ? (
        <form key={revision} onSubmit={submit}>
          <fieldset
            disabled={busy || quiesced}
            className="dialog-form operation-fields"
          >
            {inputs}
            <Button theme="solid" htmlType="submit" disabled={busy || quiesced}>
              {t("Save")}
            </Button>
          </fieldset>
        </form>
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
        <label key={index}>
          {t("Rule")} {index + 1}
          <textarea
            name="rule"
            maxLength={500}
            defaultValue={initial[index] ?? ""}
          />
        </label>
      ))}
      {count < 20 && (
        <Button htmlType="button" onClick={() => setCount(count + 1)}>
          {t("Add rule")}
        </Button>
      )}
    </>
  );
}

import { useState, useEffect, useRef } from "react";
import {
  Form,
  Button,
  Input,
  Select,
  Typography,
  useFormApi,
  useFormState,
} from "@douyinfe/semi-ui-19";
import { IconPlus, IconRefresh, IconPlay } from "@douyinfe/semi-icons";
import type {
  RuntimeProvider,
  RuntimeModel,
  RuntimeModelRef,
  RuntimeProviderConfiguration,
} from "../../../../src/agent/runtime/interface.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { pathName, type AdminApi } from "../../shared/types.ts";
import { fieldError } from "../../shared/validation.ts";
import { matchesOption, option } from "../../shared/options.tsx";
import { ProviderIcon } from "./ModelSelect.tsx";
import {
  distinctBy,
  providerModelIds,
  providerUrl,
  type ProviderDraft,
} from "./model-settings.ts";

export function ProviderModels({
  provider,
  api,
  busy,
  custom,
  config,
  discovered,
  setDiscovered,
  current,
}: {
  provider?: RuntimeProvider;
  api: AdminApi;
  busy: boolean;
  custom: boolean;
  config?: RuntimeProviderConfiguration | null;
  discovered: RuntimeModel[];
  setDiscovered: (rows: RuntimeModel[]) => void;
  current: RuntimeModelRef | null;
}) {
  const { t } = useAdminLocale();
  const form = useFormApi<ProviderDraft>();
  const values = useFormState<ProviderDraft>().values ?? form.getValues();
  const id = provider?.id ?? values.providerId?.trim() ?? "";
  const ids = values.modelIds ?? [];
  const [manual, setManual] = useState("");
  const [candidate, choose] = useState("");
  const [pending, setPending] = useState<"fetch" | "test">();
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const generation = useRef(0);
  const rows = distinctBy(
    [
      ...discovered,
      ...ids.map((modelId) => ({
        providerId: id,
        modelId,
        displayName: config?.models.find((m) => m.id === modelId)?.name,
      })),
    ],
    (m) => m.modelId
  );
  const selected =
    rows.find((m) => m.modelId === candidate) ??
    rows.find(
      (m) =>
        m.modelId === current?.modelId && m.providerId === current.providerId
    ) ??
    rows[0];
  const options = rows.map((m) =>
    option(
      m.modelId,
      m.displayName && m.displayName !== m.modelId
        ? m.displayName + " · " + m.modelId
        : m.modelId,
      <ProviderIcon id={id} model={m.modelId} />
    )
  );
  const disabled = busy || !!pending;

  useEffect(() => {
    setDiscovered([]);
    setResult("");
    setError("");
    setPending(undefined);
    choose("");
    if (!custom && provider) {
      const epoch = generation.current;
      void api("/v1/model?provider=" + pathName(provider.id) + "&all=true")
        .then((data) => {
          if (generation.current === epoch)
            setDiscovered(
              distinctBy(data.models as RuntimeModel[], (m) => m.modelId)
            );
        })
        .catch(() => {
          if (generation.current === epoch) setError("Could not fetch models.");
        });
    }
    return () => {
      generation.current++;
    };
  }, [
    api,
    custom,
    id,
    provider,
    setDiscovered,
    values.baseUrl,
    values.api,
    values.apiKey,
  ]);

  async function check(modelId?: string) {
    if (disabled) return;
    const epoch = ++generation.current;
    setError("");
    setResult("");
    const urlError = custom
      ? fieldError(t, () => providerUrl(values.baseUrl))
      : "";
    if (urlError) {
      setError(urlError);
      return;
    }
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(id)) {
      setError("Invalid provider ID.");
      return;
    }
    const key = values.apiKey?.trim();
    const same =
      config &&
      config.api === values.api &&
      config.baseUrl.replace(/\/+$/, "") ===
        providerUrl(values.baseUrl).href.replace(/\/+$/, "");
    if (config && !same && !key) {
      setError("Enter a new API key when changing hosts.");
      return;
    }
    if (!custom && key) {
      setError("Save the API key before testing this provider.");
      return;
    }
    setPending(modelId ? "test" : "fetch");
    const path = "/v1/provider/" + pathName(id);
    try {
      const savedModel =
        modelId && same && !key && config.models.some((m) => m.id === modelId);
      const data =
        custom && !savedModel
          ? await api(path + "/check", "POST", {
              api: values.api,
              baseUrl: values.baseUrl.trim(),
              apiKey: key || undefined,
              modelId,
            })
          : modelId
            ? await api(path + "/test?model=" + pathName(modelId), "POST")
            : await api("/v1/model?provider=" + pathName(id) + "&refresh=true");
      if (epoch !== generation.current) return;
      if (modelId) {
        if (typeof data.latencyMs !== "number") throw new Error();
        setResult(t("Model replied.") + " · " + data.latencyMs + " ms");
      } else {
        const list = distinctBy(
          (data.models as RuntimeModel[]).filter(
            (m) => m.providerId === id && m.modelId
          ),
          (m) => m.modelId
        );
        setDiscovered(list);
        if (!list.length) setError("No models returned.");
        else setResult(t("Models found") + " · " + list.length);
      }
    } catch {
      if (epoch === generation.current)
        setError(
          modelId
            ? "Model test failed. Check the endpoint, API key and model ID."
            : "Could not fetch models."
        );
    } finally {
      if (epoch === generation.current) setPending(undefined);
    }
  }
  function add() {
    const modelId = manual.trim();
    if (!modelId) return;
    if (ids.includes(modelId)) {
      setError("Model already added.");
      return;
    }
    form.setValue("modelIds", [...ids, modelId]);
    choose(modelId);
    setManual("");
    setError("");
    setResult("");
  }
  const search = {
    filter: matchesOption,
    searchPosition: "dropdown",
    searchPlaceholder: t("Search models by name or ID"),
  };
  return (
    <div className="field-wide provider-models">
      <div className="row-actions">
        <strong>
          {t(custom ? "Model IDs" : "Pi model catalog")} ·{" "}
          {custom ? ids.length : rows.length}
        </strong>
        <Button
          htmlType="button"
          icon={<IconRefresh />}
          loading={pending === "fetch"}
          disabled={disabled}
          onClick={() => void check()}
        >
          {t("Fetch models")}
        </Button>
      </div>
      {custom && (
        <>
          <Form.Select
            field="modelIds"
            noLabel
            aria-label={t("Model IDs")}
            style={{ width: "100%" }}
            multiple
            maxTagCount={3}
            max={500}
            {...search}
            placeholder={t("Select models")}
            optionList={options}
            validate={(v) =>
              fieldError(t, () => {
                const next = providerModelIds(v);
                if (
                  current?.providerId === id &&
                  !next.includes(current.modelId)
                )
                  throw new Error("Switch the main model before removing it.");
              })
            }
          />
          <div className="toolbar-controls">
            <Input
              aria-label={t("Model ID")}
              placeholder={t("Enter a model ID")}
              value={manual}
              onChange={setManual}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  add();
                }
              }}
            />
            <Button
              htmlType="button"
              icon={<IconPlus />}
              disabled={disabled || !manual.trim() || ids.length >= 500}
              onClick={add}
            >
              {t("Add model")}
            </Button>
          </div>
        </>
      )}
      <div className="toolbar-controls">
        <Select
          {...search}
          aria-label={t("Model to test")}
          placeholder={t("Model to test")}
          value={selected?.modelId}
          optionList={options}
          disabled={disabled}
          onChange={(v) => {
            choose(String(v));
            setResult("");
            setError("");
          }}
        />
        <Button
          htmlType="button"
          icon={<IconPlay />}
          loading={pending === "test"}
          disabled={disabled || !selected}
          onClick={() => void check(selected?.modelId)}
        >
          {t("Test model")}
        </Button>
      </div>
      {(error || result) && (
        <Typography.Text role="status" type={error ? "danger" : "success"}>
          {error ? t(error) : result}
        </Typography.Text>
      )}
    </div>
  );
}

import { fieldError, httpUrl } from "../../shared/validation.ts";
import { PageAction } from "../../shell/PageActions.tsx";
import { useEffect, useState, useRef } from "react";
import {
  Banner,
  Button,
  Card,
  Form,
  Select,
  SideSheet,
  Spin,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  IconRefresh,
  IconPlus,
  IconSave,
  IconPlay,
} from "@douyinfe/semi-icons";
import { matchesOption, option } from "../../shared/options.tsx";
import { ModelSelect, ProviderIcon } from "./ModelSelect.tsx";
import { ProviderModels } from "./ProviderModels.tsx";
import type {
  RuntimeModel,
  RuntimeModelRef,
  RuntimeProvider,
  RuntimeProviderConfiguration,
} from "../../../../src/agent/runtime/interface.ts";
import { AdminApiError, errorMessage } from "../../shared/api.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import {
  pathName,
  type AdminAction,
  type AdminApi,
} from "../../shared/types.ts";
import {
  modelKey,
  distinctBy,
  providerUrl,
  providerPayload,
  type ProviderDraft,
} from "./model-settings.ts";

type Props = { apiCall: AdminApi; action: AdminAction; busy: boolean };
type Catalog = {
  providers: RuntimeProvider[];
  models: RuntimeModel[];
  current: RuntimeModelRef | null;
};
const modelPath = "/v1/main-session/model";
const providerPath = (id: string) => "/v1/provider/" + pathName(id);
const providerName = (provider: RuntimeProvider) =>
  provider.displayName || provider.id;

export function Models({
  apiCall,
  action,
  busy,
  updatedAt,
}: Props & { updatedAt: Date | null }) {
  const { t } = useAdminLocale();
  const [catalog, setCatalog] = useState<Catalog>();
  const [error, setError] = useState("");
  const [revision, reload] = useState(0);
  const [providerId, selectProvider] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [draft, selectModel] = useState<string>();
  const [latency, setLatency] = useState<number>();

  useEffect(() => {
    let active = true;
    setError("");
    setCatalog(undefined);
    setLatency(undefined);
    void Promise.all([
      apiCall("/v1/provider?all=true"),
      apiCall("/v1/model"),
      apiCall(modelPath),
    ])
      .then(([providers, models, selection]) => {
        if (!active) return;
        const rows = distinctBy(
          providers.providers as RuntimeProvider[],
          (p) => p.id
        );
        rows.sort(
          (a, b) =>
            Number(b.authStatus === "connected") -
              Number(a.authStatus === "connected") ||
            providerName(a).localeCompare(providerName(b))
        );
        setCatalog({
          providers: rows,
          models: distinctBy(models.models as RuntimeModel[], modelKey),
          current: selection.model as RuntimeModelRef | null,
        });
      })
      .catch((reason) => {
        if (active) setError(errorMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [apiCall, updatedAt, revision]);

  if (error)
    return (
      <Banner
        type="danger"
        description={error}
        closeIcon={null}
        fullMode={false}
        icon={null}
      >
        <Button icon={<IconRefresh />} onClick={() => reload(revision + 1)}>
          {t("Retry")}
        </Button>
      </Banner>
    );
  if (!catalog) return <Spin />;
  const { providers, models, current } = catalog;
  const currentKey = current && modelKey(current);
  const active = models.find((m) => modelKey(m) === currentKey);
  const selected =
    models.find((m) => modelKey(m) === draft) ?? active ?? models[0];
  const provider =
    providers.find((p) => p.id === (providerId ?? current?.providerId)) ??
    providers[0];
  const label = (model: RuntimeModel) => {
    const owner = providers.find((p) => p.id === model.providerId);
    return (
      (owner ? providerName(owner) : model.providerId) +
      " / " +
      (model.displayName || model.modelId)
    );
  };
  async function test(model: RuntimeModel) {
    setLatency(undefined);
    await action(
      async () => {
        try {
          const result = await apiCall(
            providerPath(model.providerId) +
              "/test?model=" +
              pathName(model.modelId),
            "POST"
          );
          if (typeof result.latencyMs === "number")
            setLatency(result.latencyMs);
        } catch (reason) {
          if (
            reason instanceof AdminApiError &&
            [400, 502].includes(reason.status)
          )
            throw new Error(
              t("Model test failed. Check the endpoint, API key and model ID.")
            );
          throw reason;
        }
      },
      t("Model replied."),
      false
    );
  }
  async function saveModel({ providerId, modelId }: RuntimeModelRef) {
    if (
      await action(
        () => apiCall(modelPath, "PUT", { providerId, modelId }),
        t("Main session model saved."),
        false
      )
    ) {
      selectModel(undefined);
      setCatalog({ providers, models, current: { providerId, modelId } });
    }
  }
  return (
    <>
      <Card title={t("Main session model")}>
        <div className="quick-links">
          {current && !active && (
            <Banner
              type="warning"
              closeIcon={null}
              description={
                t("Current model unavailable") +
                " · " +
                current.providerId +
                " / " +
                current.modelId
              }
            />
          )}
          {selected ? (
            <>
              <div className="toolbar-controls">
                <ModelSelect
                  models={models}
                  providers={providers}
                  disabled={busy}
                  value={modelKey(selected)}
                  onChange={(key) => {
                    selectModel(key);
                    setLatency(undefined);
                  }}
                />
                <PageAction
                  label={t("Test model")}
                  icon={<IconPlay />}
                  disabled={busy}
                  onClick={() => void test(selected)}
                />
              </div>
              <div className="row-actions">
                {modelKey(selected) === currentKey ? (
                  <Tag color="green">{t("Current model")}</Tag>
                ) : (
                  <Button
                    theme="solid"
                    disabled={busy}
                    onClick={() => void saveModel(selected)}
                  >
                    {t("Set as main model")}
                  </Button>
                )}
                {active && modelKey(selected) !== currentKey && (
                  <Typography.Text type="secondary">
                    {t("Current model")} · {label(active)}
                  </Typography.Text>
                )}
                <Typography.Text type="tertiary">
                  {selected.modelId}
                </Typography.Text>
                {latency !== undefined && <Tag color="green">{latency} ms</Tag>}
              </div>
            </>
          ) : (
            <Typography.Text type="secondary">
              {t("Configure a provider below to make models available.")}
            </Typography.Text>
          )}
        </div>
      </Card>
      <Card
        title={t("Provider") + " · " + providers.length}
        headerExtraContent={
          <PageAction
            label={t("Custom provider")}
            icon={<IconPlus />}
            disabled={busy}
            onClick={() => setAdding(true)}
          />
        }
      >
        <div className="toolbar-controls">
          <Select
            filter={matchesOption}
            searchPosition="dropdown"
            searchPlaceholder={t("Search providers by name or ID")}
            aria-label={t("Provider")}
            disabled={busy}
            placeholder={t("Select provider")}
            value={provider?.id}
            optionList={[
              option(
                "+",
                t("Custom provider"),
                <span className="catalog-icon">
                  <IconPlus />
                </span>,
                "custom"
              ),
              ...providers.map((p) =>
                option(
                  p.id,
                  providerName(p) === p.id
                    ? p.id
                    : providerName(p) + " · " + p.id,
                  <ProviderIcon id={p.id} />
                )
              ),
            ]}
            onChange={(id) =>
              id === "+" ? setAdding(true) : selectProvider(String(id))
            }
          />
          {provider && (
            <Tag color={provider.authStatus === "connected" ? "green" : "grey"}>
              {t(
                provider.authStatus === "connected"
                  ? "Configured"
                  : provider.authStatus === "error"
                    ? "Unavailable"
                    : "Not configured"
              )}
            </Tag>
          )}
        </div>
        {provider && (
          <ProviderEditor
            key={provider.id}
            apiCall={apiCall}
            action={action}
            busy={busy}
            provider={provider}
            providers={providers}
            current={current}
            saved={(id) => {
              selectProvider(id);
              selectModel(undefined);
              reload(revision + 1);
            }}
          />
        )}
      </Card>
      <SideSheet
        title={t("Add custom provider")}
        visible={adding}
        width="min(600px, 100vw)"
        maskClosable={false}
        onCancel={() => {
          if (!busy) setAdding(false);
        }}
      >
        {adding && (
          <ProviderEditor
            apiCall={apiCall}
            action={action}
            busy={busy}
            providers={providers}
            current={current}
            cancel={() => setAdding(false)}
            saved={(id) => {
              setAdding(false);
              selectProvider(id);
              reload(revision + 1);
            }}
          />
        )}
      </SideSheet>
    </>
  );
}

function ProviderEditor({
  apiCall,
  action,
  busy,
  provider,
  providers,
  current,
  saved,
  cancel,
}: Props & {
  provider?: RuntimeProvider;
  providers: RuntimeProvider[];
  current: RuntimeModelRef | null;
  saved: (id: string) => void;
  cancel?: () => void;
}) {
  const { t } = useAdminLocale();
  const [config, setConfig] = useState<RuntimeProviderConfiguration | null>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [discovered, setDiscovered] = useState<RuntimeModel[]>([]);
  const submitting = useRef(false);
  const duplicate = (id: string) =>
    providers.some((p) => p.id.toLowerCase() === id.toLowerCase());
  useEffect(() => {
    if (!provider) return;
    let active = true;
    setError("");
    void apiCall(providerPath(provider.id) + "/config")
      .then((result) => {
        if (active) setConfig(result as RuntimeProviderConfiguration);
      })
      .catch((reason) => {
        if (!active) return;
        if (reason instanceof AdminApiError && reason.status === 404)
          setConfig(null);
        else setError(errorMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [provider, apiCall, retry]);
  if (error)
    return (
      <div className="row-actions">
        {error}
        <Button icon={<IconRefresh />} onClick={() => setRetry(retry + 1)}>
          {t("Retry")}
        </Button>
      </div>
    );
  if (provider && config === undefined) return <Spin />;
  const custom = !provider || !!config;
  const canSave = custom || provider?.authMethods?.includes("apiKey");
  async function submit(values: ProviderDraft) {
    if (!canSave || submitting.current) return;
    submitting.current = true;
    try {
      const id = provider?.id ?? values.providerId?.trim() ?? "";
      if (
        await action(
          async () => {
            if (!provider && duplicate(id))
              throw new Error(t("Provider ID already exists."));
            if (!custom)
              return apiCall(providerPath(id) + "/api-key", "POST", {
                apiKey: values.apiKey?.trim(),
              });
            let body;
            try {
              body = providerPayload(values, config ?? undefined, discovered);
            } catch (reason) {
              throw new Error(t(errorMessage(reason)), { cause: reason });
            }
            if (
              current?.providerId === id &&
              !body.models.some((m) => m.id === current.modelId)
            )
              throw new Error(t("Switch the main model before removing it."));
            return apiCall(providerPath(id) + "/config", "PUT", {
              ...body,
              ...(!provider ? { createOnly: true } : {}),
            });
          },
          t("Provider saved."),
          false
        )
      )
        saved(id);
    } finally {
      submitting.current = false;
    }
  }
  return (
    <Form<ProviderDraft>
      trigger="blur"
      className="mcp-form"
      onSubmit={submit}
      disabled={busy}
      initValues={{
        name: config?.name,
        api: config?.api ?? "openai-completions",
        baseUrl: config?.baseUrl ?? "",
        modelIds: [
          ...new Set(
            config?.models.map((model) => model.id.trim()).filter(Boolean)
          ),
        ],
      }}
    >
      {!provider && (
        <Form.Input
          field="providerId"
          label={t("Provider ID")}
          placeholder="magpie"
          validate={(v) =>
            !v?.trim()
              ? t("Required field")
              : !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(v.trim())
                ? t("Invalid provider ID.")
                : duplicate(v.trim())
                  ? t("Provider ID already exists.")
                  : ""
          }
        />
      )}
      {custom && (
        <>
          <Form.Input
            field="name"
            label={t("Name")}
            placeholder={provider?.id ?? "Magpie"}
          />
          <Form.Select
            field="api"
            motion={false}
            label={t("API format")}
            style={{ width: "100%" }}
            optionList={[
              { value: "openai-completions", label: "OpenAI Chat Completions" },
              { value: "openai-responses", label: "OpenAI Responses" },
              { value: "anthropic-messages", label: "Anthropic Messages" },
              { value: "google-generative-ai", label: "Google Generative AI" },
            ]}
          />
          <Form.Input
            field="baseUrl"
            label={t("Server URL")}
            placeholder="https://example.com/v1"
            validate={(v) => fieldError(t, () => providerUrl(v))}
          />
        </>
      )}
      {canSave ? (
        <Form.Input
          field="apiKey"
          fieldClassName={!provider || !custom ? "field-wide" : undefined}
          mode="password"
          autoComplete="new-password"
          label={t("API key")}
          validate={(key, fields) => {
            if (key?.trim()) return "";
            if (!custom) return t("Required field");
            const url = httpUrl(fields.baseUrl);
            return config &&
              url &&
              new URL(config.baseUrl).origin !== url.origin
              ? t("Enter a new API key when changing hosts.")
              : "";
          }}
          placeholder={
            config ? t("Leave blank to keep the saved key") : undefined
          }
        />
      ) : (
        <Typography.Paragraph>
          {t("Sign in to this provider from the App.")}
        </Typography.Paragraph>
      )}
      <ProviderModels
        provider={provider}
        api={apiCall}
        busy={busy}
        custom={custom}
        config={config}
        discovered={discovered}
        setDiscovered={setDiscovered}
        current={current}
      />
      {canSave && (
        <div className="form-actions">
          <Button
            icon={<IconSave />}
            theme="solid"
            htmlType="submit"
            disabled={busy}
          >
            {t("Save provider")}
          </Button>
          {cancel && (
            <Button htmlType="button" disabled={busy} onClick={cancel}>
              {t("Cancel")}
            </Button>
          )}
          {location.protocol === "http:" && (
            <Typography.Text type="tertiary">
              {t("Only enter keys over HTTP on a trusted network.")}
            </Typography.Text>
          )}
        </div>
      )}
    </Form>
  );
}

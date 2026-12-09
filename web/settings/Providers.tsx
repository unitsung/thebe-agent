import React, { useEffect, useState } from "react";
import {
  Banner,
  Button,
  Input,
  Select,
  Space,
  Tag,
  TextArea,
  Typography,
} from "../semi/index.ts";
import { useI18n } from "../i18n/index.ts";
import type { AgentClient } from "../lib/agent-client.ts";
import { confirmDialog } from "../semi/confirm.tsx";
import {
  Feedback,
  Field,
  Loaded,
  RestartCoreButton,
  Section,
  useAction,
  useLoader,
} from "./ui.tsx";

const productApis = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
] as const;
const providerStatus: Record<string, string> = {
  connected: "已连接",
  missing: "未连接",
  error: "连接异常",
};

function safeAuthLink(value: unknown): string | undefined {
  try {
    const url = new URL(value as string);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

interface Provider {
  id: string;
  displayName?: string;
  authMethods?: string[];
  authStatus?: string;
  oauthPending?: boolean;
}

interface ProviderPending {
  deviceCode?: { verificationUri?: string; userCode?: string };
  url?: string;
  instructions?: string;
}

interface ProviderAuthorization extends ProviderPending {
  connected?: boolean;
}

function ProviderAuth({
  client,
  provider,
  onChanged,
}: {
  client: AgentClient;
  provider: Provider;
  onChanged: () => Promise<void>;
}): React.JSX.Element {
  const { t } = useI18n();
  const action = useAction();
  const [key, setKey] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState<ProviderAuthorization | null>(null);
  const { id, authMethods = [], authStatus, oauthPending } = provider;
  const deviceLink = safeAuthLink(pending?.deviceCode?.verificationUri);
  const browserLink = safeAuthLink(pending?.url);

  async function run<T>(
    fn: () => Promise<T>,
    message: string | ((result: T) => string)
  ) {
    const result = await action.run(fn, message);
    if (result.ok) await onChanged();
    return result;
  }

  async function authorize() {
    const result = await run(
      () => client.authorizeProvider(id),
      (response) =>
        response.connected ? t("提供商已连接") : t("请在提供商网页完成授权")
    );
    if (result.ok) setPending(result.result.pending ? result.result : null);
  }

  async function saveKey(event: React.FormEvent) {
    event.preventDefault();
    const result = await run(
      () => client.saveProviderApiKey(id, key.trim()),
      t("API 密钥已保存到 Core")
    );
    if (result.ok) setKey("");
  }

  async function complete(event: React.FormEvent) {
    event.preventDefault();
    const result = await run(
      () => client.submitProviderCallback(id, code.trim()),
      t("授权信息已提交")
    );
    if (result.ok) {
      setPending(null);
      setCode("");
    }
  }

  return (
    <Section
      title={provider.displayName || id}
      actions={<Tag>{t(providerStatus[authStatus ?? ""] ?? "状态未知")}</Tag>}
    >
      <Feedback message={action.message} error={action.error} />
      {authMethods.includes("apiKey") ? (
        <form className="st-form" onSubmit={saveKey}>
          <Field label={t("API 密钥")}>
            <Input
              mode="password"
              autoComplete="off"
              value={key}
              onChange={setKey}
              aria-label={t("API 密钥")}
            />
          </Field>
          <Button
            htmlType="submit"
            loading={action.busy}
            disabled={!key.trim()}
          >
            {t("保存 API 密钥")}
          </Button>
        </form>
      ) : null}
      {authMethods.includes("oauth") ? (
        <div className="st-stack">
          <Space wrap>
            <Button onClick={() => void authorize()} loading={action.busy}>
              {t("开始 OAuth 登录")}
            </Button>
            {browserLink ? (
              <a href={browserLink} target="_blank" rel="noopener noreferrer">
                {t("打开授权页面")}
              </a>
            ) : null}
            {deviceLink ? (
              <a href={deviceLink} target="_blank" rel="noopener noreferrer">
                {t("打开设备验证页面")}
              </a>
            ) : null}
          </Space>
          {deviceLink && pending?.deviceCode?.userCode ? (
            <p>
              {t("设备验证码")} <code>{pending.deviceCode.userCode}</code>
            </p>
          ) : null}
          {pending?.instructions ? <p>{pending.instructions}</p> : null}
          {authStatus !== "connected" && (pending || oauthPending) ? (
            <form className="st-form" onSubmit={complete}>
              <Field label={t("授权回调 URL 或验证码")}>
                <Input
                  value={code}
                  onChange={setCode}
                  aria-label={t("授权回调 URL 或验证码")}
                  autoComplete="off"
                />
              </Field>
              <Space wrap>
                <Button
                  htmlType="submit"
                  disabled={!code.trim()}
                  loading={action.busy}
                >
                  {t("提交授权信息")}
                </Button>
                <Button onClick={() => void onChanged()}>
                  {t("检查连接")}
                </Button>
              </Space>
            </form>
          ) : null}
        </div>
      ) : (
        <p>{t("当前运行时的此提供商未开放 OAuth 登录。")}</p>
      )}
      {authStatus === "connected" || oauthPending ? (
        <Button
          type="danger"
          disabled={action.busy}
          onClick={() => {
            void (async () => {
              const ok = await confirmDialog({
                title: t("退出 {name} 并移除 Core 保存的凭据？", {
                  name: provider.displayName || id,
                }),
                okText: t("退出登录"),
                cancelText: t("取消"),
              });
              if (!ok) return;
              const result = await run(
                () => client.logoutProvider(id),
                t("已退出提供商")
              );
              if (result.ok) setPending(null);
            })();
          }}
        >
          {t("退出登录")}
        </Button>
      ) : null}
    </Section>
  );
}

interface ProviderModel {
  id: string;
  [key: string]: unknown;
}

interface ProviderConfig {
  providerId: string;
  baseUrl: string;
  api: string;
  name?: string;
  models: ProviderModel[];
}

function ProviderEndpoint({
  client,
  id,
  onChanged,
}: {
  client: AgentClient;
  id?: string;
  onChanged: (id: string) => Promise<void> | void;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<ProviderConfig>(async () => {
    if (!id)
      return { providerId: "", baseUrl: "", api: productApis[0], models: [] };
    try {
      return await client.getProviderConfig(id);
    } catch (error) {
      if ((error as { status?: number }).status === 404)
        return { providerId: id, baseUrl: "", api: productApis[0], models: [] };
      throw error;
    }
  });
  const action = useAction();
  const [changes, setChanges] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState(false);

  async function save(event: React.FormEvent, config: ProviderConfig) {
    event.preventDefault();
    const providerId = (changes.providerId ?? config.providerId).trim();
    const baseUrl = (changes.baseUrl ?? config.baseUrl).trim();
    const byId = new Map(config.models.map((item) => [item.id, item]));
    const modelText =
      changes.modelText ?? config.models.map((item) => item.id).join("\n");
    const models = Array.from(
      new Set(
        modelText
          .split(/\r?\n/)
          .map((value) => value.trim())
          .filter(Boolean)
      )
    ).map((modelId) => byId.get(modelId) ?? { id: modelId });
    const result = await action.run(
      () =>
        client.putProviderConfig(providerId, {
          baseUrl,
          api: changes.api ?? config.api,
          models,
          ...(config.name ? { name: config.name } : {}),
        }),
      t("提供商配置已保存")
    );
    if (result.ok) {
      setChanges({});
      await onChanged(providerId);
      void loader.reload();
    }
  }

  return (
    <Section
      title={t("自定义端点")}
      actions={
        <Button onClick={() => setExpanded((current) => !current)}>
          {expanded ? t("收起") : t("编辑配置")}
        </Button>
      }
    >
      {expanded ? (
        <>
          <Feedback message={action.message} error={action.error} />
          <Loaded loader={loader} label={t("提供商配置")}>
            {(config) => (
              <form
                className="st-form"
                onSubmit={(event) => void save(event, config)}
              >
                <Field label={t("提供商 ID")} required>
                  <Input
                    value={changes.providerId ?? config.providerId}
                    disabled={Boolean(id)}
                    onChange={(providerId) =>
                      setChanges({ ...changes, providerId })
                    }
                  />
                </Field>
                <Field label={t("基本 URL")} required>
                  <Input
                    value={changes.baseUrl ?? config.baseUrl}
                    onChange={(baseUrl) => setChanges({ ...changes, baseUrl })}
                  />
                </Field>
                <label className="st-stack">
                  {t("API 协议")}
                  <Select
                    style={{ width: "100%" }}
                    value={changes.api ?? config.api}
                    optionList={productApis.map((api) => ({
                      value: api,
                      label: api,
                    }))}
                    onChange={(api) =>
                      setChanges({ ...changes, api: String(api) })
                    }
                  />
                </label>
                <Field label={t("模型 ID（每行一个）")} required>
                  <TextArea
                    value={
                      changes.modelText ??
                      config.models.map((item) => item.id).join("\n")
                    }
                    onChange={(modelText) =>
                      setChanges({ ...changes, modelText })
                    }
                  />
                </Field>
                <Space wrap>
                  <Button htmlType="submit" loading={action.busy}>
                    {t("保存配置")}
                  </Button>
                  {id && config.baseUrl ? (
                    <Button
                      type="danger"
                      disabled={action.busy}
                      onClick={() => {
                        void (async () => {
                          const ok = await confirmDialog({
                            title: t("移除 {name} 的自定义配置和凭据？", {
                              name: id,
                            }),
                            okText: t("移除配置"),
                            cancelText: t("取消"),
                          });
                          if (!ok) return;
                          const result = await action.run(
                            () => client.deleteProviderConfig(id),
                            t("已移除自定义配置")
                          );
                          if (result.ok) void onChanged("");
                        })();
                      }}
                    >
                      {t("移除配置")}
                    </Button>
                  ) : null}
                </Space>
              </form>
            )}
          </Loaded>
        </>
      ) : null}
    </Section>
  );
}

const runtimeLabels: Record<string, string> = {
  dsh: "DeepSeek Harness",
  pi: "Pi",
};

interface RuntimeInfo {
  active?: string;
  configured?: string;
  source?: string;
  features?: {
    codemode?: boolean;
    ptc?: boolean;
    officeKit?: boolean;
    fork?: boolean;
    revert?: boolean;
    packages?: boolean;
    multiProvider?: boolean;
  };
  versions?: {
    pi?: string;
    dsh?: string;
  };
}

function RuntimeSection({
  client,
  onSwitched,
}: {
  client: AgentClient;
  onSwitched?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<RuntimeInfo>(() => client.getRuntime());
  const action = useAction();
  const [choice, setChoice] = useState("");

  useEffect(() => {
    if (loader.data) setChoice(loader.data.configured ?? "default");
  }, [loader.data]);

  async function save() {
    const next = choice === "default" ? null : choice;
    const result = await action.run(
      () => client.setRuntime(next),
      t("已切换运行时")
    );
    if (result.ok) {
      await loader.reload();
      onSwitched?.();
    }
  }

  return (
    <Section
      title={t("运行时")}
      hint={t("决定对话由哪个推理循环执行")}
      actions={
        <Button onClick={() => void loader.reload()}>{t("刷新")}</Button>
      }
    >
      <Loaded loader={loader} label={t("运行时")}>
        {(data) => (
          <div className="st-stack">
            <p>
              {t("当前运行时")}：{" "}
              <Tag color="blue">
                {runtimeLabels[data.active ?? ""] ?? data.active}
              </Tag>{" "}
              {data.versions?.pi ? (
                <Tag type="light">Pi {data.versions.pi}</Tag>
              ) : null}{" "}
              {data.versions?.dsh ? (
                <Tag type="light">DSH {data.versions.dsh}</Tag>
              ) : null}
            </p>
            {data.features ? (
              <Space wrap>
                <Tag
                  color={data.features.codemode ? "green" : "grey"}
                  type="light"
                >
                  {data.features.codemode
                    ? t("Code Mode 已就绪")
                    : t("Code Mode 不可用")}
                </Tag>
                {data.active === "dsh" ? (
                  <>
                    <Tag
                      color={data.features.ptc ? "green" : "grey"}
                      type="light"
                    >
                      {data.features.ptc
                        ? t("PTC (run_code) 已就绪")
                        : t("PTC 未启用")}
                    </Tag>
                    <Tag
                      color={data.features.officeKit ? "green" : "grey"}
                      type="light"
                    >
                      {data.features.officeKit
                        ? t("Office Kit 已就绪")
                        : t("Office Kit 未启用")}
                    </Tag>
                  </>
                ) : null}
                <Tag color={data.features.fork ? "green" : "grey"} type="light">
                  {data.features.fork
                    ? t("支持会话分叉/回退")
                    : t("不支持会话分叉/回退")}
                </Tag>
                <Tag
                  color={data.features.packages ? "green" : "grey"}
                  type="light"
                >
                  {data.features.packages
                    ? t("支持社区插件包")
                    : t("仅支持内置插件")}
                </Tag>
              </Space>
            ) : null}
            {data.source === "env" ? (
              <Banner
                fullMode={false}
                bordered
                closeIcon={null}
                type="warning"
                description={t(
                  "环境变量 THEBE_RUNTIME 已固定运行时；请修改环境变量后重启 Core 再切换。"
                )}
              />
            ) : null}
            <label className="st-stack">
              {t("切换运行时")}
              <Select
                style={{ width: "100%" }}
                value={choice}
                disabled={data.source === "env"}
                optionList={[
                  { value: "default", label: t("默认（DeepSeek Harness）") },
                  { value: "dsh", label: "DeepSeek Harness" },
                  { value: "pi", label: "Pi" },
                ]}
                onChange={(next) => setChoice(String(next))}
              />
            </label>
            <div className="st-actions">
              <Button
                theme="solid"
                onClick={() => void save()}
                loading={action.busy}
                disabled={data.source === "env"}
              >
                {t("切换")}
              </Button>
              <RestartCoreButton
                client={client}
                onRestarted={() => {
                  void loader.reload();
                  onSwitched?.();
                }}
                onStatus={(msg, isErr) => {
                  if (isErr) action.fail(msg);
                }}
              />
            </div>
            <Feedback message={action.message} error={action.error} />
            <Typography.Text type="tertiary" size="small">
              {t(
                "DeepSeek Harness 与 Pi 均支持多厂商提供商与自定义端点（DSH 通过 extraProviders 接入）；切换立即生效，正在进行的对话会结束，旧会话历史仍可查看。"
              )}
            </Typography.Text>
          </div>
        )}
      </Loaded>
    </Section>
  );
}

export function ProvidersTab({
  client,
}: {
  client: AgentClient;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<{ providers: Provider[]; runtimeId?: string }>(
    async () => {
      const [catalog, health] = await Promise.all([
        client.listProviders(),
        client.health(),
      ]);
      return {
        providers: catalog.providers ?? [],
        runtimeId: health.runtimeId,
      };
    }
  );
  const [selection, setSelection] = useState("");
  const [newEndpoint, setNewEndpoint] = useState(false);
  const providers = loader.data?.providers ?? [];
  const provider = providers.find((item) => item.id === selection);

  useEffect(() => {
    const first = providers[0];
    if (!selection && first) setSelection(first.id);
  }, [providers, selection]);

  return (
    <div className="st-stack">
      <RuntimeSection client={client} onSwitched={() => void loader.reload()} />
      <Section
        title={t("模型提供商")}
        actions={
          <Button onClick={() => void loader.reload()}>{t("刷新")}</Button>
        }
      >
        <Loaded loader={loader} label={t("提供商")}>
          {() => (
            <>
              <label className="st-stack">
                {t("提供商")}
                <Select
                  style={{ width: "100%" }}
                  placeholder={t("没有可用提供商")}
                  value={selection || undefined}
                  disabled={!providers.length}
                  optionList={providers.map((item) => ({
                    value: item.id,
                    label: item.displayName || item.id,
                  }))}
                  onChange={(next) => {
                    setSelection(String(next));
                    setNewEndpoint(false);
                  }}
                />
              </label>
            </>
          )}
        </Loaded>
        {loader.data && loader.data.runtimeId !== "pi-coding-agent" ? (
          <Typography.Text type="tertiary" size="small">
            {t(
              "当前运行时只支持内置的 DeepSeek 提供商；需要自定义端点或 OAuth 时，请切换到 Pi 运行时。"
            )}
          </Typography.Text>
        ) : null}
      </Section>
      {provider ? (
        <ProviderAuth
          key={provider.id}
          client={client}
          provider={provider}
          onChanged={loader.reload}
        />
      ) : null}
      {loader.data?.runtimeId === "pi-coding-agent" ? (
        <>
          <Button onClick={() => setNewEndpoint((current) => !current)}>
            {newEndpoint ? t("返回当前端点") : t("添加自定义提供商")}
          </Button>
          <ProviderEndpoint
            key={newEndpoint ? "new" : (provider?.id ?? "custom")}
            client={client}
            id={newEndpoint ? "" : provider?.id}
            onChanged={async (id) => {
              setSelection(id);
              setNewEndpoint(false);
              await loader.reload();
            }}
          />
        </>
      ) : null}
    </div>
  );
}

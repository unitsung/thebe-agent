import React, { useEffect, useState } from "react";
import { Button, Input, Space, Tag, TextArea } from "../semi/index.js";
import {
  Feedback,
  Field,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "./ui.jsx";

const productApis = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
];
const providerStatus = {
  connected: "已连接",
  missing: "未连接",
  error: "连接异常",
};

function safeAuthLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

function ProviderAuth({ client, provider, onChanged }) {
  const action = useAction();
  const [key, setKey] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(null);
  const { id, authMethods = [], authStatus, oauthPending } = provider;
  const deviceLink = safeAuthLink(pending?.deviceCode?.verificationUri);
  const browserLink = safeAuthLink(pending?.url);

  async function run(fn, message) {
    const result = await action.run(fn, message);
    if (result.ok) await onChanged();
    return result;
  }

  async function authorize() {
    const result = await run(
      () => client.authorizeProvider(id),
      (response) =>
        response.connected ? "提供商已连接" : "请在提供商网页完成授权"
    );
    if (result.ok) setPending(result.result.pending ? result.result : null);
  }

  async function saveKey(event) {
    event.preventDefault();
    const result = await run(
      () => client.saveProviderApiKey(id, key.trim()),
      "API 密钥已保存到 Core"
    );
    if (result.ok) setKey("");
  }

  async function complete(event) {
    event.preventDefault();
    const result = await run(
      () => client.submitProviderCallback(id, code.trim()),
      "授权信息已提交"
    );
    if (result.ok) {
      setPending(null);
      setCode("");
    }
  }

  return (
    <Section
      title={provider.displayName || id}
      actions={<Tag>{providerStatus[authStatus] ?? "状态未知"}</Tag>}
    >
      <Feedback message={action.message} error={action.error} />
      {authMethods.includes("apiKey") ? (
        <form className="st-form" onSubmit={saveKey}>
          <Field label="API 密钥">
            <Input
              mode="password"
              autoComplete="off"
              value={key}
              onChange={setKey}
              aria-label="API 密钥"
            />
          </Field>
          <Button
            htmlType="submit"
            loading={action.busy}
            disabled={!key.trim()}
          >
            保存 API 密钥
          </Button>
        </form>
      ) : null}
      {authMethods.includes("oauth") ? (
        <div className="st-stack">
          <Space wrap>
            <Button onClick={() => void authorize()} loading={action.busy}>
              开始 OAuth 登录
            </Button>
            {browserLink ? (
              <a href={browserLink} target="_blank" rel="noopener noreferrer">
                打开授权页面
              </a>
            ) : null}
            {deviceLink ? (
              <a href={deviceLink} target="_blank" rel="noopener noreferrer">
                打开设备验证页面
              </a>
            ) : null}
          </Space>
          {deviceLink && pending.deviceCode.userCode ? (
            <p>
              设备验证码 <code>{pending.deviceCode.userCode}</code>
            </p>
          ) : null}
          {pending?.instructions ? <p>{pending.instructions}</p> : null}
          {authStatus !== "connected" && (pending || oauthPending) ? (
            <form className="st-form" onSubmit={complete}>
              <Field label="授权回调 URL 或验证码">
                <Input
                  value={code}
                  onChange={setCode}
                  aria-label="授权回调 URL 或验证码"
                  autoComplete="off"
                />
              </Field>
              <Space wrap>
                <Button
                  htmlType="submit"
                  disabled={!code.trim()}
                  loading={action.busy}
                >
                  提交授权信息
                </Button>
                <Button onClick={() => void onChanged()}>检查连接</Button>
              </Space>
            </form>
          ) : null}
        </div>
      ) : (
        <p>当前运行时的此提供商未开放 OAuth 登录。</p>
      )}
      {authStatus === "connected" || oauthPending ? (
        <Button
          type="danger"
          disabled={action.busy}
          onClick={() => {
            if (
              window.confirm(
                `退出 ${provider.displayName || id} 并移除 Core 保存的凭据？`
              )
            ) {
              void run(() => client.logoutProvider(id), "已退出提供商").then(
                (result) => {
                  if (result.ok) setPending(null);
                }
              );
            }
          }}
        >
          退出登录
        </Button>
      ) : null}
    </Section>
  );
}

function ProviderEndpoint({ client, id, onChanged }) {
  const loader = useLoader(async () => {
    if (!id)
      return { providerId: "", baseUrl: "", api: productApis[0], models: [] };
    try {
      return await client.getProviderConfig(id);
    } catch (error) {
      if (error.status === 404)
        return { providerId: id, baseUrl: "", api: productApis[0], models: [] };
      throw error;
    }
  });
  const action = useAction();
  const [changes, setChanges] = useState({});
  const [expanded, setExpanded] = useState(false);

  async function save(event, config) {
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
      "提供商配置已保存"
    );
    if (result.ok) {
      setChanges({});
      await onChanged(providerId);
      void loader.reload();
    }
  }

  return (
    <Section
      title="自定义端点"
      actions={
        <Button onClick={() => setExpanded((current) => !current)}>
          {expanded ? "收起" : "编辑配置"}
        </Button>
      }
    >
      {expanded ? (
        <>
          <Feedback message={action.message} error={action.error} />
          <Loaded loader={loader} label="提供商配置">
            {(config) => (
              <form
                className="st-form"
                onSubmit={(event) => void save(event, config)}
              >
                <Field label="提供商 ID" required>
                  <Input
                    value={changes.providerId ?? config.providerId}
                    disabled={Boolean(id)}
                    onChange={(providerId) =>
                      setChanges({ ...changes, providerId })
                    }
                  />
                </Field>
                <Field label="基本 URL" required>
                  <Input
                    value={changes.baseUrl ?? config.baseUrl}
                    onChange={(baseUrl) => setChanges({ ...changes, baseUrl })}
                  />
                </Field>
                <label className="st-stack">
                  API 协议
                  <select
                    className="workflow-select"
                    value={changes.api ?? config.api}
                    onChange={(event) =>
                      setChanges({ ...changes, api: event.target.value })
                    }
                  >
                    {productApis.map((api) => (
                      <option key={api}>{api}</option>
                    ))}
                  </select>
                </label>
                <Field label="模型 ID（每行一个）" required>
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
                    保存配置
                  </Button>
                  {id && config.baseUrl ? (
                    <Button
                      type="danger"
                      disabled={action.busy}
                      onClick={() => {
                        if (!window.confirm(`移除 ${id} 的自定义配置和凭据？`))
                          return;
                        void action
                          .run(
                            () => client.deleteProviderConfig(id),
                            "已移除自定义配置"
                          )
                          .then((result) => {
                            if (result.ok) void onChanged("");
                          });
                      }}
                    >
                      移除配置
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

export function ProvidersTab({ client }) {
  const loader = useLoader(async () => {
    const [catalog, health] = await Promise.all([
      client.listProviders(),
      client.health(),
    ]);
    return { providers: catalog.providers ?? [], runtimeId: health.runtimeId };
  });
  const [selection, setSelection] = useState("");
  const [newEndpoint, setNewEndpoint] = useState(false);
  const providers = loader.data?.providers ?? [];
  const provider = providers.find((item) => item.id === selection);

  useEffect(() => {
    if (!selection && providers[0]) setSelection(providers[0].id);
  }, [providers, selection]);

  return (
    <div className="st-stack">
      <Section
        title="模型提供商"
        actions={<Button onClick={() => void loader.reload()}>刷新</Button>}
      >
        <Loaded loader={loader} label="提供商">
          {({ runtimeId }) => (
            <>
              <p>当前运行时 {runtimeId}</p>
              <label className="st-stack">
                提供商
                <select
                  className="workflow-select"
                  value={selection}
                  onChange={(event) => {
                    setSelection(event.target.value);
                    setNewEndpoint(false);
                  }}
                >
                  {!providers.length ? (
                    <option value="">没有可用提供商</option>
                  ) : null}
                  {providers.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.displayName || item.id}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </Loaded>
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
            {newEndpoint ? "返回当前端点" : "添加自定义提供商"}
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

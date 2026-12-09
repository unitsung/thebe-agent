import React, { useEffect, useRef, useState } from "react";
import { connectionError, type AgentClient } from "../lib/agent-client.ts";
import { useI18n } from "../i18n/index.ts";
import {
  Banner,
  Button,
  Empty,
  IconPlus,
  Input,
  Select,
  Tag,
  Typography,
} from "../semi/index.ts";
import {
  ConfirmButton,
  DialogForm,
  Feedback,
  Field,
  Loaded,
  LoaderNotice,
  Section,
  useAction,
  useLoader,
  type Loader,
} from "./ui.tsx";
import {
  describeImTestResult,
  formatTimestamp,
  isLoginPolling,
  isLoginTerminal,
  platformLabel,
  roleLabel,
  safeHttpUrl,
} from "./model.ts";

interface ImLoginState {
  id: string;
  state: string;
  detail?: string;
  content?: string;
  kind?: string;
}

interface ImCredentialField {
  key: string;
  label?: string;
  required?: boolean;
  secret?: boolean;
}

interface ImPlatform {
  platform: string;
  login?: boolean;
  credentials?: ImCredentialField[];
}

interface ImChannelHealth {
  state?: string;
  detail?: string;
}

interface ImChannel {
  id: string;
  label: string;
  platform: string;
  source?: string;
  health?: ImChannelHealth;
  bindings?: number;
  lastInboundAt?: string;
  lastOutboundAt?: string;
  lastError?: string;
}

interface ImChat {
  id?: string;
  title?: string;
  threadId?: string;
}

interface ImSender {
  id?: string;
  name?: string;
}

interface ImBinding {
  id: string;
  role?: string;
}

interface ImConversation {
  accountId: string;
  platform: string;
  chat?: ImChat;
  sender?: ImSender;
  binding?: ImBinding;
  lastSeenAt?: string;
}

const healthText: Record<string, string> = {
  stopped: "已停止",
  starting: "启动中",
  connected: "已连接",
  needs_login: "需要登录",
  error: "出错",
};

type TagColorValue = React.ComponentProps<typeof Tag>["color"];

const healthColor: Record<string, TagColorValue> = {
  connected: "green",
  starting: "blue",
  needs_login: "amber",
  error: "red",
  stopped: "grey",
};

const loginText: Record<string, string> = {
  pending: "等待扫码",
  scanned: "已扫码，请在手机上确认",
  need_verifycode: "需要验证码",
  confirmed: "登录成功",
  expired: "二维码已过期",
  failed: "登录失败",
  cancelled: "已取消",
};

const loginColor: Record<string, TagColorValue> = {
  confirmed: "green",
  pending: "blue",
  scanned: "blue",
  need_verifycode: "amber",
  expired: "amber",
  failed: "red",
  cancelled: "grey",
};

function LoginPanel({
  client,
  initial,
  onFinished,
  onClose,
}: {
  client: AgentClient;
  initial: ImLoginState;
  onFinished: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [login, setLogin] = useState<ImLoginState>(initial);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const latest = useRef<ImLoginState>(initial);
  const id = initial.id;
  const polling = isLoginPolling(login.state);

  function merge(next: Partial<ImLoginState>): ImLoginState {
    // Only the begin response carries `content`; keep it across polls.
    const merged = {
      ...latest.current,
      ...next,
      content: latest.current.content,
    };
    latest.current = merged;
    setLogin(merged);
    return merged;
  }

  useEffect(() => {
    if (!polling) return undefined;
    let dead = false;
    const timer = setInterval(async () => {
      try {
        const response = await client.pollImLogin(id);
        if (dead || !response?.login) return;
        const merged = merge(response.login);
        if (merged.state === "confirmed") onFinished();
      } catch (err) {
        if (!dead) setError(connectionError(err));
      }
    }, 2000);
    return () => {
      dead = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, id, polling]);

  useEffect(
    () => () => {
      if (!isLoginTerminal(latest.current.state)) {
        client.cancelImLogin(id).catch(() => {});
      }
    },
    [client, id]
  );

  async function submitCode(event: React.FormEvent) {
    event.preventDefault();
    if (!code.trim()) return;
    setSending(true);
    setError("");
    try {
      const response = await client.submitImLoginCode(id, code.trim());
      setCode("");
      if (response?.login) merge(response.login);
      else merge({ state: "pending" });
    } catch (err) {
      setError(connectionError(err));
    } finally {
      setSending(false);
    }
  }

  const link = safeHttpUrl(login.content);
  const terminal = isLoginTerminal(login.state);
  return (
    <div className="st-subpanel" aria-live="polite">
      <div className="st-item-title">
        <Tag color={loginColor[login.state] ?? "grey"} type="light">
          {loginText[login.state] ? t(loginText[login.state]!) : login.state}
        </Tag>
        {login.detail ? (
          <Typography.Text type="tertiary" size="small">
            {login.detail}
          </Typography.Text>
        ) : null}
      </div>
      {!terminal && login.content ? (
        <>
          <Typography.Text type="tertiary" size="small">
            {login.kind === "code"
              ? t("请使用下面的内容完成登录")
              : t("用手机扫描二维码或打开链接")}
          </Typography.Text>
          <pre className="st-mono st-block" tabIndex={0}>
            {login.content}
          </pre>
          {link ? (
            <a href={link} target="_blank" rel="noopener noreferrer">
              {t("打开链接")}
            </a>
          ) : null}
        </>
      ) : null}
      {login.state === "need_verifycode" ? (
        <form className="st-form" onSubmit={submitCode}>
          <Field label={t("验证码")}>
            <Input
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(next) => setCode(next)}
            />
          </Field>
          <div className="st-actions">
            <Button
              htmlType="submit"
              theme="solid"
              type="primary"
              loading={sending}
              disabled={sending || !code.trim()}
            >
              {t("提交验证码")}
            </Button>
          </div>
        </form>
      ) : null}
      {error ? (
        <Banner
          fullMode={false}
          bordered
          closeIcon={null}
          type="danger"
          description={error}
        />
      ) : null}
      <div className="st-actions">
        <Button size="small" onClick={onClose}>
          {terminal ? t("关闭") : t("取消登录")}
        </Button>
      </div>
    </div>
  );
}

function AddChannelForm({
  open,
  client,
  platformLoader,
  onAdded,
  onClose,
}: {
  open: boolean;
  client: AgentClient;
  platformLoader: Loader<{ platforms?: ImPlatform[] }>;
  onAdded: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const platforms = platformLoader.data?.platforms ?? [];
  const ready =
    platformLoader.status === "ready" || Boolean(platformLoader.data);
  const [selected, setSelected] = useState("");
  const [label, setLabel] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [login, setLogin] = useState<ImLoginState | null>(null);
  const action = useAction();

  const platform =
    platforms.find((item) => item.platform === selected) ?? platforms[0];
  const credentials = platform?.credentials ?? [];

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!platform) return;
    if (!label.trim()) return action.fail(t("请填写渠道名称"));
    for (const field of credentials) {
      if (field.required !== false && !String(values[field.key] ?? "").trim()) {
        return action.fail(
          t("请填写{field}", { field: field.label ?? field.key })
        );
      }
    }
    const result = await action.run(
      () =>
        client.addImChannel({
          platform: platform.platform,
          label: label.trim(),
          credentials: Object.fromEntries(
            Object.entries(values).filter(([, value]) => String(value).trim())
          ),
        }),
      t("已添加渠道")
    );
    if (result.ok) {
      onAdded();
      onClose();
    }
  }

  async function beginLogin() {
    if (!platform) return;
    if (!label.trim()) return action.fail(t("请先填写渠道名称"));
    const result = await action.run(() =>
      client.beginImLogin({ platform: platform.platform, label: label.trim() })
    );
    if (result.ok && result.result?.login) setLogin(result.result.login);
  }

  return (
    <DialogForm
      visible={open}
      title={t("添加即时通讯渠道")}
      width={480}
      onSubmit={submit}
      onCancel={onClose}
      footer={
        <>
          {credentials.length > 0 ? (
            <Button
              htmlType="submit"
              theme="solid"
              type="primary"
              disabled={action.busy}
            >
              {t("添加渠道")}
            </Button>
          ) : null}
          {platform?.login ? (
            <Button
              htmlType="button"
              theme={credentials.length === 0 ? "solid" : "light"}
              type={credentials.length === 0 ? "primary" : "tertiary"}
              disabled={action.busy || Boolean(login)}
              onClick={beginLogin}
            >
              {t("扫码登录")}
            </Button>
          ) : null}
          <Button htmlType="button" onClick={onClose}>
            {t("取消")}
          </Button>
        </>
      }
    >
      <Feedback message={action.message} error={action.error} />
      <LoaderNotice loader={platformLoader} label={t("平台列表")} />
      {ready ? (
        platforms.length === 0 ? (
          <Empty description={t("没有可用的平台。")} />
        ) : (
          <>
            <Field label={t("平台")} required>
              <Select
                style={{ width: "100%" }}
                value={platform?.platform}
                disabled={Boolean(login)}
                optionList={platforms.map((item) => ({
                  value: item.platform,
                  label: platformLabel(item.platform),
                }))}
                onChange={(next) => {
                  setSelected(String(next ?? ""));
                  setValues({});
                  setLogin(null);
                }}
              />
            </Field>
            <Field label={t("名称")} required>
              <Input
                value={label}
                maxLength={80}
                placeholder={t("例如：我的 {platform}", {
                  platform: platformLabel(platform?.platform),
                })}
                onChange={(next) => setLabel(next)}
              />
            </Field>
            {credentials.map((field) => (
              <Field
                key={field.key}
                label={field.label ?? field.key}
                required={field.required !== false}
              >
                <Input
                  type={field.secret === false ? "text" : "password"}
                  value={values[field.key] ?? ""}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(next) =>
                    setValues({ ...values, [field.key]: next })
                  }
                />
              </Field>
            ))}
          </>
        )
      ) : null}
      {login ? (
        <LoginPanel
          client={client}
          initial={login}
          onFinished={() => {
            onAdded();
            onClose();
          }}
          onClose={() => setLogin(null)}
        />
      ) : null}
    </DialogForm>
  );
}

function ChannelRow({
  client,
  channel,
  onChanged,
}: {
  client: AgentClient;
  channel: ImChannel;
  onChanged: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const action = useAction();
  const fromEnv = channel.source === "environment";
  const health = channel.health ?? {};

  async function test() {
    await action.run(
      () => client.testImChannel(channel.id),
      describeImTestResult
    );
  }
  async function remove() {
    const result = await action.run(() => client.removeImChannel(channel.id));
    if (result.ok) onChanged();
  }

  return (
    <li className="st-item">
      <div className="st-item-main">
        <div className="st-item-title">
          <strong>{channel.label}</strong>
          <Tag color="blue" type="light" size="small">
            {platformLabel(channel.platform)}
          </Tag>
          <Tag
            color={healthColor[health.state ?? ""] ?? "grey"}
            type="light"
            size="small"
          >
            {healthText[health.state ?? ""]
              ? t(healthText[health.state ?? ""]!)
              : (health.state ?? t("未知"))}
          </Tag>
        </div>
        <Typography.Text type="tertiary" size="small" component="p">
          {t("已绑定 {count} 个会话", { count: channel.bindings ?? 0 })}
          {health.detail ? ` · ${health.detail}` : ""}
          {channel.lastInboundAt
            ? ` · ${t("最近收到 {time}", {
                time: formatTimestamp(channel.lastInboundAt),
              })}`
            : ""}
          {channel.lastOutboundAt
            ? ` · ${t("最近发出 {time}", {
                time: formatTimestamp(channel.lastOutboundAt),
              })}`
            : ""}
        </Typography.Text>
        {channel.lastError ? (
          <Banner
            fullMode={false}
            bordered
            closeIcon={null}
            type="danger"
            description={t("最近错误：{error}", {
              error: channel.lastError,
            })}
          />
        ) : null}
        {fromEnv ? (
          <Typography.Text type="tertiary" size="small" component="p">
            {t("来自环境变量，无法在此移除")}
          </Typography.Text>
        ) : null}
        <Feedback message={action.message} error={action.error} />
      </div>
      <div className="st-item-actions">
        <Button size="small" disabled={action.busy} onClick={test}>
          {t("测试")}
        </Button>
        {fromEnv ? (
          <Button size="small" disabled>
            {t("移除")}
          </Button>
        ) : (
          <ConfirmButton
            label={t("移除")}
            confirmLabel={t("确认移除")}
            disabled={action.busy}
            onConfirm={remove}
          />
        )}
      </div>
    </li>
  );
}

function ConversationRow({
  client,
  conversation,
  onChanged,
}: {
  client: AgentClient;
  conversation: ImConversation;
  onChanged: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const action = useAction();
  const { binding, chat, sender } = conversation;
  const name = chat?.title || chat?.id;

  async function bind() {
    const result = await action.run(() =>
      client.bindIm({
        accountId: conversation.accountId,
        chat,
        role: "owner",
        ...(sender?.id ? { senderId: sender.id } : {}),
      })
    );
    if (result.ok) onChanged();
  }
  async function unbind() {
    const result = await action.run(() => client.unbindIm(binding!.id));
    if (result.ok) onChanged();
  }

  return (
    <li className="st-item">
      <div className="st-item-main">
        <div className="st-item-title">
          <strong>{name}</strong>
          <Tag color="blue" type="light" size="small">
            {platformLabel(conversation.platform)}
          </Tag>
        </div>
        <Typography.Text type="tertiary" size="small" component="p">
          {sender?.name || sender?.id}
          {conversation.lastSeenAt
            ? ` · ${formatTimestamp(conversation.lastSeenAt)}`
            : ""}
          {binding
            ? ` · ${t("已绑定（{role}）", { role: roleLabel(binding.role) })}`
            : ""}
        </Typography.Text>
        <Feedback message={action.message} error={action.error} />
      </div>
      <div className="st-item-actions">
        {binding ? (
          <Button size="small" disabled={action.busy} onClick={unbind}>
            {t("解除绑定")}
          </Button>
        ) : (
          <Button
            size="small"
            theme="solid"
            type="primary"
            disabled={action.busy}
            onClick={bind}
          >
            {t("绑定为主会话所有者")}
          </Button>
        )}
      </div>
    </li>
  );
}

export function ImTab({ client }: { client: AgentClient }): React.JSX.Element {
  const { t } = useI18n();
  const channels = useLoader<{ channels?: ImChannel[] }>(() =>
    client.listImChannels()
  );
  const platforms = useLoader<{ platforms?: ImPlatform[] }>(() =>
    client.listImPlatforms()
  );
  const conversations = useLoader<{ conversations?: ImConversation[] }>(() =>
    client.listImConversations()
  );
  const [addOpen, setAddOpen] = useState(false);

  function refresh() {
    void channels.reload();
    void conversations.reload();
  }

  if (channels.status === "unavailable" && platforms.status === "unavailable") {
    return <Empty description={t("当前核心未启用即时通讯功能。")} />;
  }

  const platformList = platforms.data?.platforms ?? [];

  return (
    <div className="st-stack">
      <Section
        title={t("已配置渠道")}
        hint={t("接入 Telegram、微信、QQ 等平台后，可在对应客户端中直接对话。")}
        actions={
          <Button
            size="small"
            theme="solid"
            type="primary"
            icon={<IconPlus />}
            disabled={platformList.length === 0}
            onClick={() => setAddOpen(true)}
          >
            {t("添加渠道")}
          </Button>
        }
      >
        <Loaded loader={channels} label={t("渠道列表")}>
          {(data) => {
            const list = data.channels ?? [];
            return list.length === 0 ? (
              <Empty description={t("还没有配置渠道，点击右上角添加。")} />
            ) : (
              <ul className="st-list">
                {list.map((channel) => (
                  <ChannelRow
                    key={channel.id}
                    client={client}
                    channel={channel}
                    onChanged={refresh}
                  />
                ))}
              </ul>
            );
          }}
        </Loaded>
      </Section>

      <Section
        title={t("最近会话")}
        hint={t("将收到的外部会话绑定为主会话所有者后，即可与助手直接对话。")}
      >
        <Loaded loader={conversations} label={t("会话列表")}>
          {(data) => {
            const list = data.conversations ?? [];
            return list.length === 0 ? (
              <Empty description={t("还没有收到任何会话。")} />
            ) : (
              <ul className="st-list">
                {list.map((conversation) => (
                  <ConversationRow
                    key={`${conversation.accountId}:${conversation.chat?.id}:${conversation.chat?.threadId ?? ""}:${conversation.sender?.id}`}
                    client={client}
                    conversation={conversation}
                    onChanged={refresh}
                  />
                ))}
              </ul>
            );
          }}
        </Loaded>
      </Section>

      {addOpen ? (
        <AddChannelForm
          open
          client={client}
          platformLoader={platforms}
          onAdded={refresh}
          onClose={() => setAddOpen(false)}
        />
      ) : null}
    </div>
  );
}

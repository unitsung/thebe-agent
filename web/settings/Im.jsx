import React, { useEffect, useRef, useState } from "react";
import { connectionError } from "../agent-client.js";
import {
  ConfirmButton,
  Feedback,
  Field,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "./ui.jsx";
import {
  describeImTestResult,
  formatTimestamp,
  isLoginPolling,
  isLoginTerminal,
  safeHttpUrl,
} from "./model.js";

const healthText = {
  stopped: "已停止",
  starting: "启动中",
  connected: "已连接",
  needs_login: "需要登录",
  error: "出错",
};

const loginText = {
  pending: "等待扫码",
  scanned: "已扫码，请在手机上确认",
  need_verifycode: "需要验证码",
  confirmed: "登录成功",
  expired: "二维码已过期",
  failed: "登录失败",
  cancelled: "已取消",
};

function LoginPanel({ client, initial, onFinished, onClose }) {
  const [login, setLogin] = useState(initial);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const latest = useRef(initial);
  const id = initial.id;
  const polling = isLoginPolling(login.state);

  function merge(next) {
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

  async function submitCode(event) {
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
    <div className="st-login" aria-live="polite">
      <p>
        <strong>{loginText[login.state] ?? login.state}</strong>
        {login.detail ? ` · ${login.detail}` : ""}
      </p>
      {!terminal && login.content ? (
        <>
          <p className="st-muted">
            {login.kind === "code"
              ? "请使用下面的内容完成登录"
              : "用手机扫描二维码或打开链接"}
          </p>
          <pre className="st-mono st-block" tabIndex={0}>
            {login.content}
          </pre>
          {link ? (
            <a href={link} target="_blank" rel="noopener noreferrer">
              打开链接
            </a>
          ) : null}
        </>
      ) : null}
      {login.state === "need_verifycode" ? (
        <form className="st-form" onSubmit={submitCode}>
          <Field label="验证码">
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </Field>
          <button
            type="submit"
            className="st-btn st-primary"
            disabled={sending || !code.trim()}
          >
            提交验证码
          </button>
        </form>
      ) : null}
      {error ? (
        <p className="st-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="st-actions">
        <button type="button" className="st-btn" onClick={onClose}>
          {terminal ? "关闭" : "取消登录"}
        </button>
      </div>
    </div>
  );
}

function PlatformCard({ client, platform, onAdded }) {
  const [label, setLabel] = useState("");
  const [values, setValues] = useState({});
  const [login, setLogin] = useState(null);
  const action = useAction();
  const credentials = platform.credentials ?? [];

  async function submit(event) {
    event.preventDefault();
    if (!label.trim()) return action.fail("请填写名称");
    for (const field of credentials) {
      if (field.required !== false && !String(values[field.key] ?? "").trim()) {
        return action.fail(`请填写${field.label ?? field.key}`);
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
      "已添加"
    );
    if (result.ok) {
      setValues({});
      setLabel("");
      onAdded();
    }
  }

  async function beginLogin() {
    if (!label.trim()) return action.fail("请先填写名称");
    const result = await action.run(() =>
      client.beginImLogin({ platform: platform.platform, label: label.trim() })
    );
    if (result.ok && result.result?.login) setLogin(result.result.login);
  }

  return (
    <li className="st-item st-card">
      <div className="st-item-main">
        <strong>{platform.platform}</strong>
        <form className="st-form" onSubmit={submit}>
          <Field label="名称" required>
            <input
              type="text"
              value={label}
              maxLength={80}
              onChange={(event) => setLabel(event.target.value)}
            />
          </Field>
          {credentials.map((field) => (
            <Field
              key={field.key}
              label={field.label ?? field.key}
              required={field.required !== false}
            >
              <input
                type={field.secret === false ? "text" : "password"}
                value={values[field.key] ?? ""}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) =>
                  setValues({ ...values, [field.key]: event.target.value })
                }
              />
            </Field>
          ))}
          <div className="st-actions">
            {credentials.length > 0 ? (
              <button
                type="submit"
                className="st-btn st-primary"
                disabled={action.busy}
              >
                添加渠道
              </button>
            ) : null}
            {platform.login ? (
              <button
                type="button"
                className="st-btn"
                disabled={action.busy || Boolean(login)}
                onClick={beginLogin}
              >
                扫码登录
              </button>
            ) : null}
          </div>
        </form>
        <Feedback message={action.message} error={action.error} />
        {login ? (
          <LoginPanel
            client={client}
            initial={login}
            onFinished={onAdded}
            onClose={() => setLogin(null)}
          />
        ) : null}
      </div>
    </li>
  );
}

function ChannelRow({ client, channel, onChanged }) {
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
          <span className="st-tag">{channel.platform}</span>
          <span className="st-tag" data-tone={health.state}>
            {healthText[health.state] ?? health.state ?? "未知"}
          </span>
        </div>
        <p className="st-muted">
          绑定 {channel.bindings ?? 0}
          {health.detail ? ` · ${health.detail}` : ""}
          {channel.lastInboundAt
            ? ` · 最近收到 ${formatTimestamp(channel.lastInboundAt)}`
            : ""}
          {channel.lastOutboundAt
            ? ` · 最近发出 ${formatTimestamp(channel.lastOutboundAt)}`
            : ""}
        </p>
        {channel.lastError ? (
          <p className="st-error">最近错误：{channel.lastError}</p>
        ) : null}
        {fromEnv ? (
          <p className="st-muted">来自环境变量，无法在此移除</p>
        ) : null}
        <Feedback message={action.message} error={action.error} />
      </div>
      <div className="st-item-actions">
        <button
          type="button"
          className="st-btn"
          disabled={action.busy}
          onClick={test}
        >
          测试
        </button>
        {fromEnv ? (
          <button type="button" className="st-btn" disabled>
            移除
          </button>
        ) : (
          <ConfirmButton
            label="移除"
            confirmLabel="确认移除"
            disabled={action.busy}
            onConfirm={remove}
          />
        )}
      </div>
    </li>
  );
}

function ConversationRow({ client, conversation, onChanged }) {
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
    const result = await action.run(() => client.unbindIm(binding.id));
    if (result.ok) onChanged();
  }

  return (
    <li className="st-item">
      <div className="st-item-main">
        <strong>{name}</strong>{" "}
        <span className="st-tag">{conversation.platform}</span>
        <p className="st-muted">
          {sender?.name || sender?.id}
          {conversation.lastSeenAt
            ? ` · ${formatTimestamp(conversation.lastSeenAt)}`
            : ""}
          {binding ? ` · 已绑定（${binding.role}）` : ""}
        </p>
        <Feedback message={action.message} error={action.error} />
      </div>
      <div className="st-item-actions">
        {binding ? (
          <button
            type="button"
            className="st-btn"
            disabled={action.busy}
            onClick={unbind}
          >
            解除绑定
          </button>
        ) : (
          <button
            type="button"
            className="st-btn st-primary"
            disabled={action.busy}
            onClick={bind}
          >
            绑定为主会话所有者
          </button>
        )}
      </div>
    </li>
  );
}

export function ImTab({ client }) {
  const channels = useLoader(() => client.listImChannels());
  const platforms = useLoader(() => client.listImPlatforms());
  const conversations = useLoader(() => client.listImConversations());

  function refresh() {
    void channels.reload();
    void conversations.reload();
  }

  if (channels.status === "unavailable" && platforms.status === "unavailable") {
    return <p className="st-empty">此 Core 未启用该功能。</p>;
  }

  return (
    <div className="st-stack">
      <Section title="添加渠道">
        <Loaded loader={platforms} label="平台列表">
          {(data) =>
            (data.platforms ?? []).length === 0 ? (
              <p className="st-muted">没有可用的平台。</p>
            ) : (
              <ul className="st-list">
                {data.platforms.map((platform) => (
                  <PlatformCard
                    key={platform.platform}
                    client={client}
                    platform={platform}
                    onAdded={refresh}
                  />
                ))}
              </ul>
            )
          }
        </Loaded>
      </Section>
      <Section title="已配置的渠道">
        <Loaded loader={channels} label="渠道列表">
          {(data) =>
            (data.channels ?? []).length === 0 ? (
              <p className="st-muted">还没有配置渠道。</p>
            ) : (
              <ul className="st-list">
                {data.channels.map((channel) => (
                  <ChannelRow
                    key={channel.id}
                    client={client}
                    channel={channel}
                    onChanged={refresh}
                  />
                ))}
              </ul>
            )
          }
        </Loaded>
      </Section>
      <Section
        title="会话"
        hint="把一个会话绑定为主会话所有者后，它可以像网页端一样与 Agent 对话。"
      >
        <Loaded loader={conversations} label="会话列表">
          {(data) =>
            (data.conversations ?? []).length === 0 ? (
              <p className="st-muted">还没有收到任何会话。</p>
            ) : (
              <ul className="st-list">
                {data.conversations.map((conversation) => (
                  <ConversationRow
                    key={`${conversation.accountId}:${conversation.chat?.id}:${conversation.chat?.threadId ?? ""}:${conversation.sender?.id}`}
                    client={client}
                    conversation={conversation}
                    onChanged={refresh}
                  />
                ))}
              </ul>
            )
          }
        </Loaded>
      </Section>
    </div>
  );
}

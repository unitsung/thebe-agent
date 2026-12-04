import React, { useState } from "react";
import { Button, Modal, Space, TextArea, Typography } from "./semi/index.js";
import {
  Feedback,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "./settings/ui.jsx";
import { formatTimestamp } from "./settings/model.js";
import { copyText } from "./chat-demo/base/clipboard.ts";
import "./workflows.css";

const permissionModes = [
  ["", "跟随 Core"],
  ["plan", "只读规划"],
  ["manual", "逐项审批"],
  ["acceptEdits", "工作区自动放行"],
  ["bypassPermissions", "完全放行"],
];

const thinkingLevels = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

function SessionTree({ rows, currentId, disabled, onSelect }) {
  const ids = new Set(rows.map((item) => item.thebeSessionId));
  const groups = new Map();
  for (const row of rows) {
    const parent =
      ids.has(row.parentThebeSessionId) &&
      row.parentThebeSessionId !== row.thebeSessionId
        ? row.parentThebeSessionId
        : null;
    const group = groups.get(parent) ?? [];
    group.push(row);
    groups.set(parent, group);
  }
  function tree(parent, ancestors) {
    const children = groups
      .get(parent)
      ?.filter((child) => !ancestors.has(child.thebeSessionId));
    return children?.length ? (
      <ul className="workflow-tree">
        {children.map((child) => (
          <li key={child.thebeSessionId}>
            <Button
              theme="borderless"
              disabled={disabled || child.thebeSessionId === currentId}
              aria-current={
                child.thebeSessionId === currentId ? "true" : undefined
              }
              onClick={() => onSelect(child.thebeSessionId)}
            >
              {child.title || child.thebeSessionId}
            </Button>
            {tree(
              child.thebeSessionId,
              new Set([...ancestors, child.thebeSessionId])
            )}
          </li>
        ))}
      </ul>
    ) : null;
  }
  return rows.length ? tree(null, new Set()) : <p>暂无会话。</p>;
}

function SessionDetails({
  client,
  sessionId,
  runtimeId,
  busy,
  onRefresh,
  onFork,
  onThinkingChanged,
  latestAnswer,
}) {
  const isDsh = runtimeId === "deepseek-harness";
  const loader = useLoader(async () => {
    const [meta, context, permission] = await Promise.all([
      client.getSession(sessionId),
      client.getSessionContext(sessionId),
      client.getSessionPermission(sessionId),
    ]);
    return { meta, context, permission };
  });
  const points = useLoader(() =>
    isDsh ? { points: [] } : client.getSessionForkPoints(sessionId)
  );
  const action = useAction();
  const [point, setPoint] = useState("");
  const [thinking, setThinking] = useState("");
  const [operation, setOperation] = useState("");

  async function changeHistory() {
    const change = operation;
    setOperation("");
    const result = await action.run(
      () => client.changeSessionHistory(sessionId, change),
      (response) =>
        response?.compacted === false ? "当前上下文无需压缩。" : "会话已更新。"
    );
    if (result.ok) {
      void loader.reload();
      void points.reload();
      await onRefresh();
    }
  }

  async function download(format) {
    await action.run(async () => {
      const data = await client.exportSession(sessionId);
      const url = URL.createObjectURL(
        new Blob([data[format]], {
          type: format === "html" ? "text/html" : "application/x-ndjson",
        })
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `session-${sessionId}.${format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    });
  }

  async function changePermission(mode) {
    if (
      mode === "bypassPermissions" &&
      !window.confirm("允许此会话跳过工具审批和沙箱？")
    )
      return;
    const result = await action.run(
      () => client.setSessionPermission(sessionId, mode || null),
      "已更新此会话的权限"
    );
    if (result.ok) void loader.reload();
  }

  async function changeThinking(level) {
    const result = await action.run(
      () => client.setSessionThinking(sessionId, level),
      "已更新推理级别"
    );
    if (result.ok) {
      setThinking(result.result.thinking?.level ?? level);
      onThinkingChanged?.(result.result.thinking?.level ?? level);
    }
  }

  return (
    <>
      <Feedback message={action.message} error={action.error} />
      <Section title="会话用量与摘要">
        <Loaded loader={loader} label="会话用量与摘要">
          {({ meta, context, permission }) => (
            <>
              <p>
                上下文 {context.contextUsage?.usedTokens ?? 0} /{" "}
                {context.contextUsage?.maxTokens ?? 0} tokens
              </p>
              {context.sessionStats ? (
                <p>
                  累计 {context.sessionStats.tokens.total} tokens ·{" "}
                  {context.sessionStats.totalMessages} 条消息 ·{" "}
                  {context.sessionStats.toolCalls} 次工具调用
                </p>
              ) : null}
              {context.estimatedCost ? (
                <p>
                  {context.estimatedCost.amount}{" "}
                  {context.estimatedCost.currency}
                </p>
              ) : null}
              <p className="worker-text">
                {meta.lastSummary || "暂无自动摘要。"}
              </p>
              {meta.lastSummaryAt ? (
                <small>{formatTimestamp(meta.lastSummaryAt)}</small>
              ) : null}
              <label className="st-stack">
                此会话的审批策略
                <select
                  className="workflow-select"
                  value={permission.mode ?? ""}
                  disabled={busy || action.busy}
                  onChange={(event) =>
                    void changePermission(event.target.value)
                  }
                >
                  {permissionModes.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </Loaded>
      </Section>
      <Section title="会话操作">
        <Space wrap>
          <Button
            disabled={busy || action.busy}
            onClick={() =>
              void action
                .run(
                  () => client.changeSessionHistory(sessionId, "compact"),
                  (result) =>
                    result.compacted ? "上下文已压缩" : "当前上下文无需压缩"
                )
                .then((result) => {
                  if (!result.ok) return;
                  void loader.reload();
                  void onRefresh();
                })
            }
          >
            压缩上下文
          </Button>
          <Button
            disabled={busy || action.busy || isDsh}
            onClick={() => setOperation("revert")}
          >
            回退最近一轮
          </Button>
          <Button
            disabled={busy || action.busy || isDsh}
            onClick={() => setOperation("unrevert")}
          >
            恢复回退
          </Button>
          <Button disabled={action.busy} onClick={() => void download("html")}>
            导出 HTML
          </Button>
          <Button disabled={action.busy} onClick={() => void download("jsonl")}>
            导出 JSONL
          </Button>
          <Button
            disabled={!latestAnswer || action.busy}
            onClick={() =>
              void action.run(async () => {
                if (!(await copyText(latestAnswer)))
                  throw new Error("浏览器无法访问剪贴板");
              }, "已复制回复")
            }
          >
            复制最新回复
          </Button>
        </Space>
        {isDsh ? (
          <p>
            DeepSeek Harness
            支持压缩和导出。当前运行时无法分叉、回退或调整推理级别。
          </p>
        ) : (
          <>
            <Loaded loader={points} label="分叉位置">
              {({ points: turns }) => (
                <Space wrap>
                  <label className="st-stack">
                    分叉位置
                    <select
                      className="workflow-select"
                      value={point}
                      disabled={busy}
                      onChange={(event) => setPoint(event.target.value)}
                    >
                      <option value="">当前会话末尾</option>
                      {turns.map((turn) => (
                        <option key={turn.entryId} value={turn.entryId}>
                          {turn.text.slice(0, 100)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Button
                    disabled={busy || !turns.length}
                    onClick={() => onFork(point || undefined)}
                  >
                    分叉到新会话
                  </Button>
                </Space>
              )}
            </Loaded>
            <label className="st-stack">
              推理级别
              <select
                className="workflow-select"
                value={thinking}
                disabled={busy || action.busy}
                onChange={(event) => void changeThinking(event.target.value)}
              >
                <option value="" disabled>
                  选择级别
                </option>
                {thinkingLevels.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {operation ? (
          <div className="st-stack">
            <p role="status">
              此操作只移动会话历史的位置。文件、命令和服务变更会保留。
            </p>
            <Space>
              <Button
                disabled={busy || action.busy}
                onClick={() => void changeHistory()}
              >
                确认{operation === "revert" ? "回退" : "恢复"}
              </Button>
              <Button onClick={() => setOperation("")}>取消</Button>
            </Space>
          </div>
        ) : null}
      </Section>
    </>
  );
}

export function SessionTools({
  client,
  sessions,
  sessionId,
  runtimeId,
  busy,
  queue,
  onSelect,
  onRefresh,
  onFork,
  onQueue,
  onThinkingChanged,
  hideThinking,
  onHideThinking,
  onClearHistory,
  onShowHistory,
  onOpenProviderSettings,
  latestAnswer,
}) {
  const [open, setOpen] = useState(false);
  const [queuedText, setQueuedText] = useState("");
  const action = useAction();
  const isDsh = runtimeId === "deepseek-harness";

  async function enqueue(mode) {
    const text = queuedText.trim();
    if (!text) return;
    const result = await action.run(
      () => onQueue(text, mode),
      "Core 已接受消息"
    );
    if (result.ok) setQueuedText("");
  }

  return (
    <>
      <button
        type="button"
        className="chat-workflow-button"
        onClick={() => setOpen(true)}
      >
        会话工具
      </button>
      <Modal
        title="会话工具"
        visible={open}
        onCancel={() => setOpen(false)}
        footer={null}
      >
        {open ? (
          <div className="st-stack">
            <Section
              title="会话树"
              actions={
                onOpenProviderSettings ? (
                  <Button
                    theme="borderless"
                    onClick={() => {
                      setOpen(false);
                      onOpenProviderSettings();
                    }}
                  >
                    模型提供商
                  </Button>
                ) : null
              }
            >
              <SessionTree
                rows={sessions}
                currentId={sessionId}
                disabled={busy}
                onSelect={(id) => {
                  setOpen(false);
                  onSelect(id);
                }}
              />
            </Section>
            {sessionId ? (
              <SessionDetails
                key={sessionId}
                client={client}
                sessionId={sessionId}
                runtimeId={runtimeId}
                busy={busy}
                onRefresh={onRefresh}
                onFork={(entryId) => {
                  setOpen(false);
                  onFork(entryId);
                }}
                onThinkingChanged={onThinkingChanged}
                latestAnswer={latestAnswer}
              />
            ) : (
              <Typography.Text type="tertiary">
                发送第一条消息后可查看会话用量和历史。
              </Typography.Text>
            )}
            <Section title="聊天显示">
              <label>
                <input
                  type="checkbox"
                  checked={hideThinking}
                  onChange={(event) => onHideThinking(event.target.checked)}
                />
                隐藏推理过程
              </label>
              <Space wrap>
                <Button
                  disabled={!onClearHistory}
                  onClick={() => {
                    onClearHistory?.();
                    setOpen(false);
                  }}
                >
                  清空当前显示
                </Button>
                {onShowHistory ? (
                  <Button
                    onClick={() => {
                      onShowHistory();
                      setOpen(false);
                    }}
                  >
                    显示历史
                  </Button>
                ) : null}
              </Space>
            </Section>
            {busy && sessionId ? (
              <Section title="消息队列">
                <Feedback message={action.message} error={action.error} />
                {isDsh ? (
                  <p>DeepSeek Harness 通过同一个运行中输入通道接收补充消息。</p>
                ) : queue ? (
                  <p>
                    引导 {queue.steering} 条 · 后续 {queue.followUp} 条
                  </p>
                ) : null}
                <TextArea
                  aria-label="排队消息"
                  value={queuedText}
                  onChange={setQueuedText}
                />
                <Space>
                  <Button
                    disabled={action.busy || !queuedText.trim()}
                    onClick={() => void enqueue("steer")}
                  >
                    {isDsh ? "发送补充消息" : "引导当前回复"}
                  </Button>
                  {isDsh ? null : (
                    <Button
                      disabled={action.busy || !queuedText.trim()}
                      onClick={() => void enqueue("followUp")}
                    >
                      加入后续队列
                    </Button>
                  )}
                </Space>
              </Section>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </>
  );
}

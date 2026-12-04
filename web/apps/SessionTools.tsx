import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  Collapse,
  IconClose,
  Input,
  Select,
  Space,
  TextArea,
  Typography,
} from "../semi/index.ts";
import { confirmDialog } from "../semi/confirm.tsx";
import { Feedback, Loaded, useAction, useLoader } from "../settings/ui.tsx";
import { formatTimestamp } from "../settings/model.ts";
import { useI18n } from "../i18n/index.ts";
import { copyText } from "../chat-demo/base/clipboard.ts";
import type {
  AgentClient,
  SessionSummary,
  ThinkingLevel,
} from "../lib/agent-client.ts";
import "../styles/workflows.css";

const WIDTH_KEY = "thebe.chat.tools-width";
const SECTIONS_KEY = "thebe.chat.tools-sections";
const MIN_WIDTH = 300;
const MAX_WIDTH = 640;
const DEFAULT_WIDTH = 380;
const DEFAULT_SECTIONS = ["tree", "details"];

const permissionModes: Array<[string, string]> = [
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

function readStoredWidth() {
  try {
    const value = Number(localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(value) && value > 0 ? value : DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH;
  }
}

function readStoredSections(): string[] {
  try {
    const raw = localStorage.getItem(SECTIONS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed)
      ? parsed.filter((key): key is string => typeof key === "string")
      : DEFAULT_SECTIONS;
  } catch {
    return DEFAULT_SECTIONS;
  }
}

/**
 * Width state for the chat tools panel. The panel sits at the right edge of
 * the chat layout, so its left edge is a vertical separator: dragging it,
 * using the arrow keys, or double-clicking follows the dock-layout pattern
 * used by OpenClaw.
 */
function usePanelWidth(overlay: boolean) {
  const [width, setWidth] = useState(readStoredWidth);
  const widthRef = useRef(width);
  const panelRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const bounds = useCallback(() => {
    const layout = panelRef.current?.parentElement;
    const layoutWidth = layout?.clientWidth || window.innerWidth;
    const max = overlay
      ? Math.max(MIN_WIDTH, Math.round(layoutWidth * 0.92))
      : Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, layoutWidth - 320));
    return { min: MIN_WIDTH, max };
  }, [overlay]);

  const applyWidth = useCallback(
    (value: number) => {
      const { min, max } = bounds();
      const next = Math.round(Math.min(max, Math.max(min, value)));
      widthRef.current = next;
      setWidth(next);
      return next;
    },
    [bounds]
  );

  useEffect(() => {
    applyWidth(widthRef.current);
    function handleResize() {
      applyWidth(widthRef.current);
    }
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [applyWidth]);

  useEffect(() => {
    try {
      localStorage.setItem(WIDTH_KEY, String(width));
    } catch {
      // Storage can be unavailable in private mode; width still works.
    }
  }, [width]);

  useEffect(
    () => () => document.body.classList.remove("is-resizing-chat-tools"),
    []
  );

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // A synthetic or already-released pointer cannot be captured.
    }
    dragRef.current = { startX: event.clientX, startWidth: widthRef.current };
    document.body.classList.add("is-resizing-chat-tools");
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    applyWidth(
      dragRef.current.startWidth + (dragRef.current.startX - event.clientX)
    );
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    document.body.classList.remove("is-resizing-chat-tools");
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // The pointer may already be released.
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    let next: number;
    if (event.key === "ArrowLeft") next = widthRef.current + 16;
    else if (event.key === "ArrowRight") next = widthRef.current - 16;
    else if (event.key === "Home") next = MIN_WIDTH;
    else if (event.key === "End") next = bounds().max;
    else return;
    event.preventDefault();
    applyWidth(next);
  };

  const resetWidth = () => applyWidth(DEFAULT_WIDTH);

  const resizerProps: React.HTMLAttributes<HTMLDivElement> = {
    role: "separator",
    tabIndex: 0,
    "aria-orientation": "vertical",
    "aria-valuemin": MIN_WIDTH,
    "aria-valuemax": bounds().max,
    "aria-valuenow": width,
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onKeyDown: handleKeyDown,
    onDoubleClick: resetWidth,
  };

  return { width, panelRef, resizerProps };
}

function Group({
  title,
  children,
}: {
  title: React.ReactNode;
  children?: React.ReactNode;
}): React.JSX.Element {
  return (
    <div className="st-stack chat-tools-group">
      <Typography.Text strong className="chat-tools-group-title">
        {title}
      </Typography.Text>
      {children}
    </div>
  );
}

function SessionTree({
  rows,
  currentId,
  disabled,
  onSelect,
}: {
  rows: SessionSummary[];
  currentId?: string | null;
  disabled: boolean;
  onSelect: (id: string) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? rows.filter((row) =>
        `${row.title ?? ""} ${row.thebeSessionId}`
          .toLowerCase()
          .includes(needle)
      )
    : rows;
  const ids = new Set(filtered.map((item) => item.thebeSessionId));
  const groups = new Map<string | null, SessionSummary[]>();
  for (const row of filtered) {
    const parentId = row.parentThebeSessionId;
    const parent =
      parentId !== undefined &&
      ids.has(parentId) &&
      parentId !== row.thebeSessionId
        ? parentId
        : null;
    const group = groups.get(parent) ?? [];
    group.push(row);
    groups.set(parent, group);
  }
  function tree(
    parent: string | null,
    ancestors: Set<string>
  ): React.JSX.Element | null {
    const children = groups
      .get(parent)
      ?.filter((child) => !ancestors.has(child.thebeSessionId));
    return children?.length ? (
      <ul className="workflow-tree chat-tools-tree">
        {children.map((child) => (
          <li key={child.thebeSessionId}>
            <Button
              theme="borderless"
              className="chat-tools-tree-item"
              disabled={disabled || child.thebeSessionId === currentId}
              aria-current={
                child.thebeSessionId === currentId ? "true" : undefined
              }
              title={child.title || child.thebeSessionId}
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
  return (
    <div className="st-stack">
      <Input
        size="small"
        showClear
        value={query}
        placeholder={t("搜索会话…")}
        aria-label={t("搜索会话")}
        onChange={(next) => setQuery(next)}
      />
      {filtered.length ? (
        tree(null, new Set())
      ) : (
        <p className="chat-tools-empty">
          {needle ? t("未找到匹配的会话。") : t("暂无会话。")}
        </p>
      )}
    </div>
  );
}

interface SessionMeta {
  lastSummary?: string;
  lastSummaryAt?: string;
}

interface SessionContext {
  contextUsage?: { usedTokens?: number; maxTokens?: number };
  sessionStats?: {
    tokens: { total: number };
    totalMessages: number;
    toolCalls: number;
  };
  estimatedCost?: { amount: React.ReactNode; currency: React.ReactNode };
}

interface SessionPermission {
  mode?: string;
}

interface ForkPoint {
  entryId: string;
  text: string;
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
}: {
  client: AgentClient;
  sessionId: string;
  runtimeId?: string;
  busy: boolean;
  onRefresh: () => unknown;
  onFork: (entryId?: string) => void;
  onThinkingChanged?: (level: ThinkingLevel) => void;
  latestAnswer?: string;
}): React.JSX.Element {
  const { t } = useI18n();
  const isDsh = runtimeId === "deepseek-harness";
  const loader = useLoader(async () => {
    const [meta, context, permission] = await Promise.all([
      client.getSession(sessionId) as Promise<SessionMeta>,
      client.getSessionContext(sessionId) as Promise<SessionContext>,
      client.getSessionPermission(sessionId) as Promise<SessionPermission>,
    ]);
    return { meta, context, permission };
  });
  const points = useLoader<{ points: ForkPoint[] }>(async () => {
    if (isDsh) return { points: [] };
    return client.getSessionForkPoints(sessionId) as Promise<{
      points: ForkPoint[];
    }>;
  });
  const action = useAction();
  const [point, setPoint] = useState("");
  const [thinking, setThinking] = useState<ThinkingLevel | "">("");
  const [operation, setOperation] = useState<"" | "revert" | "unrevert">("");

  async function changeHistory() {
    const change = operation;
    setOperation("");
    const result = await action.run(
      () =>
        client.changeSessionHistory(sessionId, change as "revert" | "unrevert"),
      (response) =>
        response?.compacted === false
          ? t("当前上下文无需压缩。")
          : t("会话已更新。")
    );
    if (result.ok) {
      void loader.reload();
      void points.reload();
      await onRefresh();
    }
  }

  async function download(format: "html" | "jsonl") {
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

  async function changePermission(mode: string) {
    if (
      mode === "bypassPermissions" &&
      !(await confirmDialog({
        title: t("允许此会话跳过工具审批和沙箱？"),
        okText: t("确认允许"),
        cancelText: t("取消"),
      }))
    )
      return;
    const result = await action.run(
      () =>
        client.setSessionPermission(
          sessionId,
          (mode || null) as
            | "plan"
            | "manual"
            | "acceptEdits"
            | "bypassPermissions"
            | null
        ),
      t("已更新此会话的权限")
    );
    if (result.ok) void loader.reload();
  }

  async function changeThinking(level: string) {
    const result = await action.run(
      () => client.setSessionThinking(sessionId, level as ThinkingLevel),
      t("已更新推理级别")
    );
    if (result.ok) {
      const applied = (result.result.thinking?.level ?? level) as ThinkingLevel;
      setThinking(applied);
      onThinkingChanged?.(applied);
    }
  }

  return (
    <div className="st-stack">
      <Feedback message={action.message} error={action.error} />
      <Group title={t("会话用量与摘要")}>
        <Loaded loader={loader} label={t("会话用量与摘要")}>
          {({ meta, context, permission }) => (
            <>
              <p>
                {t("上下文 {used} / {max} tokens", {
                  used: context.contextUsage?.usedTokens ?? 0,
                  max: context.contextUsage?.maxTokens ?? 0,
                })}
              </p>
              {context.sessionStats ? (
                <p>
                  {t(
                    "累计 {tokens} tokens · {messages} 条消息 · {tools} 次工具调用",
                    {
                      tokens: context.sessionStats.tokens.total,
                      messages: context.sessionStats.totalMessages,
                      tools: context.sessionStats.toolCalls,
                    }
                  )}
                </p>
              ) : null}
              {context.estimatedCost ? (
                <p>
                  {context.estimatedCost.amount}{" "}
                  {context.estimatedCost.currency}
                </p>
              ) : null}
              <p className="worker-text">
                {meta.lastSummary || t("暂无自动摘要。")}
              </p>
              {meta.lastSummaryAt ? (
                <small>{formatTimestamp(meta.lastSummaryAt)}</small>
              ) : null}
              <label className="st-stack">
                {t("此会话的审批策略")}
                <Select
                  style={{ width: "100%" }}
                  value={permission.mode ?? "default"}
                  disabled={busy || action.busy}
                  optionList={permissionModes.map(([value, label]) => ({
                    value: value || "default",
                    label: t(label),
                  }))}
                  onChange={(next) =>
                    void changePermission(
                      next === "default" ? "" : String(next)
                    )
                  }
                />
              </label>
            </>
          )}
        </Loaded>
      </Group>
      <Group title={t("会话操作")}>
        <Space wrap>
          <Button
            disabled={busy || action.busy}
            onClick={() =>
              void action
                .run(
                  () => client.changeSessionHistory(sessionId, "compact"),
                  (result) =>
                    result.compacted
                      ? t("上下文已压缩")
                      : t("当前上下文无需压缩")
                )
                .then((result) => {
                  if (!result.ok) return;
                  void loader.reload();
                  void onRefresh();
                })
            }
          >
            {t("压缩上下文")}
          </Button>
          <Button
            disabled={busy || action.busy || isDsh}
            onClick={() => setOperation("revert")}
          >
            {t("回退最近一轮")}
          </Button>
          <Button
            disabled={busy || action.busy || isDsh}
            onClick={() => setOperation("unrevert")}
          >
            {t("恢复回退")}
          </Button>
          <Button disabled={action.busy} onClick={() => void download("html")}>
            {t("导出 HTML")}
          </Button>
          <Button disabled={action.busy} onClick={() => void download("jsonl")}>
            {t("导出 JSONL")}
          </Button>
          <Button
            disabled={!latestAnswer || action.busy}
            onClick={() =>
              void action.run(async () => {
                if (!(await copyText(latestAnswer!)))
                  throw new Error(t("浏览器无法访问剪贴板"));
              }, t("已复制回复"))
            }
          >
            {t("复制最新回复")}
          </Button>
        </Space>
        {isDsh ? (
          <p>
            {t(
              "DeepSeek Harness 支持压缩和导出。当前运行时无法分叉、回退或调整推理级别。"
            )}
          </p>
        ) : (
          <>
            <Loaded loader={points} label={t("分叉位置")}>
              {({ points: turns }) => (
                <Space wrap>
                  <label className="st-stack">
                    {t("分叉位置")}
                    <Select
                      style={{ width: "100%" }}
                      value={point || "tip"}
                      disabled={busy}
                      optionList={[
                        { value: "tip", label: t("当前会话末尾") },
                        ...turns.map((turn) => ({
                          value: turn.entryId,
                          label: turn.text.slice(0, 100),
                        })),
                      ]}
                      onChange={(next) =>
                        setPoint(next === "tip" ? "" : String(next))
                      }
                    />
                  </label>
                  <Button
                    disabled={busy || !turns.length}
                    onClick={() => onFork(point || undefined)}
                  >
                    {t("分叉到新会话")}
                  </Button>
                </Space>
              )}
            </Loaded>
            <label className="st-stack">
              {t("推理级别")}
              <Select
                style={{ width: "100%" }}
                placeholder={t("选择级别")}
                value={thinking || undefined}
                disabled={busy || action.busy}
                optionList={thinkingLevels.map((value) => ({
                  value,
                  label: value,
                }))}
                onChange={(next) => void changeThinking(String(next))}
              />
            </label>
          </>
        )}
        {operation ? (
          <div className="st-stack">
            <p role="status">
              {t("此操作只移动会话历史的位置。文件、命令和服务变更会保留。")}
            </p>
            <Space>
              <Button
                disabled={busy || action.busy}
                onClick={() => void changeHistory()}
              >
                {operation === "revert" ? t("确认回退") : t("确认恢复")}
              </Button>
              <Button onClick={() => setOperation("")}>{t("取消")}</Button>
            </Space>
          </div>
        ) : null}
      </Group>
    </div>
  );
}

export function SessionToolsButton({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="chat-workflow-button"
      aria-expanded={open}
      aria-controls="chat-tools-panel"
      onClick={onToggle}
    >
      {t("会话工具")}
    </button>
  );
}

export function SessionToolsPanel({
  open,
  onClose,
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
  overlay,
}: {
  open: boolean;
  onClose: () => void;
  client: AgentClient;
  sessions: SessionSummary[];
  sessionId?: string | null;
  runtimeId?: string;
  busy: boolean;
  queue?: { steering: number; followUp: number } | null;
  onSelect: (id: string) => void;
  onRefresh: () => unknown;
  onFork: (entryId?: string) => void;
  onQueue: (text: string, mode: "steer" | "followUp") => Promise<unknown>;
  onThinkingChanged?: (level: ThinkingLevel) => void;
  hideThinking: boolean;
  onHideThinking: (value: boolean) => void;
  onClearHistory?: () => void;
  onShowHistory?: () => void;
  onOpenProviderSettings?: () => void;
  latestAnswer?: string;
  overlay: boolean;
}): React.JSX.Element | null {
  const { t } = useI18n();
  const { width, panelRef, resizerProps } = usePanelWidth(overlay);
  const [activeKeys, setActiveKeys] = useState(readStoredSections);
  const [queuedText, setQueuedText] = useState("");
  const action = useAction();
  const isDsh = runtimeId === "deepseek-harness";

  function changeSections(next: string | string[]) {
    const keys = Array.isArray(next) ? next : [next];
    setActiveKeys(keys);
    try {
      localStorage.setItem(SECTIONS_KEY, JSON.stringify(keys));
    } catch {
      // Collapse state simply is not remembered.
    }
  }

  async function enqueue(mode: "steer" | "followUp") {
    const text = queuedText.trim();
    if (!text) return;
    const result = await action.run(
      () => onQueue(text, mode),
      t("Core 已接受消息")
    );
    if (result.ok) setQueuedText("");
  }

  if (!open) return null;

  return (
    <aside
      id="chat-tools-panel"
      ref={panelRef}
      className={`chat-tools-panel${overlay ? " is-overlay" : ""}`}
      style={{ width: `${width}px` }}
      aria-label={t("会话工具")}
    >
      <div
        {...resizerProps}
        className="chat-tools-resizer"
        aria-label={t("调整会话工具宽度")}
        aria-controls="chat-tools-panel"
      />
      <header className="chat-tools-head">
        <span className="chat-tools-title">{t("会话工具")}</span>
        <Button
          theme="borderless"
          icon={<IconClose />}
          aria-label={t("关闭会话工具")}
          onClick={onClose}
        />
      </header>
      <div className="chat-tools-body">
        <Collapse
          activeKey={activeKeys}
          onChange={(next) => changeSections(next as string | string[])}
          keepDOM={false}
        >
          <Collapse.Panel itemKey="tree" header={t("会话树")}>
            <div className="st-stack">
              {onOpenProviderSettings ? (
                <div>
                  <Button
                    theme="borderless"
                    size="small"
                    onClick={onOpenProviderSettings}
                  >
                    {t("模型提供商")}
                  </Button>
                </div>
              ) : null}
              <SessionTree
                rows={sessions}
                currentId={sessionId}
                disabled={busy}
                onSelect={(id) => onSelect(id)}
              />
            </div>
          </Collapse.Panel>
          {sessionId ? (
            <Collapse.Panel itemKey="details" header={t("会话详情")}>
              <SessionDetails
                key={sessionId}
                client={client}
                sessionId={sessionId}
                runtimeId={runtimeId}
                busy={busy}
                onRefresh={onRefresh}
                onFork={(entryId) => onFork(entryId)}
                onThinkingChanged={onThinkingChanged}
                latestAnswer={latestAnswer}
              />
            </Collapse.Panel>
          ) : null}
          <Collapse.Panel itemKey="display" header={t("聊天显示")}>
            <div className="st-stack">
              <label>
                <input
                  type="checkbox"
                  checked={hideThinking}
                  onChange={(event) => onHideThinking(event.target.checked)}
                />
                {t("隐藏推理过程")}
              </label>
              <Space wrap>
                <Button
                  disabled={!onClearHistory}
                  onClick={() => onClearHistory?.()}
                >
                  {t("清空当前显示")}
                </Button>
                {onShowHistory ? (
                  <Button onClick={() => onShowHistory()}>
                    {t("显示历史")}
                  </Button>
                ) : null}
              </Space>
            </div>
          </Collapse.Panel>
          {busy && sessionId ? (
            <Collapse.Panel itemKey="queue" header={t("消息队列")}>
              <div className="st-stack">
                <Feedback message={action.message} error={action.error} />
                {isDsh ? (
                  <p>
                    {t(
                      "DeepSeek Harness 通过同一个运行中输入通道接收补充消息。"
                    )}
                  </p>
                ) : queue ? (
                  <p>
                    {t("引导 {steering} 条 · 后续 {followUp} 条", {
                      steering: queue.steering,
                      followUp: queue.followUp,
                    })}
                  </p>
                ) : null}
                <TextArea
                  aria-label={t("排队消息")}
                  value={queuedText}
                  onChange={setQueuedText}
                />
                <Space>
                  <Button
                    disabled={action.busy || !queuedText.trim()}
                    onClick={() => void enqueue("steer")}
                  >
                    {isDsh ? t("发送补充消息") : t("引导当前回复")}
                  </Button>
                  {isDsh ? null : (
                    <Button
                      disabled={action.busy || !queuedText.trim()}
                      onClick={() => void enqueue("followUp")}
                    >
                      {t("加入后续队列")}
                    </Button>
                  )}
                </Space>
              </div>
            </Collapse.Panel>
          ) : null}
        </Collapse>
        {!sessionId ? (
          <Typography.Text type="tertiary" className="chat-tools-empty">
            {t("发送第一条消息后可查看会话用量和历史。")}
          </Typography.Text>
        ) : null}
      </div>
    </aside>
  );
}

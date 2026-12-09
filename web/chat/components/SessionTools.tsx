import clsx from "clsx";
import {
  ChevronDown,
  Copy,
  Download,
  GitBranch,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "../../i18n/index.ts";
import type {
  AgentClient,
  SessionSummary,
  ThinkingLevel,
} from "../../lib/agent-client.ts";
import { confirmDialog } from "../../semi/confirm.tsx";
import { formatTimestamp } from "../../settings/model.ts";
import { Feedback, Loaded, useAction, useLoader } from "../../settings/ui.tsx";
import { copyText } from "../lib/clipboard.ts";
import styles from "./SessionTools.module.css";

const WIDTH_KEY = "thebe.chat.tools-width";
const SECTIONS_KEY = "thebe.chat.tools-sections";
const MIN_WIDTH = 300;
const MAX_WIDTH = 640;
const DEFAULT_WIDTH = 360;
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
      // Storage unavailable.
    }
  }, [width]);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Ignore synthetic pointer capture error.
    }
    dragRef.current = { startX: event.clientX, startWidth: widthRef.current };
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
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore.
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

function AccordionSection({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className={styles.section}>
      <button
        type="button"
        className={styles.sectionTrigger}
        aria-expanded={open}
        onClick={onToggle}
      >
        <span>{title}</span>
        <ChevronDown
          size={14}
          style={{
            color: "#71717a",
            transform: open ? "rotate(0deg)" : "rotate(-90deg)",
            transition: "transform 140ms ease",
          }}
        />
      </button>
      {open ? <div className={styles.sectionBody}>{children}</div> : null}
    </section>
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
      <ul className={styles.tree}>
        {children.map((child) => (
          <li key={child.thebeSessionId}>
            <button
              type="button"
              className={styles.treeItem}
              disabled={disabled || child.thebeSessionId === currentId}
              aria-current={
                child.thebeSessionId === currentId ? "true" : undefined
              }
              title={child.title || child.thebeSessionId}
              onClick={() => onSelect(child.thebeSessionId)}
            >
              {child.title || child.thebeSessionId}
            </button>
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
    <div className={styles.stack}>
      <div className={styles.searchBox}>
        <Search size={13} className={styles.searchIcon} />
        <input
          type="text"
          className={styles.searchInput}
          value={query}
          placeholder={t("搜索会话…")}
          aria-label={t("搜索会话")}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query ? (
          <button
            type="button"
            className={styles.clearBtn}
            aria-label={t("清空")}
            onClick={() => setQuery("")}
          >
            <X size={11} />
          </button>
        ) : null}
      </div>
      {filtered.length ? (
        tree(null, new Set())
      ) : (
        <p className={styles.empty}>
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
    <div className={styles.stack}>
      <Feedback message={action.message} error={action.error} />
      <div className={styles.group}>
        <span className={styles.groupTitle}>{t("会话用量与摘要")}</span>
        <Loaded loader={loader} label={t("会话用量与摘要")}>
          {({ meta, context, permission }) => {
            const used = context.contextUsage?.usedTokens ?? 0;
            const max = context.contextUsage?.maxTokens ?? 0;
            const pct =
              max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0;
            return (
              <>
                <div className={styles.statCard}>
                  <p className={styles.statText}>
                    {t("上下文 {used} / {max} tokens", { used, max })}
                  </p>
                  {max > 0 ? (
                    <div className={styles.progressTrack} aria-hidden="true">
                      <div
                        className={styles.progressFill}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  ) : null}
                  {context.sessionStats ? (
                    <p className={styles.muted}>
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
                    <p className={styles.muted}>
                      {context.estimatedCost.amount}{" "}
                      {context.estimatedCost.currency}
                    </p>
                  ) : null}
                </div>
                <p className={styles.summaryText}>
                  {meta.lastSummary || t("暂无自动摘要。")}
                </p>
                {meta.lastSummaryAt ? (
                  <span className={styles.muted}>
                    {formatTimestamp(meta.lastSummaryAt)}
                  </span>
                ) : null}
                <label className={styles.fieldLabel}>
                  <span>{t("此会话的审批策略")}</span>
                  <select
                    className={styles.select}
                    value={permission.mode ?? "default"}
                    disabled={busy || action.busy}
                    onChange={(e) =>
                      void changePermission(
                        e.target.value === "default" ? "" : e.target.value
                      )
                    }
                  >
                    {permissionModes.map(([value, label]) => (
                      <option
                        key={value || "default"}
                        value={value || "default"}
                      >
                        {t(label)}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            );
          }}
        </Loaded>
      </div>

      <div className={styles.group}>
        <span className={styles.groupTitle}>{t("会话操作")}</span>
        <div className={styles.row}>
          <button
            type="button"
            className={styles.btn}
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
          </button>
          <button
            type="button"
            className={styles.btn}
            disabled={busy || action.busy || isDsh}
            onClick={() => setOperation("revert")}
          >
            {t("回退最近一轮")}
          </button>
          <button
            type="button"
            className={styles.btn}
            disabled={busy || action.busy || isDsh}
            onClick={() => setOperation("unrevert")}
          >
            {t("恢复回退")}
          </button>
          <button
            type="button"
            className={styles.btn}
            disabled={action.busy}
            onClick={() => void download("html")}
          >
            <Download size={12} />
            <span>{t("导出 HTML")}</span>
          </button>
          <button
            type="button"
            className={styles.btn}
            disabled={action.busy}
            onClick={() => void download("jsonl")}
          >
            <Download size={12} />
            <span>{t("导出 JSONL")}</span>
          </button>
          <button
            type="button"
            className={styles.btn}
            disabled={!latestAnswer || action.busy}
            onClick={() =>
              void action.run(async () => {
                if (!(await copyText(latestAnswer!)))
                  throw new Error(t("浏览器无法访问剪贴板"));
              }, t("已复制回复"))
            }
          >
            <Copy size={12} />
            <span>{t("复制最新回复")}</span>
          </button>
        </div>

        {isDsh ? (
          <p className={styles.noticeBox}>
            {t(
              "DeepSeek Harness 支持压缩和导出。当前运行时无法分叉、回退或调整推理级别。"
            )}
          </p>
        ) : (
          <div className={styles.stack}>
            <Loaded loader={points} label={t("分叉位置")}>
              {({ points: turns }) => (
                <div className={styles.stack}>
                  <label className={styles.fieldLabel}>
                    <span>{t("分叉位置")}</span>
                    <select
                      className={styles.select}
                      value={point || "tip"}
                      disabled={busy}
                      onChange={(e) =>
                        setPoint(e.target.value === "tip" ? "" : e.target.value)
                      }
                    >
                      <option value="tip">{t("当前会话末尾")}</option>
                      {turns.map((turn) => (
                        <option key={turn.entryId} value={turn.entryId}>
                          {turn.text.slice(0, 80)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div>
                    <button
                      type="button"
                      className={styles.btn}
                      disabled={busy || !turns.length}
                      onClick={() => onFork(point || undefined)}
                    >
                      <GitBranch size={12} />
                      <span>{t("分叉到新会话")}</span>
                    </button>
                  </div>
                </div>
              )}
            </Loaded>
            <label className={styles.fieldLabel}>
              <span>{t("推理级别")}</span>
              <select
                className={styles.select}
                value={thinking || ""}
                disabled={busy || action.busy}
                onChange={(e) => {
                  if (e.target.value) void changeThinking(e.target.value);
                }}
              >
                <option value="" disabled>
                  {t("选择级别")}
                </option>
                {thinkingLevels.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {operation ? (
          <div className={styles.noticeBox}>
            <p style={{ margin: "0 0 8px" }} role="status">
              {t("此操作只移动会话历史的位置。文件、命令和服务变更会保留。")}
            </p>
            <div className={styles.row}>
              <button
                type="button"
                className={clsx(styles.btn, styles.btnPrimary)}
                disabled={busy || action.busy}
                onClick={() => void changeHistory()}
              >
                {operation === "revert" ? t("确认回退") : t("确认恢复")}
              </button>
              <button
                type="button"
                className={styles.btn}
                onClick={() => setOperation("")}
              >
                {t("取消")}
              </button>
            </div>
          </div>
        ) : null}
      </div>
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
      className={clsx(styles.topAction, open && styles.isActive)}
      aria-expanded={open}
      aria-controls="chat-tools-panel"
      onClick={onToggle}
    >
      <SlidersHorizontal size={13} />
      <span>{t("会话工具")}</span>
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

  function toggleSection(key: string) {
    const next = activeKeys.includes(key)
      ? activeKeys.filter((item) => item !== key)
      : [...activeKeys, key];
    setActiveKeys(next);
    try {
      localStorage.setItem(SECTIONS_KEY, JSON.stringify(next));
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
      className={clsx(styles.panel, overlay && styles.isOverlay)}
      style={{ width: `${width}px` }}
      aria-label={t("会话工具")}
    >
      <div
        {...resizerProps}
        className={styles.resizer}
        aria-label={t("调整会话工具宽度")}
        aria-controls="chat-tools-panel"
      />
      <header className={styles.head}>
        <span className={styles.title}>{t("会话工具")}</span>
        <button
          type="button"
          className={styles.iconBtn}
          aria-label={t("关闭会话工具")}
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </header>
      <div className={styles.body}>
        <AccordionSection
          title={t("会话树")}
          open={activeKeys.includes("tree")}
          onToggle={() => toggleSection("tree")}
        >
          <div className={styles.stack}>
            {onOpenProviderSettings ? (
              <div>
                <button
                  type="button"
                  className={clsx(styles.btn, styles.btnGhost)}
                  onClick={onOpenProviderSettings}
                >
                  {t("模型提供商")}
                </button>
              </div>
            ) : null}
            <SessionTree
              rows={sessions}
              currentId={sessionId}
              disabled={busy}
              onSelect={(id) => onSelect(id)}
            />
          </div>
        </AccordionSection>

        {sessionId ? (
          <AccordionSection
            title={t("会话详情")}
            open={activeKeys.includes("details")}
            onToggle={() => toggleSection("details")}
          >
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
          </AccordionSection>
        ) : null}

        <AccordionSection
          title={t("聊天显示")}
          open={activeKeys.includes("display")}
          onToggle={() => toggleSection("display")}
        >
          <div className={styles.stack}>
            <label className={styles.toggleRow}>
              <span>{t("隐藏推理过程")}</span>
              <input
                type="checkbox"
                className={styles.toggleInput}
                checked={hideThinking}
                onChange={(event) => onHideThinking(event.target.checked)}
              />
            </label>
            <div className={styles.row}>
              <button
                type="button"
                className={styles.btn}
                disabled={!onClearHistory}
                onClick={() => onClearHistory?.()}
              >
                {t("清空当前显示")}
              </button>
              {onShowHistory ? (
                <button
                  type="button"
                  className={styles.btn}
                  onClick={() => onShowHistory()}
                >
                  {t("显示历史")}
                </button>
              ) : null}
            </div>
          </div>
        </AccordionSection>

        {busy && sessionId ? (
          <AccordionSection
            title={t("消息队列")}
            open={activeKeys.includes("queue")}
            onToggle={() => toggleSection("queue")}
          >
            <div className={styles.stack}>
              <Feedback message={action.message} error={action.error} />
              {isDsh ? (
                <p className={styles.muted}>
                  {t("DeepSeek Harness 通过同一个运行中输入通道接收补充消息。")}
                </p>
              ) : queue ? (
                <p className={styles.muted}>
                  {t("引导 {steering} 条 · 后续 {followUp} 条", {
                    steering: queue.steering,
                    followUp: queue.followUp,
                  })}
                </p>
              ) : null}
              <textarea
                className={styles.textarea}
                aria-label={t("排队消息")}
                value={queuedText}
                onChange={(e) => setQueuedText(e.target.value)}
              />
              <div className={styles.row}>
                <button
                  type="button"
                  className={clsx(styles.btn, styles.btnPrimary)}
                  disabled={action.busy || !queuedText.trim()}
                  onClick={() => void enqueue("steer")}
                >
                  {isDsh ? t("发送补充消息") : t("引导当前回复")}
                </button>
                {isDsh ? null : (
                  <button
                    type="button"
                    className={styles.btn}
                    disabled={action.busy || !queuedText.trim()}
                    onClick={() => void enqueue("followUp")}
                  >
                    {t("加入后续队列")}
                  </button>
                )}
              </div>
            </div>
          </AccordionSection>
        ) : null}

        {!sessionId ? (
          <p className={styles.empty}>
            {t("发送第一条消息后可查看会话用量和历史。")}
          </p>
        ) : null}
      </div>
    </aside>
  );
}

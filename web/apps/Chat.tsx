import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AssistantRuntimeProvider } from "@assistant-ui/react";
import { connectionError } from "../lib/agent-client.ts";
import { Toast } from "../chat/components/Toast.tsx";
import { showToast } from "../chat/lib/toastState.ts";
import { ApprovalBar } from "../chat/components/ApprovalBar.tsx";
import {
  Composer,
  decodeModelKey,
  type SlashCommandItem,
} from "../chat/components/Composer.tsx";
import { ChatThreadList, ChatTopBar } from "../chat/components/ThreadList.tsx";
import {
  useThebeRuntime,
  type ThebeExternalMessage,
} from "../chat/runtime/useThebeRuntime.ts";
import { Thread } from "../chat/components/Thread.tsx";
import { useConversationChat } from "../chat/runtime/useConversationChat.ts";
import { useAgentModels } from "../chat/runtime/useAgentModels.ts";
import { splitFollowUps } from "../chat/lib/followUps.ts";
import { loadChatPrefs, saveChatPrefs } from "../lib/desktop-prefs.ts";
import { SessionToolsButton, SessionToolsPanel } from "./SessionTools.tsx";
import { Button, Typography } from "../semi/index.ts";
import { formatTimestamp } from "../settings/model.ts";
import { useI18n } from "../i18n/index.ts";
import type {
  AgentClient,
  SessionSummary,
  ThinkingLevel,
} from "../lib/agent-client.ts";
import "../chat/chat.css";

/** Regular conversations only; the resident Supervisor lives in its own app. */
type ChatTargetState = { kind: "session"; id: string } | { kind: "new" };

const MAIN_SESSION_ID = "thebe-main";

function targetKey(target: ChatTargetState): string {
  return target.kind === "session" ? target.id : "new";
}

function runtimeLabel(runtimeId: string | undefined): string | undefined {
  if (runtimeId === "pi-coding-agent") return "Pi";
  if (runtimeId === "deepseek-harness") return "DeepSeek Harness";
  return runtimeId;
}

const initialChatPrefs = loadChatPrefs();
const initialTarget: ChatTargetState =
  initialChatPrefs.target.kind === "session"
    ? { kind: "session", id: initialChatPrefs.target.id }
    : { kind: "new" };

export function Chat({
  client,
  bodyProps,
  requestedSession,
  onOpenProviderSettings,
  onOpenTicket,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
  requestedSession?: { id: string } | null;
  onOpenProviderSettings?: () => void;
  onOpenTicket?: (id: string) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [target, setTarget] = useState<ChatTargetState>(initialTarget);
  const [runtimeId, setRuntimeId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [siderOpen, setSiderOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [isNarrow, setIsNarrow] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>(
    initialChatPrefs.drafts
  );
  const [selectedModelKey, setSelectedModelKey] = useState(
    initialChatPrefs.modelKey
  );
  const [thinkingEnabled, setThinkingEnabled] = useState(false);
  const [hideThinking, setHideThinking] = useState(
    initialChatPrefs.hideThinking
  );
  const [clearedThrough, setClearedThrough] = useState<string | null>(null);
  const [delegating, setDelegating] = useState(false);
  const [reuseRequest, setReuseRequest] = useState<{
    seq: number;
    text: string;
  } | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const mounted = useRef(true);
  const pendingCreatedRef = useRef<string | null>(null);
  const appliedSessionRequest = useRef<{ id: string } | null>(null);

  const { models, refreshModels } = useAgentModels(client);

  const currentKey = targetKey(target);
  const currentKeyRef = useRef(currentKey);
  currentKeyRef.current = currentKey;
  const targetRef = useRef(target);
  targetRef.current = target;
  const draft = drafts[currentKey] ?? "";
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const setDraftForKey = useCallback(
    (key: string, valueOrUpdater: string | ((prev: string) => string)) => {
      setDrafts((current) => {
        const prev = current[key] ?? "";
        const next =
          typeof valueOrUpdater === "function"
            ? valueOrUpdater(prev)
            : valueOrUpdater;
        if (next === prev) return current;
        return { ...current, [key]: next };
      });
    },
    []
  );

  const refreshSessions = useCallback(async (): Promise<
    SessionSummary[] | undefined
  > => {
    try {
      const list = await client.listSessions();
      if (!mounted.current) return undefined;
      setSessions(list);
      return list;
    } catch {
      return undefined;
    }
  }, [client]);

  const handleHistoryRefresh = useCallback(() => {
    void refreshSessions().then((list) => {
      if (!list || !mounted.current) return;
      const active = targetRef.current;
      if (
        active.kind === "session" &&
        !list.some((item) => item.thebeSessionId === active.id)
      ) {
        setTarget({ kind: "new" });
      }
    });
  }, [refreshSessions]);

  const handleDraftRestore = useCallback(
    (text: string) => {
      setDraftForKey(currentKeyRef.current, (current) => current || text);
    },
    [setDraftForKey]
  );

  const handleSessionCreated = useCallback(
    (session: { thebeSessionId: string }) => {
      pendingCreatedRef.current = session.thebeSessionId;
      void refreshSessions();
    },
    [refreshSessions]
  );

  const conversation = useConversationChat({
    client,
    target,
    model: decodeModelKey(selectedModelKey),
    thinking: thinkingEnabled ? "medium" : undefined,
    onSessionCreated: handleSessionCreated,
    onSessionsChanged: () => void refreshSessions(),
    onHistoryRefresh: handleHistoryRefresh,
    onDraftRestore: handleDraftRestore,
  });
  const {
    messages,
    historyState,
    turn,
    notice,
    setNotice,
    approvals,
    send,
    stop,
    refresh,
    resolveApproval,
  } = conversation;

  useEffect(() => {
    mounted.current = true;
    void refreshSessions();
    client
      .health()
      .then((health) => {
        if (mounted.current) setRuntimeId(health.runtimeId ?? null);
      })
      .catch(() => {});
    return () => {
      mounted.current = false;
    };
  }, [client, refreshSessions]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const update = () =>
      setIsNarrow(el.clientWidth > 0 && el.clientWidth < 580);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setClearedThrough(null);
  }, [currentKey]);

  // Once a brand-new conversation's first turn finishes, follow it by id.
  useEffect(() => {
    if (turn) return;
    const created = pendingCreatedRef.current;
    if (!created) return;
    pendingCreatedRef.current = null;
    if (targetRef.current.kind === "new") {
      setTarget({ kind: "session", id: created });
    }
  }, [turn]);

  const chatPrefsRef = useRef({
    target,
    drafts,
    modelKey: selectedModelKey,
    hideThinking,
  });
  chatPrefsRef.current = {
    target,
    drafts,
    modelKey: selectedModelKey,
    hideThinking,
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      const current = chatPrefsRef.current;
      saveChatPrefs({
        target: current.target,
        drafts: current.drafts,
        modelKey: current.modelKey,
        hideThinking: current.hideThinking,
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [target, drafts, selectedModelKey, hideThinking]);

  const selectTarget = useCallback(
    (nextTarget: ChatTargetState) => {
      if (turn) {
        showToast(t("请先等待或停止当前回复"));
        return;
      }
      setTarget(nextTarget);
      if (isNarrow) setSiderOpen(false);
    },
    [isNarrow, t, turn]
  );

  const startNewChat = useCallback(() => {
    selectTarget({ kind: "new" });
  }, [selectTarget]);

  useEffect(() => {
    if (
      !requestedSession?.id ||
      turn ||
      appliedSessionRequest.current === requestedSession
    ) {
      return;
    }
    appliedSessionRequest.current = requestedSession;
    const id = requestedSession.id;
    if (id === MAIN_SESSION_ID) return;
    selectTarget({ kind: "session", id });
  }, [requestedSession, selectTarget, turn]);

  const refreshHistory = useCallback(() => {
    void refresh();
    void refreshSessions();
    refreshModels();
  }, [refresh, refreshModels, refreshSessions]);

  const handleRenameSession = useCallback(
    async (sessionId: string, newTitle: string) => {
      try {
        const updated = await client.renameSession(sessionId, newTitle);
        if (!mounted.current) return;
        setSessions((current) =>
          current.map((item) =>
            item.thebeSessionId === sessionId
              ? { ...item, ...updated, title: updated?.title ?? newTitle }
              : item
          )
        );
        showToast(t("已重命名对话"));
      } catch (failure) {
        if (!mounted.current) return;
        showToast(connectionError(failure), "error");
      }
    },
    [client, t]
  );

  const handleForkSession = useCallback(
    async (sessionId: string, entryId?: string) => {
      try {
        const created = await client.forkSession(sessionId, entryId);
        if (!mounted.current) return;
        setSessions((current) => [
          created,
          ...current.filter(
            (item) => item.thebeSessionId !== created.thebeSessionId
          ),
        ]);
        setTarget({ kind: "session", id: created.thebeSessionId });
        showToast(t("已分叉为新对话"));
        void refreshSessions();
      } catch (failure) {
        if (!mounted.current) return;
        showToast(connectionError(failure), "error");
      }
    },
    [client, refreshSessions, t]
  );

  const handleDeleteSession = useCallback(
    async (sessionId: string) => {
      try {
        await client.deleteSession(sessionId);
        if (!mounted.current) return;
        setSessions((current) =>
          current.filter((item) => item.thebeSessionId !== sessionId)
        );
        setDrafts((current) => {
          if (!(sessionId in current)) return current;
          const next = { ...current };
          delete next[sessionId];
          return next;
        });
        if (
          targetRef.current.kind === "session" &&
          targetRef.current.id === sessionId
        ) {
          setTarget({ kind: "new" });
        }
        showToast(t("已删除对话"));
      } catch (failure) {
        if (!mounted.current) return;
        showToast(connectionError(failure), "error");
      }
    },
    [client, t]
  );

  const handleToggleThinking = useCallback(async () => {
    if (turn) return;
    const next = !thinkingEnabled;
    setThinkingEnabled(next);
    if (targetRef.current.kind !== "session") {
      showToast(next ? t("已开启深度思考") : t("已关闭深度思考"));
      return;
    }
    try {
      await client.setSessionThinking(
        targetRef.current.id,
        next ? "medium" : "off"
      );
      if (!mounted.current) return;
      showToast(next ? t("已开启深度思考") : t("已关闭深度思考"));
    } catch (failure) {
      if (!mounted.current) return;
      setThinkingEnabled(!next);
      showToast(connectionError(failure), "error");
    }
  }, [client, t, thinkingEnabled, turn]);

  const handleSelectModel = useCallback(
    async (nextKey: string) => {
      if (turn) return;
      const prevKey = selectedModelKey;
      setSelectedModelKey(nextKey);

      if (!nextKey) {
        showToast(t("已恢复默认模型"));
        return;
      }
      const model = decodeModelKey(nextKey);
      if (!model) return;
      if (targetRef.current.kind !== "session") {
        showToast(t("已选择模型"));
        return;
      }
      try {
        await client.setSessionModel(targetRef.current.id, model);
        if (!mounted.current) return;
        showToast(t("已切换模型"));
      } catch (failure) {
        if (!mounted.current) return;
        setSelectedModelKey(prevKey);
        showToast(connectionError(failure), "error");
      }
    },
    [client, selectedModelKey, t, turn]
  );

  /** Hands the draft to a background Ticket so a long task keeps running. */
  const delegateToTicket = useCallback(async () => {
    const task =
      draftRef.current.trim() ||
      [...messages]
        .reverse()
        .find((message) => message.role === "user")
        ?.text?.trim() ||
      "";
    if (!task) {
      setNotice({ tone: "error", text: t("先写下要做的事，再交给后台工单。") });
      return;
    }
    setDelegating(true);
    setNotice(null);
    try {
      const ticket = await client.createTicket({
        task,
        title: task.split("\n")[0]!.slice(0, 60),
      });
      if (!mounted.current) return;
      setDraftForKey(currentKeyRef.current, "");
      setNotice({ tone: "info", text: t("已交给后台工单。") });
      const id = ticket?.ticket?.id;
      if (typeof id === "string" && id) onOpenTicket?.(id);
    } catch (failure) {
      if (!mounted.current) return;
      setNotice({ tone: "error", text: connectionError(failure) });
    } finally {
      if (mounted.current) setDelegating(false);
    }
  }, [client, messages, onOpenTicket, setDraftForKey, setNotice, t]);

  const activeSession =
    target.kind === "session"
      ? (sessions.find((item) => item.thebeSessionId === target.id) ?? null)
      : null;
  const sessionRuntime = runtimeId ?? activeSession?.runtimeId;

  const foreignSession =
    target.kind === "session" &&
    Boolean(runtimeId) &&
    Boolean(activeSession?.runtimeId) &&
    activeSession?.runtimeId !== runtimeId;

  const controlsDisabled =
    Boolean(turn) || historyState === "loading" || foreignSession;

  const visibleMessages = useMemo(() => {
    const firstVisible = clearedThrough
      ? messages.findIndex((item) => item.id === clearedThrough) + 1
      : 0;
    return messages.slice(firstVisible);
  }, [clearedThrough, messages]);

  const lastUserIndex = useMemo(() => {
    for (let i = visibleMessages.length - 1; i >= 0; i -= 1) {
      if (visibleMessages[i].role === "user") return i;
    }
    return -1;
  }, [visibleMessages]);
  const lastAssistantIndex = useMemo(() => {
    for (let i = visibleMessages.length - 1; i >= 0; i -= 1) {
      if (visibleMessages[i].role === "assistant") return i;
    }
    return -1;
  }, [visibleMessages]);

  const externalMessages = useMemo<ThebeExternalMessage[]>(() => {
    const items: ThebeExternalMessage[] = visibleMessages.map(
      (message, index) =>
        message.role === "user"
          ? {
              id: message.id,
              role: "user",
              text: message.text,
              attachments: message.attachments,
              editable: !turn && !foreignSession && index === lastUserIndex,
            }
          : {
              id: message.id,
              role: "assistant",
              text: message.text,
              thinking: hideThinking ? undefined : message.thinking,
              tools: message.tools,
              reloadable:
                !turn && !foreignSession && index === lastAssistantIndex,
            }
    );
    if (turn) {
      items.push({
        id: `turn-${turn.id}-user`,
        role: "user",
        text: turn.userText,
        attachments: turn.userAttachments,
      });
      items.push({
        id: `turn-${turn.id}-assistant`,
        role: "assistant",
        text: turn.streamingText,
        thinking: hideThinking ? undefined : turn.thinkingText,
        tools: turn.tools,
        streaming: true,
      });
    }
    return items;
  }, [
    visibleMessages,
    hideThinking,
    turn,
    foreignSession,
    lastUserIndex,
    lastAssistantIndex,
  ]);

  const suggestions = useMemo(() => {
    const last = visibleMessages[lastAssistantIndex];
    if (!last || last.role !== "assistant" || turn) return [];
    const { items } = splitFollowUps(last.text);
    return items.map((item) => ({ prompt: item, title: item }));
  }, [visibleMessages, lastAssistantIndex, turn]);

  const regularSessions = useMemo(
    () =>
      sessions.filter((session) => session.thebeSessionId !== MAIN_SESSION_ID),
    [sessions]
  );

  const runtime = useThebeRuntime({
    messages: externalMessages,
    isRunning: Boolean(turn),
    isDisabled: historyState !== "ready" || foreignSession,
    activeThreadId: target.kind === "session" ? target.id : "__new__",
    mainTitle: t("新对话"),
    sessions: regularSessions,
    suggestions,
    onSend: async (text, payload) => {
      await send(text, payload);
    },
    onCancel: async () => {
      await stop();
    },
    onReload: async () => {
      if (turn) return;
      const lastUser = [...visibleMessages]
        .reverse()
        .find(
          (message) => message.role === "user" && message.text.trim().length > 0
        );
      if (lastUser) await send(lastUser.text);
    },
    onEdit:
      sessionRuntime === "deepseek-harness" || target.kind !== "session"
        ? undefined
        : async (text: string) => {
            if (turn) return;
            await client
              .changeSessionHistory(target.id, "revert")
              .catch(() => {});
            await send(text);
          },
    onSwitchToThread: (threadId) =>
      selectTarget({ kind: "session", id: threadId }),
    onSwitchToNewThread: startNewChat,
    onRenameThread: handleRenameSession,
    onDeleteThread: handleDeleteSession,
  });

  const exportMarkdown = useCallback(() => {
    if (visibleMessages.length === 0) {
      showToast(t("当前没有可导出的对话"), "info");
      return;
    }
    const lines = visibleMessages.map((message) =>
      message.role === "user"
        ? `## User\n\n${message.text}`
        : `## Assistant\n\n${message.text}`
    );
    const blob = new Blob([lines.join("\n\n---\n\n")], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `thebe-chat-${currentKey}.md`;
    link.click();
    URL.revokeObjectURL(url);
    showToast(t("已导出 Markdown 对话记录"), "info");
  }, [visibleMessages, currentKey, t]);

  const clearDraftAndAttachments = useCallback(() => {
    setDraftForKey(currentKeyRef.current, "");
    setReuseRequest((prev) => ({
      seq: (prev?.seq ?? 0) + 1,
      text: "",
    }));
  }, [setDraftForKey]);

  const slashCommands = useMemo<SlashCommandItem[]>(() => {
    const list: SlashCommandItem[] = [
      { name: "new", description: t("新建会话"), run: startNewChat },
      {
        name: "tools",
        description: t("打开或关闭会话工具面板"),
        run: () => setToolsOpen((prev) => !prev),
      },
      {
        name: "clear",
        description: t("清空当前草稿与附件"),
        run: clearDraftAndAttachments,
      },
      {
        name: "export",
        description: t("导出当前对话为 Markdown"),
        run: exportMarkdown,
      },
    ];
    if (sessionRuntime !== "deepseek-harness") {
      list.splice(1, 0, {
        name: "think",
        description: t("切换深度思考模式"),
        run: () => void handleToggleThinking(),
      });
    }
    return [
      ...list,
      {
        name: "ticket",
        description: t("把当前草稿交给后台工单"),
        run: () => void delegateToTicket(),
      },
    ];
  }, [
    t,
    startNewChat,
    clearDraftAndAttachments,
    exportMarkdown,
    sessionRuntime,
    handleToggleThinking,
    delegateToTicket,
  ]);

  const conversationTitle =
    target.kind === "new"
      ? t("新对话")
      : activeSession?.title?.trim() || t("未命名对话");

  const foreignSessionHint = foreignSession
    ? t(
        "这个会话由 {runtime} 运行时创建，当前运行时只能查看历史；切换运行时后才能继续对话。",
        { runtime: runtimeLabel(activeSession?.runtimeId) ?? "" }
      )
    : "";
  const emptySessionHint =
    target.kind === "session" &&
    !foreignSession &&
    historyState === "ready" &&
    messages.length === 0 &&
    !turn
      ? t("这个会话没有可读取的消息。")
      : "";

  const noticeNode = notice ? (
    <p
      className={
        notice.tone === "error"
          ? "chat-notice chat-notice-error"
          : "chat-notice chat-notice-info"
      }
      role={notice.tone === "error" ? "alert" : "status"}
    >
      {notice.text}
    </p>
  ) : foreignSessionHint ? (
    <p className="chat-notice chat-notice-info" role="status">
      {foreignSessionHint}
    </p>
  ) : emptySessionHint ? (
    <p className="chat-notice chat-notice-info" role="status">
      {emptySessionHint}
    </p>
  ) : null;

  const sessionId = target.kind === "session" ? target.id : null;

  const recentSessions = [...regularSessions]
    .sort((left, right) =>
      (right.lastActiveAt ?? right.updatedAt ?? "").localeCompare(
        left.lastActiveAt ?? left.updatedAt ?? ""
      )
    )
    .slice(0, 4);

  const recentNode =
    recentSessions.length > 0 ? (
      <div className="chat-recent">
        <div className="chat-recent-head">
          <Typography.Text type="tertiary" size="small">
            {t("最近的会话")}
          </Typography.Text>
          <Button
            size="small"
            theme="borderless"
            onClick={() => setSiderOpen(true)}
          >
            {t("全部会话")}
          </Button>
        </div>
        <div className="chat-recent-list">
          {recentSessions.map((session) => (
            <Button
              key={session.thebeSessionId}
              className="chat-recent-item"
              theme="borderless"
              onClick={() =>
                selectTarget({ kind: "session", id: session.thebeSessionId })
              }
            >
              <span className="chat-recent-title">
                {session.title || session.thebeSessionId}
              </span>
              <span className="chat-recent-meta">
                {runtimeId && session.runtimeId !== runtimeId ? (
                  <span className="chat-recent-badge">{t("只读")}</span>
                ) : null}
                {formatTimestamp(session.lastActiveAt ?? session.updatedAt)}
              </span>
            </Button>
          ))}
        </div>
      </div>
    ) : null;

  const queueSummary = null;

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <div {...bodyProps} className="window-body aui-chat-root">
        <Toast />
        <ChatTopBar
          siderOpen={siderOpen}
          onToggleSider={() => setSiderOpen((value) => !value)}
          title={conversationTitle}
          onNewChat={startNewChat}
          onRefresh={refreshHistory}
          streaming={Boolean(turn)}
          loadingHistory={historyState === "loading"}
          controls={
            foreignSession ? null : (
              <>
                <button
                  type="button"
                  className="chat-workflow-button"
                  disabled={delegating || historyState !== "ready"}
                  onClick={() => void delegateToTicket()}
                >
                  {delegating ? t("正在交给后台工单…") : t("交给后台工单")}
                </button>
                <SessionToolsButton
                  open={toolsOpen}
                  onToggle={() => {
                    if (!sessionId) {
                      showToast(t("先开始一段对话，再查看会话工具"));
                      return;
                    }
                    setToolsOpen((value) => !value);
                  }}
                />
              </>
            )
          }
        />
        <div ref={rootRef} className="aui-chat-layout">
          <ChatThreadList
            open={siderOpen}
            overlay={isNarrow}
            runtimeId={runtimeId}
            streaming={Boolean(turn)}
            onRefresh={refreshHistory}
            onFork={
              sessionRuntime === "deepseek-harness"
                ? undefined
                : handleForkSession
            }
            onClose={() => setSiderOpen(false)}
          />
          <div className="aui-chat-main">
            <Thread
              loadingHistory={
                historyState === "loading" && messages.length === 0
              }
              failedHistory={historyState === "failed" && messages.length === 0}
              stopping={turn?.phase === "stopping"}
              runtimeLabel={runtimeLabel(
                sessionRuntime ?? runtimeId ?? undefined
              )}
              suggestionsDisabled={historyState !== "ready" || foreignSession}
              recent={recentNode}
              onRetry={refreshHistory}
              onReuseMessage={(text) =>
                setReuseRequest((prev) => ({
                  seq: (prev?.seq ?? 0) + 1,
                  text,
                }))
              }
              footer={
                <div className="aui-chat-footer">
                  {noticeNode}
                  {approvals.length > 0 ? (
                    <ApprovalBar
                      approvals={approvals}
                      onResolve={(id, decision) =>
                        void resolveApproval(id, decision)
                      }
                    />
                  ) : null}
                  <Composer
                    draftSyncKey={currentKey}
                    initialDraft={draft}
                    onDraftChange={(value) =>
                      setDraftForKey(currentKeyRef.current, value)
                    }
                    reuseRequest={reuseRequest}
                    streaming={Boolean(turn)}
                    stopping={turn?.phase === "stopping"}
                    disabled={historyState !== "ready" || foreignSession}
                    thinkingEnabled={thinkingEnabled}
                    onToggleThinking={
                      sessionRuntime === "deepseek-harness"
                        ? undefined
                        : () => void handleToggleThinking()
                    }
                    models={models}
                    selectedModelKey={selectedModelKey}
                    onSelectModel={(key) => void handleSelectModel(key)}
                    controlsDisabled={controlsDisabled}
                    slashCommands={slashCommands}
                  />
                </div>
              }
            />
          </div>
          {toolsOpen && !foreignSession && sessionId ? (
            <SessionToolsPanel
              open
              onClose={() => setToolsOpen(false)}
              overlay={isNarrow}
              client={client}
              sessions={regularSessions}
              sessionId={sessionId}
              runtimeId={sessionRuntime}
              busy={Boolean(turn) || activeSession?.streaming === true}
              queue={queueSummary}
              onSelect={(id) => selectTarget({ kind: "session", id })}
              onRefresh={refreshHistory}
              onFork={(entryId) => void handleForkSession(sessionId, entryId)}
              onQueue={async (text, mode) => {
                const latest = await client.getSession(sessionId);
                if (latest.streaming !== true) {
                  throw new Error(t("回复已结束。请在聊天中发送下一条消息。"));
                }
                return client.sendMessage(
                  { kind: "session", id: sessionId },
                  text,
                  { mode }
                );
              }}
              onThinkingChanged={(level: ThinkingLevel) =>
                setThinkingEnabled(level !== "off")
              }
              hideThinking={hideThinking}
              onHideThinking={setHideThinking}
              onClearHistory={
                !turn && messages.length && !clearedThrough
                  ? () => setClearedThrough(messages.at(-1)!.id)
                  : undefined
              }
              onShowHistory={
                clearedThrough ? () => setClearedThrough(null) : undefined
              }
              latestAnswer={
                messages.findLast((message) => message.role === "assistant")
                  ?.text
              }
              onOpenProviderSettings={onOpenProviderSettings}
            />
          ) : null}
        </div>
      </div>
    </AssistantRuntimeProvider>
  );
}

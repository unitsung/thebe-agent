import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AgentResponseError,
  connectionError,
  sendError,
  trimToolOutput,
} from "../lib/agent-client.ts";
import { Toast } from "../chat-demo/base/Toast.tsx";
import { showToast } from "../chat-demo/base/toastState.ts";
import {
  MAX_ATTACHMENTS,
  prepareDraftAttachment,
} from "../chat-demo/chatInput/attachments.ts";
import {
  ChatInput,
  decodeModelKey,
} from "../chat-demo/chatInput/ChatInput.tsx";
import { DragMask, useFileDrop } from "../chat-demo/chatInput/DragMask.tsx";
import { ApprovalList } from "../chat-demo/messages/ApprovalCard.tsx";
import { MessageList } from "../chat-demo/messages/MessageList.tsx";
import { ChatTopBar, SessionSider } from "../chat-demo/sider/SessionSider.tsx";
import { Welcome } from "../chat-demo/Welcome.tsx";
import {
  loadChatPrefs,
  saveChatPrefs,
  type ChatPrefs,
} from "../lib/desktop-prefs.ts";
import { SessionToolsButton, SessionToolsPanel } from "./SessionTools.tsx";
import { Button, Typography } from "../semi/index.ts";
import { formatTimestamp } from "../settings/model.ts";
import { useI18n } from "../i18n/index.ts";
import type {
  AgentClient,
  ChatMessage,
  ChatTarget,
  ModelInfo,
  PendingPermissionItem,
  RuntimeAttachment,
  SessionSummary,
  ThinkingLevel,
  ToolStep,
} from "../lib/agent-client.ts";
import type { PendingApproval } from "../chat-demo/messages/ApprovalCard.tsx";
import type { DraftAttachment } from "../chat-demo/chatInput/attachments.ts";
import "../chat-demo/theme.css";

interface ChatTurn {
  id: number;
  phase: "sending" | "stopping";
  userText: string;
  userAttachments?: RuntimeAttachment[];
  thinkingText: string;
  streamingText: string;
  tools: ToolStep[];
  queue: { steering: number; followUp: number };
}

interface ChatNotice {
  tone: "info" | "error";
  text: string;
}

function runtimeLabel(runtimeId: string | undefined): string | undefined {
  if (runtimeId === "pi-coding-agent") return "Pi";
  if (runtimeId === "deepseek-harness") return "DeepSeek Harness";
  return runtimeId;
}

function targetKey(target: ChatTarget): string {
  if (target.kind === "main") return "main";
  if (target.kind === "new") return "new";
  return target.id;
}

function mapPermissionsForSession(
  permissions: PendingPermissionItem[],
  sessionId: string | null
): PendingApproval[] {
  if (!sessionId || !Array.isArray(permissions)) return [];
  return permissions
    .filter((item) => item && item.sessionId === sessionId)
    .map((item): PendingApproval => ({
      id: item.id,
      sessionId: item.sessionId,
      toolName: item.toolName,
      argsSummary:
        typeof item.argsSummary === "string" && item.argsSummary.trim()
          ? item.argsSummary
          : undefined,
      risk: item.risk === "high" ? "high" : "standard",
      state: "pending",
    }));
}

const initialChatPrefs = loadChatPrefs();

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
  const [target, setTarget] = useState<ChatTarget>(initialChatPrefs.target);
  const [mainSessionId, setMainSessionId] = useState("thebe-main");
  const [runtimeId, setRuntimeId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [siderOpen, setSiderOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [isNarrow, setIsNarrow] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>(
    initialChatPrefs.drafts
  );
  const [draftAttachments, setDraftAttachments] = useState<
    Record<string, DraftAttachment[]>
  >({});
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [historyState, setHistoryState] = useState<
    "loading" | "ready" | "failed"
  >("loading");
  const [turn, setTurn] = useState<ChatTurn | null>(null);
  const [notice, setNotice] = useState<ChatNotice | null>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [selectedModelKey, setSelectedModelKey] = useState(
    initialChatPrefs.modelKey
  );
  const [thinkingEnabled, setThinkingEnabled] = useState(false);
  const [hideThinking, setHideThinking] = useState(
    initialChatPrefs.hideThinking
  );
  const [clearedThrough, setClearedThrough] = useState<string | null>(null);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [delegating, setDelegating] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const historyRead = useRef<AbortController | null>(null);
  const activeTurn = useRef<number | null>(null);
  const activeTargetRef = useRef<ChatTarget>({ kind: "main" });
  const latestTurnRef = useRef<ChatTurn | null>(null);
  const stoppedTurnId = useRef<number | null>(null);
  const streamAbort = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const mounted = useRef(true);
  const mainSessionIdRef = useRef("thebe-main");
  const mainInitializedRef = useRef(false);
  const skipNextLoadForIdRef = useRef<string | null>(null);
  const appliedSessionRequest = useRef<{ id: string } | null>(null);
  const foreignSessionRef = useRef(false);

  const currentKey = targetKey(target);
  const draft = drafts[currentKey] ?? "";
  const attachments = draftAttachments[currentKey] ?? [];
  const attachmentsRef = useRef(draftAttachments);
  attachmentsRef.current = draftAttachments;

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

  const setAttachmentsForKey = useCallback(
    (
      key: string,
      updater:
        | DraftAttachment[]
        | ((prev: DraftAttachment[]) => DraftAttachment[])
    ) => {
      setDraftAttachments((current) => {
        const prev = current[key] ?? [];
        const next = typeof updater === "function" ? updater(prev) : updater;
        if (next === prev) return current;
        if (next.length === 0) {
          if (!(key in current)) return current;
          const copy = { ...current };
          delete copy[key];
          return copy;
        }
        return { ...current, [key]: next };
      });
    },
    []
  );

  const setDraft = useCallback(
    (value: string) => setDraftForKey(currentKey, value),
    [currentKey, setDraftForKey]
  );

  const handleAddFiles = useCallback(
    async (incomingFiles: File[]) => {
      if (!Array.isArray(incomingFiles) || incomingFiles.length === 0) return;
      const key = currentKey;
      const existingCount = (attachmentsRef.current[key] ?? []).length;
      const remaining = MAX_ATTACHMENTS - existingCount;
      if (remaining <= 0) {
        showToast(`单条消息最多添加 ${MAX_ATTACHMENTS} 个附件`, "error");
        return;
      }
      const slice = incomingFiles.slice(0, remaining);
      if (incomingFiles.length > remaining) {
        showToast(`单条消息最多添加 ${MAX_ATTACHMENTS} 个附件`, "error");
      }
      const added: DraftAttachment[] = [];
      for (const file of slice) {
        const result = await prepareDraftAttachment(file);
        if (!mounted.current) return;
        if (result.ok) {
          added.push(result.attachment);
        } else {
          showToast(result.error, "error");
        }
      }
      if (added.length > 0) {
        setAttachmentsForKey(key, (prev) =>
          [...prev, ...added].slice(0, MAX_ATTACHMENTS)
        );
      }
    },
    [currentKey, setAttachmentsForKey]
  );

  const handleRemoveAttachment = useCallback(
    (attachmentId: string) => {
      setAttachmentsForKey(currentKey, (prev) =>
        prev.filter((item) => item.id !== attachmentId)
      );
    },
    [currentKey, setAttachmentsForKey]
  );

  const draggingFiles = useFileDrop(
    rootRef,
    (files) => void handleAddFiles(files),
    Boolean(turn) || historyState !== "ready"
  );

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const updateWidth = () => {
      setIsNarrow(el.clientWidth > 0 && el.clientWidth < 580);
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const refreshSessions = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const list = await client.listSessions(signal);
        if (signal?.aborted || !mounted.current) return;
        setSessions(list);
      } catch {
        // Best-effort session list refresh.
      }
    },
    [client]
  );

  const refreshModels = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const list = await client.listModels(signal);
        if (signal?.aborted || !mounted.current) return;
        setModels(list);
      } catch {
        // Best-effort model list refresh.
      }
    },
    [client]
  );

  const loadTarget = useCallback(
    async (nextTarget: ChatTarget) => {
      historyRead.current?.abort();
      const controller = new AbortController();
      historyRead.current = controller;
      setNotice(null);
      setClearedThrough(null);

      if (nextTarget.kind === "new") {
        setMessages([]);
        setApprovals([]);
        setHistoryState("ready");
        void refreshSessions(controller.signal);
        return;
      }

      setHistoryState("loading");
      try {
        const [historyResult, pendingPermissions] = await Promise.all([
          client.sessionHistory(nextTarget, controller.signal),
          client.listPermissions(controller.signal),
        ]);
        if (controller.signal.aborted || !mounted.current) return;

        if (nextTarget.kind === "main") {
          if (historyResult.sessionId) {
            mainSessionIdRef.current = historyResult.sessionId;
            setMainSessionId(historyResult.sessionId);
          }
          mainInitializedRef.current = Boolean(historyResult.initialized);
        }

        setMessages(historyResult.messages);
        setApprovals(
          mapPermissionsForSession(pendingPermissions, historyResult.sessionId)
        );
        setHistoryState("ready");
        void refreshSessions(controller.signal);
      } catch (failure) {
        if (controller.signal.aborted || !mounted.current) return;
        if (
          nextTarget.kind === "session" &&
          (failure as { status?: number } | null)?.status === 404
        ) {
          setTarget({ kind: "main" });
          return;
        }
        setNotice({ tone: "error", text: connectionError(failure) });
        setHistoryState("failed");
      }
    },
    [client, refreshSessions]
  );

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    void refreshModels(controller.signal);
    void client
      .health()
      .then((health) => {
        if (!controller.signal.aborted) setRuntimeId(health.runtimeId ?? null);
      })
      .catch(() => {});
    return () => {
      mounted.current = false;
      controller.abort();
      historyRead.current?.abort();
      streamAbort.current?.abort();
    };
  }, [client, refreshModels]);

  useEffect(() => {
    if (
      target.kind === "session" &&
      skipNextLoadForIdRef.current === target.id
    ) {
      skipNextLoadForIdRef.current = null;
      return;
    }
    void loadTarget(target);
  }, [target, loadTarget]);

  const chatPrefsRef = useRef<ChatPrefs | null>(null);
  chatPrefsRef.current = {
    target,
    drafts,
    modelKey: selectedModelKey,
    hideThinking,
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      const current = chatPrefsRef.current;
      if (!current) return;
      saveChatPrefs({
        target:
          current.target.kind === "new" ? { kind: "main" } : current.target,
        drafts: current.drafts,
        modelKey: current.modelKey,
        hideThinking: current.hideThinking,
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [target, drafts, selectedModelKey, hideThinking]);

  const refreshHistory = useCallback(async () => {
    if (activeTurn.current) return;
    void refreshModels();
    await loadTarget(target);
  }, [loadTarget, refreshModels, target]);

  const reconcileStoppedTurn = useCallback(
    async (sendTarget: ChatTarget) => {
      try {
        const [historyResult, pendingPermissions] = await Promise.all([
          client.sessionHistory(sendTarget),
          client.listPermissions(),
        ]);
        if (!mounted.current) return;
        if (sendTarget.kind === "main") {
          mainInitializedRef.current = Boolean(historyResult.initialized);
        }
        setMessages(historyResult.messages);
        setApprovals(
          mapPermissionsForSession(pendingPermissions, historyResult.sessionId)
        );
        setHistoryState("ready");
        setNotice({ tone: "info", text: "已停止回复。" });
        void refreshSessions();
      } catch (refreshFailure) {
        if (!mounted.current) return;
        setHistoryState("failed");
        setNotice({ tone: "error", text: connectionError(refreshFailure) });
      }
    },
    [client, refreshSessions]
  );

  const selectTarget = useCallback(
    (nextTarget: ChatTarget) => {
      if (activeTurn.current) {
        showToast("请先等待或停止当前回复");
        return;
      }
      setTarget(nextTarget);
      if (isNarrow) {
        setSiderOpen(false);
      }
    },
    [isNarrow]
  );

  const startNewChat = useCallback(() => {
    selectTarget({ kind: "new" });
  }, [selectTarget]);

  useEffect(() => {
    if (
      !requestedSession?.id ||
      turn ||
      appliedSessionRequest.current === requestedSession
    )
      return;
    appliedSessionRequest.current = requestedSession;
    const id = requestedSession.id;
    selectTarget(
      id === mainSessionIdRef.current
        ? { kind: "main" }
        : { kind: "session", id }
    );
  }, [requestedSession, selectTarget, turn]);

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
        showToast("已重命名对话");
      } catch (failure) {
        if (!mounted.current) return;
        showToast(connectionError(failure), "error");
      }
    },
    [client]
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
        showToast("已分叉为新对话");
        void refreshSessions();
      } catch (failure) {
        if (!mounted.current) return;
        showToast(connectionError(failure), "error");
      }
    },
    [client, refreshSessions]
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
        setAttachmentsForKey(sessionId, []);
        if (target.kind === "session" && target.id === sessionId) {
          setTarget({ kind: "main" });
        }
        showToast("已删除对话");
      } catch (failure) {
        if (!mounted.current) return;
        showToast(connectionError(failure), "error");
      }
    },
    [client, target]
  );

  const handleToggleThinking = useCallback(async () => {
    if (activeTurn.current) return;
    const next = !thinkingEnabled;
    setThinkingEnabled(next);

    const initializedSessionId =
      target.kind === "session"
        ? target.id
        : target.kind === "main" && mainInitializedRef.current
          ? mainSessionIdRef.current
          : null;

    if (!initializedSessionId) {
      showToast(next ? "已开启深度思考" : "已关闭深度思考");
      return;
    }

    try {
      await client.setSessionThinking(
        initializedSessionId,
        next ? "medium" : "off"
      );
      if (!mounted.current) return;
      showToast(next ? "已开启深度思考" : "已关闭深度思考");
    } catch (failure) {
      if (!mounted.current) return;
      setThinkingEnabled(!next);
      showToast(connectionError(failure), "error");
    }
  }, [client, target, thinkingEnabled]);

  const handleSelectModel = useCallback(
    async (nextKey: string) => {
      if (activeTurn.current) return;
      const prevKey = selectedModelKey;
      setSelectedModelKey(nextKey);

      if (!nextKey) {
        showToast("已恢复默认模型");
        return;
      }

      const model = decodeModelKey(nextKey);
      if (!model) return;

      const initializedSessionId =
        target.kind === "session"
          ? target.id
          : target.kind === "main" && mainInitializedRef.current
            ? mainSessionIdRef.current
            : null;

      if (!initializedSessionId) {
        showToast("已选择模型");
        return;
      }

      try {
        await client.setSessionModel(initializedSessionId, model);
        if (!mounted.current) return;
        showToast("已切换模型");
      } catch (failure) {
        if (!mounted.current) return;
        setSelectedModelKey(prevKey);
        showToast(connectionError(failure), "error");
      }
    },
    [client, selectedModelKey, target]
  );

  /**
   * Hands the draft to a background Ticket so a long task keeps running while
   * the conversation stays free. The first line becomes the Ticket title.
   */
  const delegateToTicket = useCallback(async () => {
    const task =
      draft.trim() ||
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
      setDraft("");
      setNotice({ tone: "info", text: t("已交给后台工单。") });
      const id = ticket?.ticket?.id;
      if (typeof id === "string" && id) onOpenTicket?.(id);
    } catch (failure) {
      if (!mounted.current) return;
      setNotice({ tone: "error", text: connectionError(failure) });
    } finally {
      if (mounted.current) setDelegating(false);
    }
  }, [client, draft, messages, onOpenTicket, setDraft, t]);

  const handleResolveApproval = useCallback(
    async (
      approvalId: string,
      decision: { response: "allow" | "deny"; remember: boolean }
    ) => {
      setApprovals((current) =>
        current.map((item) =>
          item.id === approvalId
            ? { ...item, state: "resolving", error: undefined }
            : item
        )
      );
      try {
        await client.resolvePermission(approvalId, decision);
        if (!mounted.current) return;
        setApprovals((current) =>
          current.map((item) =>
            item.id === approvalId
              ? {
                  ...item,
                  state: decision.response === "allow" ? "allowed" : "denied",
                  error: undefined,
                }
              : item
          )
        );
      } catch (failure) {
        if (!mounted.current) return;
        setApprovals((current) =>
          current.map((item) =>
            item.id === approvalId
              ? {
                  ...item,
                  state: "pending",
                  error: connectionError(failure),
                }
              : item
          )
        );
      }
    },
    [client]
  );

  const send = useCallback(
    async (overrideText?: string) => {
      const fromOverride = typeof overrideText === "string";
      const text = (fromOverride ? overrideText : draft).trim();
      const pendingAttachments: DraftAttachment[] = fromOverride
        ? []
        : attachments;
      if (
        (!text && pendingAttachments.length === 0) ||
        activeTurn.current ||
        foreignSessionRef.current ||
        historyState !== "ready"
      ) {
        return;
      }
      const id = ++sequence.current;
      activeTurn.current = id;
      stoppedTurnId.current = null;
      const userAttachments = pendingAttachments.map((item) => ({
        name: item.name,
        mediaType: item.mediaType,
        previewUrl: item.previewUrl,
      }));
      const initialTurn: ChatTurn = {
        id,
        phase: "sending",
        userText: text,
        userAttachments,
        thinkingText: "",
        streamingText: "",
        tools: [],
        queue: { steering: 0, followUp: 0 },
      };
      latestTurnRef.current = initialTurn;
      setTurn(initialTurn);
      if (!fromOverride) {
        setDraftForKey(currentKey, "");
        if (pendingAttachments.length > 0) {
          setAttachmentsForKey(currentKey, []);
        }
      }
      setNotice(null);

      const modelObj = decodeModelKey(selectedModelKey);
      const thinkingLevel: ThinkingLevel | undefined = thinkingEnabled
        ? "medium"
        : undefined;

      streamAbort.current?.abort();
      const controller = new AbortController();
      streamAbort.current = controller;
      let streamTask: Promise<void> | null = null;
      let sendTarget: ChatTarget = target;
      let restoreKey = currentKey;

      try {
        let streamSessionId =
          target.kind === "session" ? target.id : mainSessionIdRef.current;

        if (target.kind === "new") {
          const titleSource = text || pendingAttachments[0]?.name || "新对话";
          const created = await client.createSession(
            {
              title: titleSource.slice(0, 48),
              ...(modelObj ? { model: modelObj } : {}),
            },
            controller.signal
          );
          if (controller.signal.aborted || !mounted.current) return;
          const newSessionId = created.thebeSessionId;
          if (thinkingLevel) {
            await client
              .setSessionThinking(newSessionId, thinkingLevel)
              .catch(() => {});
          }
          sendTarget = { kind: "session", id: newSessionId };
          streamSessionId = newSessionId;
          restoreKey = newSessionId;
          skipNextLoadForIdRef.current = newSessionId;
          setSessions((current) => [
            created,
            ...current.filter((item) => item.thebeSessionId !== newSessionId),
          ]);
          setTarget(sendTarget);
        }

        activeTargetRef.current = sendTarget;

        const after = await client
          .logCursorFor(streamSessionId, controller.signal)
          .catch(() => 0);
        if (controller.signal.aborted || !mounted.current) return;

        const updateTurn = (updater: (current: ChatTurn) => ChatTurn) => {
          setTurn((current) => {
            if (!current || current.id !== id) return current;
            const next = updater(current);
            latestTurnRef.current = next;
            return next;
          });
        };

        streamTask = client.streamSessionLogFor(
          streamSessionId,
          after,
          (rawEvent) => {
            const event = rawEvent as Record<string, any>;
            if (activeTurn.current !== id || !mounted.current) return;
            if (event.type === "queue_update") {
              updateTurn((current) => ({
                ...current,
                queue: { steering: event.steering, followUp: event.followUp },
              }));
            } else if (
              event.type === "text_delta" &&
              typeof event.text === "string"
            ) {
              updateTurn((current) => ({
                ...current,
                streamingText: current.streamingText + event.text,
              }));
            } else if (
              event.type === "thinking_delta" &&
              typeof event.text === "string"
            ) {
              updateTurn((current) => ({
                ...current,
                thinkingText: current.thinkingText + event.text,
              }));
            } else if (
              event.type === "tool_start" &&
              typeof event.toolCallId === "string" &&
              typeof event.toolName === "string"
            ) {
              updateTurn((current) => {
                const exists = current.tools.some(
                  (tool) => tool.id === event.toolCallId
                );
                const tools: ToolStep[] = exists
                  ? current.tools.map((tool): ToolStep =>
                      tool.id === event.toolCallId
                        ? { ...tool, name: event.toolName, status: "running" }
                        : tool
                    )
                  : [
                      ...current.tools,
                      {
                        id: event.toolCallId,
                        name: event.toolName,
                        status: "running",
                      },
                    ];
                return { ...current, tools };
              });
            } else if (
              event.type === "tool_update" &&
              typeof event.toolCallId === "string"
            ) {
              const output = trimToolOutput(event.text);
              if (!output) return;
              updateTurn((current) => {
                const exists = current.tools.some(
                  (tool) => tool.id === event.toolCallId
                );
                const tools: ToolStep[] = exists
                  ? current.tools.map((tool): ToolStep =>
                      tool.id === event.toolCallId ? { ...tool, output } : tool
                    )
                  : [
                      ...current.tools,
                      {
                        id: event.toolCallId,
                        name:
                          typeof event.toolName === "string"
                            ? event.toolName
                            : "tool",
                        status: "running",
                        output,
                      },
                    ];
                return { ...current, tools };
              });
            } else if (
              event.type === "tool_end" &&
              typeof event.toolCallId === "string"
            ) {
              const output = trimToolOutput(event.text);
              updateTurn((current) => {
                const status = event.isError ? "error" : "done";
                const exists = current.tools.some(
                  (tool) => tool.id === event.toolCallId
                );
                const tools: ToolStep[] = exists
                  ? current.tools.map((tool): ToolStep =>
                      tool.id === event.toolCallId
                        ? { ...tool, status, ...(output ? { output } : {}) }
                        : tool
                    )
                  : [
                      ...current.tools,
                      {
                        id: event.toolCallId,
                        name:
                          typeof event.toolName === "string"
                            ? event.toolName
                            : "tool",
                        status,
                        ...(output ? { output } : {}),
                      },
                    ];
                return { ...current, tools };
              });
            } else if (
              event.type === "permission_requested" &&
              typeof event.permissionId === "string" &&
              typeof event.toolName === "string"
            ) {
              const approvalId = event.permissionId;
              setApprovals((current) => {
                if (current.some((item) => item.id === approvalId)) {
                  return current;
                }
                return [
                  ...current,
                  {
                    id: approvalId,
                    sessionId: streamSessionId,
                    toolName: event.toolName,
                    argsSummary:
                      typeof event.argsSummary === "string" &&
                      event.argsSummary.trim()
                        ? event.argsSummary
                        : undefined,
                    risk: event.risk === "high" ? "high" : "standard",
                    state: "pending",
                  },
                ];
              });
            }
          },
          controller.signal
        );

        const filesPayload =
          pendingAttachments.length > 0
            ? pendingAttachments.map((item) => item.payload)
            : undefined;
        const sendOptions =
          sendTarget.kind === "main"
            ? {
                ...(modelObj ? { model: modelObj } : {}),
                ...(thinkingLevel ? { thinking: thinkingLevel } : {}),
                ...(filesPayload ? { files: filesPayload } : {}),
              }
            : filesPayload
              ? { files: filesPayload }
              : {};
        const result = await client.sendMessage(sendTarget, text, sendOptions);
        if (!mounted.current) return;

        if (sendTarget.kind === "main") {
          mainInitializedRef.current = true;
        }

        if (stoppedTurnId.current === id) {
          await reconcileStoppedTurn(sendTarget);
          return;
        }

        try {
          const [historyResult, pendingPermissions] = await Promise.all([
            client.sessionHistory(sendTarget),
            client.listPermissions(),
          ]);
          if (!mounted.current) return;
          const snapshot = latestTurnRef.current;
          const nextMessages = historyResult.messages.slice();
          if (snapshot?.userAttachments?.length) {
            for (let idx = nextMessages.length - 1; idx >= 0; idx -= 1) {
              const item = nextMessages[idx];
              if (item?.role === "user") {
                nextMessages[idx] = {
                  ...item,
                  attachments: snapshot.userAttachments,
                };
                break;
              }
            }
          }
          const lastIndex = nextMessages.length - 1;
          const lastMessage = lastIndex >= 0 ? nextMessages[lastIndex] : null;
          if (lastMessage && lastMessage.role === "assistant" && snapshot) {
            const liveThinking = snapshot.thinkingText?.trim();
            const liveTools =
              snapshot.tools && snapshot.tools.length > 0
                ? snapshot.tools
                : null;
            if (
              (!lastMessage.thinking && liveThinking) ||
              ((!lastMessage.tools || lastMessage.tools.length === 0) &&
                liveTools)
            ) {
              nextMessages[lastIndex] = {
                ...lastMessage,
                ...(!lastMessage.thinking && liveThinking
                  ? { thinking: liveThinking }
                  : {}),
                ...((!lastMessage.tools || lastMessage.tools.length === 0) &&
                liveTools
                  ? { tools: liveTools }
                  : {}),
              };
            }
          }
          setMessages(nextMessages);
          setApprovals(
            mapPermissionsForSession(
              pendingPermissions,
              historyResult.sessionId
            )
          );
          void refreshSessions();
        } catch (refreshFailure) {
          if (!mounted.current) return;
          const snapshot = latestTurnRef.current;
          const completed: ChatMessage[] = [
            { id: `local-${id}-user`, role: "user", text },
          ];
          const replyText = result?.text?.trim()
            ? result.text
            : snapshot?.streamingText || "";
          if (
            replyText ||
            snapshot?.thinkingText?.trim() ||
            (snapshot?.tools && snapshot.tools.length > 0)
          ) {
            completed.push({
              id: `local-${id}-reply`,
              role: "assistant",
              text: replyText,
              ...(snapshot?.thinkingText?.trim()
                ? { thinking: snapshot.thinkingText.trim() }
                : {}),
              ...(snapshot?.tools && snapshot.tools.length > 0
                ? { tools: snapshot.tools }
                : {}),
            });
          }
          setMessages((items) => [...items, ...completed]);
          setApprovals((current) =>
            current.filter((item) => item.state === "pending")
          );
          setNotice({
            tone: "error",
            text: `回复已收到，但无法刷新历史。${connectionError(refreshFailure)}`,
          });
        }
      } catch (failure) {
        if (!mounted.current) return;
        if (stoppedTurnId.current === id) {
          await reconcileStoppedTurn(sendTarget);
        } else if (
          failure instanceof AgentResponseError &&
          failure.status < 500
        ) {
          setDraftForKey(restoreKey, (current) => current || text);
          if (pendingAttachments.length > 0) {
            setAttachmentsForKey(restoreKey, (current) =>
              current.length > 0 ? current : pendingAttachments
            );
          }
          setNotice({ tone: "error", text: sendError(failure) });
          setHistoryState("ready");
        } else if (sendTarget.kind === "new") {
          setDraftForKey(restoreKey, (current) => current || text);
          if (pendingAttachments.length > 0) {
            setAttachmentsForKey(restoreKey, (current) =>
              current.length > 0 ? current : pendingAttachments
            );
          }
          setNotice({ tone: "error", text: sendError(failure) });
          setHistoryState("ready");
        } else {
          try {
            const [historyResult, pendingPermissions] = await Promise.all([
              client.sessionHistory(sendTarget),
              client.listPermissions(),
            ]);
            if (!mounted.current) return;
            setMessages(historyResult.messages);
            setApprovals(
              mapPermissionsForSession(
                pendingPermissions,
                historyResult.sessionId
              )
            );
            setHistoryState("ready");
            const lastUser = [...historyResult.messages]
              .reverse()
              .find((item) => item.role === "user");
            if (!lastUser || lastUser.text.trim() !== text) {
              setDraftForKey(restoreKey, (current) => current || text);
            }
            setNotice({ tone: "error", text: sendError(failure) });
          } catch {
            if (!mounted.current) return;
            setDraftForKey(restoreKey, (current) => current || text);
            setNotice({ tone: "error", text: sendError(failure) });
            setHistoryState("failed");
          }
        }
      } finally {
        controller.abort();
        void streamTask;
        if (streamAbort.current === controller) {
          streamAbort.current = null;
        }
        if (activeTurn.current === id) {
          activeTurn.current = null;
        }
        if (stoppedTurnId.current === id) {
          stoppedTurnId.current = null;
        }
        latestTurnRef.current = null;
        if (mounted.current) {
          setTurn(null);
        }
      }
    },
    [
      attachments,
      client,
      currentKey,
      draft,
      historyState,
      reconcileStoppedTurn,
      refreshSessions,
      selectedModelKey,
      setAttachmentsForKey,
      setDraftForKey,
      target,
      thinkingEnabled,
    ]
  );

  const stop = useCallback(async () => {
    const id = activeTurn.current;
    if (!id || turn?.phase === "stopping") return;
    stoppedTurnId.current = id;
    setTurn((current) =>
      current && current.id === id ? { ...current, phase: "stopping" } : current
    );
    try {
      const activeTarget = activeTargetRef.current;
      if (activeTarget && activeTarget.kind !== "new") {
        await client.interruptSession(activeTarget);
      } else {
        streamAbort.current?.abort();
      }
    } catch (failure) {
      if (activeTurn.current !== id || !mounted.current) return;
      stoppedTurnId.current = null;
      setNotice({ tone: "error", text: connectionError(failure) });
      setTurn((current) =>
        current && current.id === id
          ? { ...current, phase: "sending" }
          : current
      );
    }
  }, [client, turn?.phase]);

  const activeSession =
    target.kind === "session"
      ? sessions.find((item) => item.thebeSessionId === target.id)
      : null;

  const conversationTitle =
    target.kind === "main"
      ? "主会话"
      : target.kind === "new"
        ? "新对话"
        : activeSession?.title?.trim() || "未命名对话";

  const foreignSession =
    target.kind === "session" &&
    Boolean(runtimeId) &&
    Boolean(activeSession?.runtimeId) &&
    activeSession?.runtimeId !== runtimeId;
  foreignSessionRef.current = foreignSession;

  const emptySessionHint =
    target.kind === "session" &&
    !foreignSession &&
    historyState === "ready" &&
    messages.length === 0 &&
    !turn
      ? t("这个会话没有可读取的消息。")
      : "";

  const foreignSessionHint = foreignSession
    ? t(
        "这个会话由 {runtime} 运行时创建，当前运行时只能查看历史；切换运行时后才能继续对话。",
        { runtime: runtimeLabel(activeSession?.runtimeId) ?? "" }
      )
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

  const approvalNode =
    approvals.length > 0 ? (
      <ApprovalList
        approvals={approvals}
        onResolve={(approvalId, decision) =>
          void handleResolveApproval(approvalId, decision)
        }
      />
    ) : null;

  const showWelcome =
    historyState === "ready" && messages.length === 0 && !turn;

  const controlsDisabled =
    Boolean(turn) || historyState === "loading" || foreignSession;
  const sessionId =
    target.kind === "session"
      ? target.id
      : target.kind === "main" && (mainInitializedRef.current || turn)
        ? mainSessionId
        : null;
  const sessionRuntime = runtimeId ?? activeSession?.runtimeId;
  const firstVisible = clearedThrough
    ? messages.findIndex((item) => item.id === clearedThrough) + 1
    : 0;
  const visibleMessages = messages.slice(firstVisible);

  const recentSessions = sessions
    .filter((session) => session.thebeSessionId !== mainSessionId)
    .sort((left, right) =>
      (right.lastActiveAt ?? right.updatedAt ?? "").localeCompare(
        left.lastActiveAt ?? left.updatedAt ?? ""
      )
    )
    .slice(0, 4);

  const recentNode =
    showWelcome && recentSessions.length > 0 ? (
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
                selectTarget({
                  kind: "session",
                  id: session.thebeSessionId,
                })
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

  return (
    <div {...bodyProps} className="window-body chat-demo-root">
      <Toast />
      <ChatTopBar
        siderOpen={siderOpen}
        onToggleSider={() => setSiderOpen((value) => !value)}
        title={conversationTitle}
        onNewChat={startNewChat}
        onRefresh={() => void refreshHistory()}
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
                onToggle={() => setToolsOpen((value) => !value)}
              />
            </>
          )
        }
      />
      <div ref={rootRef} className="chat-layout">
        <SessionSider
          open={siderOpen}
          overlay={isNarrow}
          target={target}
          mainSessionId={mainSessionId}
          sessions={sessions}
          runtimeId={runtimeId}
          streaming={Boolean(turn)}
          onSelect={selectTarget}
          onNewChat={startNewChat}
          onRefresh={() => void refreshHistory()}
          onRename={handleRenameSession}
          onFork={
            sessionRuntime === "deepseek-harness"
              ? undefined
              : handleForkSession
          }
          onDelete={handleDeleteSession}
          onClose={() => setSiderOpen(false)}
        />
        <div className="chat-main">
          {showWelcome ? (
            <Welcome
              composerKey={currentKey}
              draft={draft}
              onDraftChange={setDraft}
              onSend={send}
              onStop={stop}
              disabled={historyState !== "ready" || foreignSession}
              notice={noticeNode}
              approvals={approvalNode}
              recent={recentNode}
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
              attachments={attachments}
              onAddFiles={(files) => void handleAddFiles(files)}
              onRemoveAttachment={handleRemoveAttachment}
            />
          ) : (
            <MessageList
              messages={
                hideThinking
                  ? visibleMessages.map((message) =>
                      message.role === "assistant"
                        ? { ...message, thinking: undefined }
                        : message
                    )
                  : visibleMessages
              }
              turn={hideThinking && turn ? { ...turn, thinkingText: "" } : turn}
              loadingHistory={
                historyState === "loading" && messages.length === 0
              }
              onSelectSuggestion={(item) => void send(item)}
              footer={
                <div className="chat-footer">
                  {noticeNode}
                  {approvalNode}
                  <ChatInput
                    key={currentKey}
                    variant="session"
                    value={draft}
                    onChange={setDraft}
                    onSend={send}
                    onStop={stop}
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
                    attachments={attachments}
                    onAddFiles={(files) => void handleAddFiles(files)}
                    onRemoveAttachment={handleRemoveAttachment}
                  />
                </div>
              }
            />
          )}
        </div>
        {!foreignSession ? (
          <SessionToolsPanel
            open={toolsOpen}
            onClose={() => setToolsOpen(false)}
            overlay={isNarrow}
            client={client}
            sessions={sessions}
            sessionId={sessionId}
            runtimeId={sessionRuntime}
            busy={Boolean(turn) || activeSession?.streaming === true}
            queue={turn?.queue}
            onSelect={(id) =>
              selectTarget(
                id === mainSessionId
                  ? { kind: "main" }
                  : { kind: "session", id }
              )
            }
            onRefresh={refreshHistory}
            onFork={(entryId) => void handleForkSession(sessionId!, entryId)}
            onQueue={async (text, mode) => {
              const latest = await client.getSession(sessionId!);
              if (latest.streaming !== true)
                throw new Error("回复已结束。请在聊天中发送下一条消息。");
              return client.sendMessage(target, text, { mode });
            }}
            onThinkingChanged={(level) => setThinkingEnabled(level !== "off")}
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
              messages.findLast((message) => message.role === "assistant")?.text
            }
            onOpenProviderSettings={onOpenProviderSettings}
          />
        ) : null}
      </div>
      {draggingFiles ? <DragMask /> : null}
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AgentResponseError,
  connectionError,
  sendError,
  trimToolOutput,
  type AgentClient,
  type ChatMessage,
  type ChatTarget,
  type PendingPermissionItem,
  type RuntimeAttachment,
  type ThinkingLevel,
  type ToolStep,
} from "../../lib/agent-client.ts";
import type { PendingApproval } from "../components/ApprovalBar.tsx";
import type { PromptFilePayload } from "../lib/attachments.ts";
import type { ThebeSendPayload } from "./useThebeRuntime.ts";

export interface ChatTurn {
  id: number;
  phase: "sending" | "stopping";
  userText: string;
  userAttachments?: RuntimeAttachment[];
  thinkingText: string;
  streamingText: string;
  tools: ToolStep[];
}

export interface ChatNotice {
  tone: "info" | "error";
  text: string;
}

type HistoryState = "loading" | "ready" | "failed";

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

function targetKey(target: ChatTarget): string {
  if (target.kind === "main") return "main";
  if (target.kind === "new") return "new";
  return target.id;
}

/**
 * Owns one conversation's transcript, streaming turn, and approvals for any
 * `ChatTarget` (the resident main Session or a regular session). The Chat and
 * Supervisor surfaces differ only in which targets they offer.
 */
export function useConversationChat({
  client,
  target,
  model,
  thinking,
  onSessionCreated,
  onSessionsChanged,
  onHistoryRefresh,
  onDraftRestore,
}: {
  client: AgentClient;
  target: ChatTarget;
  model?: { providerId: string; modelId: string } | undefined;
  thinking?: ThinkingLevel | undefined;
  onSessionCreated?: (session: {
    thebeSessionId: string;
    title?: string;
    runtimeId?: string;
  }) => void;
  onSessionsChanged?: () => void;
  onHistoryRefresh?: () => void;
  onDraftRestore?: (text: string) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [historyState, setHistoryState] = useState<HistoryState>("loading");
  const [turn, setTurn] = useState<ChatTurn | null>(null);
  const [notice, setNotice] = useState<ChatNotice | null>(null);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [mainSessionId, setMainSessionId] = useState("thebe-main");

  const callbacksRef = useRef({
    onSessionCreated,
    onSessionsChanged,
    onHistoryRefresh,
    onDraftRestore,
  });
  callbacksRef.current = {
    onSessionCreated,
    onSessionsChanged,
    onHistoryRefresh,
    onDraftRestore,
  };

  const rootKey = targetKey(target);
  const historyRead = useRef<AbortController | null>(null);
  const activeTurn = useRef<number | null>(null);
  const latestTurnRef = useRef<ChatTurn | null>(null);
  const stoppedTurnId = useRef<number | null>(null);
  const streamAbort = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const mounted = useRef(true);
  const mainSessionIdRef = useRef("thebe-main");
  const mainInitializedRef = useRef(false);
  const targetRef = useRef<ChatTarget>(target);

  targetRef.current = target;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      historyRead.current?.abort();
      streamAbort.current?.abort();
    };
  }, []);

  const loadTarget = useCallback(
    async (nextTarget: ChatTarget) => {
      historyRead.current?.abort();
      const controller = new AbortController();
      historyRead.current = controller;
      setNotice(null);

      if (nextTarget.kind === "new") {
        setMessages([]);
        setApprovals([]);
        setHistoryState("ready");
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
      } catch (failure) {
        if (controller.signal.aborted || !mounted.current) return;
        if ((failure as { status?: number } | null)?.status === 404) {
          callbacksRef.current.onHistoryRefresh?.();
          setHistoryState("failed");
          return;
        }
        setNotice({ tone: "error", text: connectionError(failure) });
        setHistoryState("failed");
      }
    },
    [client]
  );

  useEffect(() => {
    void loadTarget(targetRef.current);
  }, [rootKey, loadTarget]);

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
        callbacksRef.current.onSessionsChanged?.();
      } catch (refreshFailure) {
        if (!mounted.current) return;
        setHistoryState("failed");
        setNotice({ tone: "error", text: connectionError(refreshFailure) });
      }
    },
    [client]
  );

  const send = useCallback(
    async (text: string, payload?: ThebeSendPayload) => {
      const trimmed = text.trim();
      const files: PromptFilePayload[] | undefined =
        payload && payload.files.length > 0 ? payload.files : undefined;
      const runtimeAttachments = payload?.runtimeAttachments;
      if (
        (!trimmed && !files) ||
        activeTurn.current ||
        historyState !== "ready"
      ) {
        return;
      }
      const id = ++sequence.current;
      activeTurn.current = id;
      stoppedTurnId.current = null;
      const initialTurn: ChatTurn = {
        id,
        phase: "sending",
        userText: trimmed,
        userAttachments: runtimeAttachments,
        thinkingText: "",
        streamingText: "",
        tools: [],
      };
      latestTurnRef.current = initialTurn;
      setTurn(initialTurn);
      setNotice(null);

      streamAbort.current?.abort();
      const controller = new AbortController();
      streamAbort.current = controller;
      let streamTask: Promise<void> | null = null;
      let sendTarget: ChatTarget = targetRef.current;

      try {
        let streamSessionId =
          sendTarget.kind === "session"
            ? sendTarget.id
            : mainSessionIdRef.current;

        if (sendTarget.kind === "new") {
          const titleSource =
            trimmed || runtimeAttachments?.[0]?.name || "新对话";
          const created = await client.createSession(
            {
              title: titleSource.slice(0, 48),
              ...(model ? { model } : {}),
            },
            controller.signal
          );
          if (controller.signal.aborted || !mounted.current) return;
          const newSessionId = created.thebeSessionId;
          if (thinking) {
            await client
              .setSessionThinking(newSessionId, thinking)
              .catch(() => {});
          }
          sendTarget = { kind: "session", id: newSessionId };
          streamSessionId = newSessionId;
          callbacksRef.current.onSessionCreated?.({
            thebeSessionId: newSessionId,
            title: titleSource.slice(0, 48),
            runtimeId: created.runtimeId,
          });
        }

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
            const event = rawEvent as Record<string, unknown>;
            if (activeTurn.current !== id || !mounted.current) return;
            if (event.type === "text_delta" && typeof event.text === "string") {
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
                        ? {
                            ...tool,
                            name: event.toolName as string,
                            status: "running",
                          }
                        : tool
                    )
                  : [
                      ...current.tools,
                      {
                        id: event.toolCallId as string,
                        name: event.toolName as string,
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
                        id: event.toolCallId as string,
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
                        id: event.toolCallId as string,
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
                    toolName: event.toolName as string,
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

        const sendOptions =
          sendTarget.kind === "main"
            ? {
                ...(model ? { model } : {}),
                ...(thinking ? { thinking } : {}),
                ...(files ? { files } : {}),
              }
            : files
              ? { files }
              : {};
        const result = await client.sendMessage(
          sendTarget,
          trimmed,
          sendOptions
        );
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
          callbacksRef.current.onSessionsChanged?.();
        } catch (refreshFailure) {
          if (!mounted.current) return;
          const snapshot = latestTurnRef.current;
          const completed: ChatMessage[] = [
            { id: `local-${id}-user`, role: "user", text: trimmed },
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
          !(failure instanceof AgentResponseError) ||
          failure.status < 500
        ) {
          callbacksRef.current.onDraftRestore?.(trimmed);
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
            setNotice({ tone: "error", text: sendError(failure) });
            callbacksRef.current.onDraftRestore?.(trimmed);
          } catch {
            if (!mounted.current) return;
            setNotice({ tone: "error", text: sendError(failure) });
            setHistoryState("failed");
            callbacksRef.current.onDraftRestore?.(trimmed);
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
    [client, historyState, model, reconcileStoppedTurn, thinking]
  );

  const stop = useCallback(async () => {
    const id = activeTurn.current;
    if (!id) return;
    stoppedTurnId.current = id;
    setTurn((current) =>
      current && current.id === id ? { ...current, phase: "stopping" } : current
    );
    try {
      const activeTarget = targetRef.current;
      if (activeTarget.kind !== "new") {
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
  }, [client]);

  const resolveApproval = useCallback(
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

  const refresh = useCallback(async () => {
    if (activeTurn.current) return;
    await loadTarget(targetRef.current);
  }, [loadTarget]);

  return {
    rootKey,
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
    mainSessionId,
    mainInitializedRef,
    isRunning: Boolean(turn),
  };
}

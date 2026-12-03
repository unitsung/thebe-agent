import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AgentResponseError,
  connectionError,
  sendError,
} from "./agent-client.js";
import { Toast } from "./chat-demo/base/Toast.tsx";
import { ChatInput } from "./chat-demo/chatInput/ChatInput.tsx";
import { MessageList } from "./chat-demo/messages/MessageList.tsx";
import { Welcome } from "./chat-demo/Welcome.tsx";
import "./chat-demo/theme.css";

export function Chat({ client, bodyProps }) {
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState([]);
  const [historyState, setHistoryState] = useState("loading");
  const [turn, setTurn] = useState(null);
  const [notice, setNotice] = useState(null);
  const historyRead = useRef(null);
  const activeTurn = useRef(null);
  const stoppedTurnId = useRef(null);
  const streamAbort = useRef(null);
  const sequence = useRef(0);
  const mounted = useRef(true);

  const refreshHistory = useCallback(async () => {
    historyRead.current?.abort();
    const controller = new AbortController();
    historyRead.current = controller;
    setNotice(null);
    setHistoryState("loading");
    try {
      const history = await client.history(controller.signal);
      if (controller.signal.aborted || !mounted.current) return;
      setMessages(history);
      setHistoryState("ready");
    } catch (failure) {
      if (controller.signal.aborted || !mounted.current) return;
      setNotice({ tone: "error", text: connectionError(failure) });
      setHistoryState("failed");
    }
  }, [client]);

  useEffect(() => {
    mounted.current = true;
    void refreshHistory();
    return () => {
      mounted.current = false;
      historyRead.current?.abort();
      streamAbort.current?.abort();
    };
  }, [refreshHistory]);

  const reconcileStoppedTurn = useCallback(async () => {
    try {
      const history = await client.history();
      if (!mounted.current) return;
      setMessages(history);
      setHistoryState("ready");
      setNotice({ tone: "info", text: "已停止回复。" });
    } catch (refreshFailure) {
      if (!mounted.current) return;
      setHistoryState("failed");
      setNotice({ tone: "error", text: connectionError(refreshFailure) });
    }
  }, [client]);

  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text || activeTurn.current || historyState !== "ready") return;
    const id = ++sequence.current;
    activeTurn.current = id;
    stoppedTurnId.current = null;
    setTurn({
      id,
      phase: "sending",
      userText: text,
      streamingText: "",
      tools: [],
    });
    setDraft("");
    setNotice(null);

    streamAbort.current?.abort();
    const controller = new AbortController();
    streamAbort.current = controller;
    let streamTask = null;

    try {
      const after = await client.logCursor(controller.signal).catch(() => 0);
      if (controller.signal.aborted || !mounted.current) return;

      streamTask = client.streamSessionLog(
        after,
        (event) => {
          if (activeTurn.current !== id || !mounted.current) return;
          if (event.type === "text_delta" && typeof event.text === "string") {
            setTurn((current) =>
              current && current.id === id
                ? {
                    ...current,
                    streamingText: current.streamingText + event.text,
                  }
                : current
            );
          } else if (
            event.type === "tool_start" &&
            typeof event.toolCallId === "string" &&
            typeof event.toolName === "string"
          ) {
            setTurn((current) => {
              if (!current || current.id !== id) return current;
              const exists = current.tools.some(
                (tool) => tool.id === event.toolCallId
              );
              const tools = exists
                ? current.tools.map((tool) =>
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
            event.type === "tool_end" &&
            typeof event.toolCallId === "string"
          ) {
            setTurn((current) => {
              if (!current || current.id !== id) return current;
              const status = event.isError ? "error" : "done";
              const exists = current.tools.some(
                (tool) => tool.id === event.toolCallId
              );
              const tools = exists
                ? current.tools.map((tool) =>
                    tool.id === event.toolCallId ? { ...tool, status } : tool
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
                    },
                  ];
              return { ...current, tools };
            });
          }
        },
        controller.signal
      );

      const result = await client.send(text);
      if (!mounted.current) return;

      if (stoppedTurnId.current === id) {
        await reconcileStoppedTurn();
        return;
      }

      try {
        const history = await client.history();
        if (!mounted.current) return;
        setMessages(history);
      } catch (refreshFailure) {
        if (!mounted.current) return;
        const completed = [{ id: `local-${id}-user`, role: "user", text }];
        if (result?.text?.trim()) {
          completed.push({
            id: `local-${id}-reply`,
            role: "assistant",
            text: result.text,
          });
        }
        setMessages((items) => [...items, ...completed]);
        setNotice({
          tone: "error",
          text: `回复已收到，但无法刷新历史。${connectionError(refreshFailure)}`,
        });
      }
    } catch (failure) {
      if (!mounted.current) return;
      if (stoppedTurnId.current === id) {
        await reconcileStoppedTurn();
      } else if (
        failure instanceof AgentResponseError &&
        failure.status < 500
      ) {
        setDraft((current) => current || text);
        setNotice({ tone: "error", text: sendError(failure) });
        setHistoryState("ready");
      } else {
        try {
          const history = await client.history();
          if (!mounted.current) return;
          setMessages(history);
          setHistoryState("ready");
          const lastUser = [...history]
            .reverse()
            .find((item) => item.role === "user");
          if (!lastUser || lastUser.text.trim() !== text) {
            setDraft((current) => current || text);
          }
          setNotice({ tone: "error", text: sendError(failure) });
        } catch {
          if (!mounted.current) return;
          setDraft((current) => current || text);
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
      if (mounted.current) {
        setTurn(null);
      }
    }
  }, [client, draft, historyState, reconcileStoppedTurn]);

  const stop = useCallback(async () => {
    const id = activeTurn.current;
    if (!id || turn?.phase === "stopping") return;
    stoppedTurnId.current = id;
    setTurn((current) =>
      current && current.id === id ? { ...current, phase: "stopping" } : current
    );
    try {
      await client.interrupt();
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
  ) : null;

  const footerActions = (
    <div className="chat-footer-bar">
      <button
        className="text-button history-refresh"
        type="button"
        disabled={Boolean(turn) || historyState === "loading"}
        onClick={refreshHistory}
      >
        刷新历史
      </button>
    </div>
  );

  const showWelcome =
    historyState === "ready" && messages.length === 0 && !turn;

  return (
    <div {...bodyProps} className="window-body chat-demo-root">
      <Toast />
      {showWelcome ? (
        <Welcome
          draft={draft}
          onDraftChange={setDraft}
          onSend={send}
          onStop={stop}
          disabled={historyState !== "ready"}
          notice={noticeNode}
          footerActions={footerActions}
        />
      ) : (
        <MessageList
          messages={messages}
          turn={turn}
          loadingHistory={historyState === "loading" && messages.length === 0}
          footer={
            <div className="chat-footer">
              {noticeNode}
              <ChatInput
                variant="session"
                value={draft}
                onChange={setDraft}
                onSend={send}
                onStop={stop}
                streaming={Boolean(turn)}
                stopping={turn?.phase === "stopping"}
                disabled={historyState !== "ready"}
              />
              {footerActions}
            </div>
          }
        />
      )}
    </div>
  );
}

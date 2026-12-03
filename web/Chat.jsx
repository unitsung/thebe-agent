import React, { useCallback, useEffect, useRef, useState } from "react";
import { connectionError, sendError } from "./agent-client.js";

export function Chat({ client, bodyProps }) {
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState([]);
  const [historyState, setHistoryState] = useState("loading");
  const [turn, setTurn] = useState(null);
  const [error, setError] = useState("");
  const historyRead = useRef(null);
  const activeTurn = useRef(null);
  const sequence = useRef(0);
  const messageList = useRef(null);

  const refreshHistory = useCallback(async () => {
    historyRead.current?.abort();
    const controller = new AbortController();
    historyRead.current = controller;
    setError("");
    setHistoryState("loading");
    try {
      const history = await client.history(controller.signal);
      if (controller.signal.aborted) return;
      setMessages(history);
      setHistoryState("ready");
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(connectionError(failure));
      setHistoryState("failed");
    }
  }, [client]);

  useEffect(() => {
    void refreshHistory();
    return () => historyRead.current?.abort();
  }, [refreshHistory]);

  useEffect(() => {
    const list = messageList.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages, turn]);

  async function send(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || activeTurn.current || historyState !== "ready") return;
    const id = ++sequence.current;
    activeTurn.current = id;
    setTurn({ text, state: "responding" });
    setDraft("");
    setError("");
    try {
      const result = await client.send(text);
      // The runtime's history is authoritative. Keep a completed reply visible if its read fails.
      try {
        setMessages(await client.history());
      } catch (failure) {
        const completed = [{ id: `local-${id}-user`, role: "user", text }];
        if (result.text?.trim())
          completed.push({
            id: `local-${id}-reply`,
            role: "assistant",
            text: result.text,
          });
        setMessages((items) => [...items, ...completed]);
        setError(`回复已收到，但无法刷新历史。${connectionError(failure)}`);
      }
    } catch (failure) {
      setDraft((current) => current || text);
      setError(sendError(failure));
      setHistoryState("failed");
    } finally {
      activeTurn.current = null;
      setTurn(null);
    }
  }

  async function stop() {
    const id = activeTurn.current;
    if (!id || turn?.state === "stopping") return;
    setTurn({ ...turn, state: "stopping" });
    try {
      await client.interrupt();
    } catch (failure) {
      if (activeTurn.current !== id) return;
      setError(connectionError(failure));
      setTurn({ ...turn, state: "responding" });
    }
  }

  return (
    <div {...bodyProps} className="window-body chat">
      <div
        ref={messageList}
        className="messages"
        role="log"
        aria-label="聊天记录"
        aria-live="polite"
      >
        {historyState === "loading" && messages.length === 0 ? (
          <p className="empty-chat">正在读取聊天记录…</p>
        ) : null}
        {historyState === "ready" && messages.length === 0 && !turn ? (
          <p className="empty-chat">今天想让 Thebe 帮你做什么？</p>
        ) : null}
        {messages.map((message) => (
          <p
            key={message.id}
            className={`message ${message.role === "user" ? "message-user" : "message-agent"}`}
          >
            <span className="sr-only">
              {message.role === "user" ? "你：" : "Thebe："}
            </span>
            {message.text}
          </p>
        ))}
        {turn ? (
          <>
            <p className="message message-user">
              <span className="sr-only">你：</span>
              {turn.text}
            </p>
            <p className="turn-status" role="status">
              {turn.state === "stopping" ? "正在停止回复…" : "Thebe 正在回复…"}
            </p>
          </>
        ) : null}
      </div>
      {error ? (
        <p className="inline-error" role="alert">
          {error}
        </p>
      ) : null}
      <form className="composer" onSubmit={send}>
        <textarea
          aria-label="消息草稿"
          placeholder="问问 Thebe…"
          rows={2}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key !== "Enter" ||
              event.shiftKey ||
              event.nativeEvent.isComposing ||
              event.keyCode === 229
            )
              return;
            event.preventDefault();
            event.currentTarget.form.requestSubmit();
          }}
        />
        {turn ? (
          <button
            className="primary"
            type="button"
            disabled={turn.state === "stopping"}
            onClick={stop}
          >
            停止回复
          </button>
        ) : (
          <button
            className="primary"
            type="submit"
            disabled={!draft.trim() || historyState !== "ready"}
          >
            发送
          </button>
        )}
      </form>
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
}

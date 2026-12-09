import { AssistantRuntimeProvider } from "@assistant-ui/react";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "../i18n/index.ts";
import type { AgentClient } from "../lib/agent-client.ts";
import { loadChatPrefs, saveChatPrefs } from "../lib/desktop-prefs.ts";
import { Toast } from "./components/Toast.tsx";
import { ApprovalBar } from "./components/ApprovalBar.tsx";
import {
  Composer,
  decodeModelKey,
  type SlashCommandItem,
} from "./components/Composer.tsx";
import { Thread } from "./components/Thread.tsx";
import { useConversationChat } from "./runtime/useConversationChat.ts";
import {
  useThebeRuntime,
  type ThebeExternalMessage,
} from "./runtime/useThebeRuntime.ts";
import { splitFollowUps } from "./lib/followUps.ts";
import { useAgentModels } from "./runtime/useAgentModels.ts";
import "./chat.css";

/**
 * Chat with the one resident Session (`thebe-main`). The Supervisor app embeds
 * it as its main pane; the desktop shell embeds the same component in a
 * floating panel, so both surfaces share one transcript.
 */
export const SupervisorChat = memo(function SupervisorChat({
  client,
  compact = false,
}: {
  client: AgentClient;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const initialPrefs = useMemo(() => loadChatPrefs(), []);
  const [modelKey, setModelKey] = useState(initialPrefs.modelKey);
  const [thinkingEnabled, setThinkingEnabled] = useState(false);
  const [draft, setDraft] = useState(initialPrefs.drafts.main ?? "");
  const [reuseRequest, setReuseRequest] = useState<{
    seq: number;
    text: string;
  } | null>(null);
  const { models } = useAgentModels(client);

  const conversation = useConversationChat({
    client,
    target: { kind: "main" },
    model: decodeModelKey(modelKey),
    thinking: thinkingEnabled ? "medium" : undefined,
    onDraftRestore: (text) => setDraft((current) => current || text),
  });
  const {
    messages,
    historyState,
    turn,
    notice,
    approvals,
    send,
    stop,
    refresh,
    resolveApproval,
  } = conversation;

  useEffect(() => {
    // Merge with the latest stored prefs so regular Chat drafts aren't clobbered.
    const latest = loadChatPrefs();
    saveChatPrefs({
      ...latest,
      target: { kind: "main" },
      drafts: { ...latest.drafts, main: draft },
      modelKey,
      hideThinking: false,
    });
  }, [draft, modelKey]);

  const lastUserIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "user") return i;
    }
    return -1;
  }, [messages]);
  const lastAssistantIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "assistant") return i;
    }
    return -1;
  }, [messages]);

  const externalMessages = useMemo<ThebeExternalMessage[]>(() => {
    const items: ThebeExternalMessage[] = messages.map((message, index) =>
      message.role === "user"
        ? {
            id: message.id,
            role: "user",
            text: message.text,
            attachments: message.attachments,
            editable: !turn && index === lastUserIndex,
          }
        : {
            id: message.id,
            role: "assistant",
            text: message.text,
            thinking: message.thinking,
            tools: message.tools,
            reloadable: !turn && index === lastAssistantIndex,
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
        thinking: turn.thinkingText,
        tools: turn.tools,
        streaming: true,
      });
    }
    return items;
  }, [messages, turn, lastUserIndex, lastAssistantIndex]);

  const suggestions = useMemo(() => {
    const last = messages[lastAssistantIndex];
    if (!last || last.role !== "assistant") return [];
    const { items } = splitFollowUps(last.text);
    return items.map((item) => ({ prompt: item, title: item }));
  }, [messages, lastAssistantIndex]);

  const stripFollowUps = useCallback(
    (text: string) => splitFollowUps(text, { streaming: false }).visible,
    []
  );

  const runtime = useThebeRuntime({
    messages: externalMessages,
    isRunning: Boolean(turn),
    isDisabled: historyState !== "ready",
    activeThreadId: "thebe-main",
    mainThreadId: "thebe-main",
    mainTitle: t("主管"),
    sessions: [],
    suggestions,
    stripFollowUps,
    onSend: async (text, payload) => {
      await send(text, payload);
    },
    onCancel: async () => {
      await stop();
    },
    onSwitchToThread: () => {},
    onSwitchToNewThread: () => {},
    onRenameThread: async () => {},
    onDeleteThread: async () => {},
  });

  const exportMarkdown = useCallback(() => {
    const lines = messages.map((msg) =>
      msg.role === "user"
        ? `## User\n\n${msg.text}`
        : `## Assistant\n\n${msg.text}`
    );
    const blob = new Blob([lines.join("\n\n---\n\n")], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "thebe-supervisor.md";
    link.click();
    URL.revokeObjectURL(url);
  }, [messages]);

  const slashCommands = useMemo<SlashCommandItem[]>(
    () => [
      {
        name: "refresh",
        description: t("重新读取主管会话"),
        run: () => void refresh(),
      },
      {
        name: "export",
        description: t("导出当前对话为 Markdown"),
        run: exportMarkdown,
      },
      {
        name: "think",
        description: t("切换深度思考模式"),
        run: () => setThinkingEnabled((prev) => !prev),
      },
    ],
    [t, refresh, exportMarkdown]
  );

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <div
        className={
          compact
            ? "aui-chat-root supervisor-chat is-compact"
            : "aui-chat-root supervisor-chat"
        }
      >
        <Toast />
        <Thread
          loadingHistory={historyState === "loading" && messages.length === 0}
          failedHistory={historyState === "failed" && messages.length === 0}
          stopping={turn?.phase === "stopping"}
          runtimeLabel="主管"
          suggestionsDisabled={historyState !== "ready"}
          onRetry={() => void refresh()}
          onReuseMessage={(text) =>
            setReuseRequest((prev) => ({ seq: (prev?.seq ?? 0) + 1, text }))
          }
          footer={
            <div className="aui-chat-footer">
              {notice ? (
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
              ) : null}
              {approvals.length > 0 ? (
                <ApprovalBar
                  approvals={approvals}
                  onResolve={(id, decision) =>
                    void resolveApproval(id, decision)
                  }
                />
              ) : null}
              <Composer
                draftSyncKey="main"
                initialDraft={draft}
                onDraftChange={setDraft}
                reuseRequest={reuseRequest}
                streaming={Boolean(turn)}
                stopping={turn?.phase === "stopping"}
                disabled={historyState !== "ready"}
                thinkingEnabled={thinkingEnabled}
                onToggleThinking={() => setThinkingEnabled((prev) => !prev)}
                models={models}
                selectedModelKey={modelKey}
                onSelectModel={setModelKey}
                controlsDisabled={Boolean(turn)}
                slashCommands={slashCommands}
              />
            </div>
          }
        />
      </div>
    </AssistantRuntimeProvider>
  );
});

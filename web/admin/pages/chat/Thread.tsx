import { memo, useMemo, useState } from "react";
import {
  AssistantRuntimeProvider,
  ThreadPrimitive,
  useExternalStoreRuntime,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import { Button } from "@douyinfe/semi-ui-19";
import {
  IconArrowDown,
  IconDownload,
  IconEyeClosed,
  IconRefresh,
  IconRestore,
  IconEdit,
  IconQuote,
  IconPulse,
  IconInbox,
  IconHistory,
  IconTerminal,
} from "@douyinfe/semi-icons";
import { useAdminLocale } from "../../shared/locale.tsx";
import thebeIcon from "../../thebe-icon.svg?no-inline";
import { CopyButton } from "./CopyButton.tsx";
import { BackgroundMessage } from "./BackgroundMessage.tsx";
import { Markdown, replyText } from "./Markdown.tsx";
import { splitSuggestions } from "./suggestions.ts";
import {
  clearPoints,
  downloadConversation,
  messagesAfterClear,
  regeneratePrompt,
  type ClearPoint,
} from "./render/message-actions.ts";
import type { Progress, ToolStep } from "./stream.ts";

export type Entry = {
  id: string;
  role: "user" | "assistant";
  text: string;
  draftText?: string;
  background?: boolean;
  steps?: ToolStep[];
};

function toThreadMessage({ id, role, text }: Entry): ThreadMessageLike {
  return { id, role, content: [{ type: "text", text }] };
}

export function quoteMessage(text: string) {
  return "> " + text.trim().split(/\r?\n/).join("\n> ") + "\n\n";
}
const prompts = [
  {
    icon: IconPulse,
    title: "System health",
    text: "Check host resources, container health and recent errors.",
  },
  {
    icon: IconInbox,
    title: "Pending tasks",
    text: "Summarize pending approvals, active tickets and scheduled jobs.",
  },
  {
    icon: IconHistory,
    title: "Recent activity",
    text: "Summarize recent changes and anything I should follow up on.",
  },
];
const previewPrompts = [
  {
    icon: IconTerminal,
    title: "Explain a command",
    text: "Explain what docker stats --no-stream shows.",
  },
  {
    icon: IconPulse,
    title: "Compare options",
    text: "Compare a full backup and an incremental backup in a table.",
  },
];

type Props = {
  messages: Entry[];
  viewKey?: object;
  preview: boolean;
  conversationLabel?: string;
  name: string;
  avatar?: React.ReactNode;
  progress?: Progress;
  stopping: boolean;
  stopped: boolean;
  reuse: (value: string) => void;
};
export function Thread({
  messages: history,
  viewKey,
  preview,
  conversationLabel,
  name,
  avatar,
  progress,
  stopping,
  stopped,
  reuse,
}: Props) {
  const { t, language } = useAdminLocale();
  const zh = language === "zh-CN";
  const [clearPoint, setPoint] = useState<ClearPoint | undefined>(() =>
    viewKey && !preview ? clearPoints.get(viewKey) : undefined
  );
  const point =
    preview && history.at(-1)?.id !== clearPoint?.id ? undefined : clearPoint;
  const messages = useMemo(
    () => messagesAfterClear(history, point),
    [history, point]
  );
  const [exportFailed, setExportFailed] = useState(false);
  const exportLabel = zh
    ? "导出可见消息为 Markdown"
    : "Export visible messages as Markdown";
  const clearLabel = preview
    ? zh
      ? "隐藏本次试聊"
      : "Hide this preview"
    : zh
      ? "清屏，保留聊天记录和上下文"
      : "Clear screen and keep history and context";
  const restoreLabel = zh ? "恢复显示" : "Restore messages";
  function updateClearPoint(last?: Entry) {
    const next = last && { id: last.id, role: last.role, text: last.text };
    if (viewKey && !preview) {
      if (next) clearPoints.set(viewKey, next);
      else clearPoints.delete(viewKey);
    }
    setExportFailed(false);
    setPoint(next);
  }
  // The host composer owns submission. Runtime actions can only append a draft.
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: !!progress,
    isSendDisabled: true,
    convertMessage: toThreadMessage,
    onNew: async ({ content }) => {
      const text = content
        .map((part) => (part.type === "text" ? part.text : ""))
        .join("");
      if (text) reuse(text);
    },
  });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      {(point || messages.length > 0) && (
        <div className="chat-screen-actions">
          {exportFailed && (
            <span role="alert">
              {zh ? "导出失败，请重试。" : "Export failed. Try again."}
            </span>
          )}
          {point && (
            <Button
              type="tertiary"
              theme="borderless"
              icon={<IconRestore />}
              title={restoreLabel}
              aria-label={restoreLabel}
              onClick={() => updateClearPoint()}
            >
              {restoreLabel}
            </Button>
          )}
          {messages.length > 0 && (
            <>
              <Button
                type="tertiary"
                theme="borderless"
                icon={<IconEyeClosed />}
                disabled={!!progress}
                title={clearLabel}
                aria-label={clearLabel}
                onClick={() => updateClearPoint(messages.at(-1))}
              >
                {zh ? "清屏" : "Clear screen"}
              </Button>
              <Button
                type="tertiary"
                theme="borderless"
                icon={<IconDownload />}
                disabled={
                  !!progress || messages.every((item) => item.background)
                }
                title={exportLabel}
                aria-label={exportLabel}
                onClick={() => {
                  setExportFailed(false);
                  void downloadConversation(messages, zh).catch(() =>
                    setExportFailed(true)
                  );
                }}
              >
                {zh ? "导出" : "Export"}
              </Button>
            </>
          )}
        </div>
      )}
      <ThreadPrimitive.Root className="chat-feed">
        <ThreadPrimitive.Viewport
          className="chat-scroll"
          autoScroll
          role="log"
          aria-label={
            conversationLabel ||
            t(preview ? "Model preview" : "Main conversation")
          }
        >
          <div className="chat-column">
            {!messages.length && !progress && point && (
              <p role="status" className="chat-screen-cleared">
                {preview
                  ? zh
                    ? "本次试聊已隐藏。"
                    : "This preview is hidden."
                  : zh
                    ? "先前消息已隐藏，会话上下文仍然保留。"
                    : "Previous messages are hidden. The conversation keeps its context."}
              </p>
            )}
            {!messages.length && !progress && !point && (
              <section className="chat-welcome">
                {avatar ?? (
                  <img src={thebeIcon} width={58} height={58} alt="" />
                )}
                <h2>{preview ? t("Try a model") : t("How can I help?")}</h2>
                <div className="chat-prompts">
                  {(preview ? previewPrompts : prompts).map(
                    ({ title, text, icon: Icon }) => (
                      <Button
                        type="tertiary"
                        theme="borderless"
                        icon={<Icon />}
                        key={title}
                        aria-label={t(title)}
                        onClick={() => reuse(t(text))}
                      >
                        {t(title)}
                      </Button>
                    )
                  )}
                </div>
              </section>
            )}
            <Messages
              avatar={avatar}
              messages={messages}
              name={name}
              reuse={reuse}
            />
            {progress && (
              <article className="chat-reply">
                <header>
                  {avatar ?? (
                    <img src={thebeIcon} width={26} height={26} alt="" />
                  )}
                  {name}
                </header>
                <ToolSteps steps={progress.steps} live />
                {progress.text && (
                  <Markdown text={splitSuggestions(progress.text).visible} />
                )}
                <div role="status" className="chat-progress">
                  {stopping
                    ? t("Stopping…")
                    : progress.waiting
                      ? t("Waiting for approval")
                      : progress.tool
                        ? t("Running tool") + " · " + progress.tool
                        : t("Generating…")}
                </div>
              </article>
            )}
            {stopped && messages.length > 0 && (
              <div role="status" className="chat-muted">
                {t("Reply stopped")}
              </div>
            )}
          </div>
          <ThreadPrimitive.ScrollToBottom asChild>
            <Button
              type="tertiary"
              theme="borderless"
              className="chat-icon chat-jump"
              aria-label={t("Jump to latest")}
              title={t("Jump to latest")}
              icon={<IconArrowDown />}
            />
          </ThreadPrimitive.ScrollToBottom>
        </ThreadPrimitive.Viewport>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

const Messages = memo(function Messages({
  messages,
  name,
  avatar,
  reuse,
}: Pick<Props, "avatar" | "messages" | "name" | "reuse">) {
  const { t, language } = useAdminLocale();
  const editLabel =
    language === "zh-CN"
      ? "编辑并重发，先将文字加入草稿"
      : "Edit and resend — add text to draft for review";
  return (
    <ThreadPrimitive.Messages>
      {({ message }) => {
        const m = messages[message.index];
        if (!m || message.id !== m.id) return null;
        if (m.background) return <BackgroundMessage key={m.id} message={m} />;
        return m.role === "user" ? (
          <article className="chat-user" key={m.id} aria-label={t("You")}>
            <header aria-hidden="true">{t("You")}</header>
            <div className="chat-text">{m.text}</div>
            <div className="chat-actions">
              <CopyButton label="Copy message" text={m.text} />
              {m.draftText !== "" && (
                <Button
                  theme="borderless"
                  type="tertiary"
                  icon={<IconEdit />}
                  className="chat-icon"
                  aria-label={editLabel}
                  title={editLabel}
                  onClick={() => reuse(m.draftText ?? m.text)}
                />
              )}
            </div>
          </article>
        ) : (
          <article className="chat-reply" key={m.id}>
            <header>
              {avatar ?? <img src={thebeIcon} width={26} height={26} alt="" />}
              {name}
            </header>
            <ToolSteps steps={m.steps} />
            <Reply
              text={m.text}
              reuse={reuse}
              latest={message.isLast}
              retryText={
                message.isLast ? regeneratePrompt(messages) : undefined
              }
            />
          </article>
        );
      }}
    </ThreadPrimitive.Messages>
  );
});

function ToolSteps({
  steps,
  live = false,
}: {
  steps?: ToolStep[];
  live?: boolean;
}) {
  const { t } = useAdminLocale();
  if (!steps?.length) return null;
  return (
    <details className="chat-steps">
      <summary>
        {t("Tool steps")} · {steps.length}
      </summary>
      <ol>
        {steps.map(({ id, name, status, durationMs }) => (
          <li key={id}>
            <code>{name}</code>
            <span data-state={status}>
              {t(
                status === "completed"
                  ? "Completed"
                  : status === "failed"
                    ? "Failed"
                    : live
                      ? "Running"
                      : "Unknown"
              )}
            </span>
            {durationMs !== undefined && (
              <span title={t("Time observed in this browser")}>
                {durationMs} ms
              </span>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}

function Reply({
  text,
  reuse,
  latest,
  retryText,
}: {
  text: string;
  reuse: Props["reuse"];
  latest: boolean;
  retryText?: string;
}) {
  const { t, language } = useAdminLocale();
  const retryLabel =
    language === "zh-CN"
      ? "重新生成，先将原问题文字加入草稿"
      : "Regenerate — add the original question to the draft for review";
  const { visible, items } = splitSuggestions(text);
  const reusable = replyText(visible);
  return (
    <>
      <Markdown text={visible} />
      {latest && items.length > 0 && (
        <div
          className="chat-prompts chat-suggestions"
          role="group"
          aria-label={t("Suggested replies")}
        >
          {items.map((item) => (
            <Button
              key={item}
              type="tertiary"
              theme="borderless"
              title={t("Reuse message")}
              onClick={() => reuse(item)}
            >
              {item}
            </Button>
          ))}
        </div>
      )}
      {reusable && (
        <div className="chat-actions">
          <CopyButton label="Copy message" text={reusable} />
          <Button
            theme="borderless"
            type="tertiary"
            aria-label={t("Quote message")}
            title={t("Quote message")}
            icon={<IconQuote />}
            onClick={() => reuse(quoteMessage(reusable))}
          />
          {retryText && (
            <Button
              type="tertiary"
              theme="borderless"
              icon={<IconRefresh />}
              aria-label={retryLabel}
              title={retryLabel}
              onClick={() => reuse(retryText)}
            />
          )}
        </div>
      )}
    </>
  );
}

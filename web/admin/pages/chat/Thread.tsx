import { memo } from "react";
import {
  AssistantRuntimeProvider,
  ThreadPrimitive,
  useExternalStoreRuntime,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import { Button } from "@douyinfe/semi-ui-19";
import {
  IconArrowDown,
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
import { Markdown, replyText } from "./Markdown.tsx";
import { splitSuggestions } from "./suggestions.ts";
import type { Progress, ToolStep } from "./stream.ts";

export type Entry = {
  id: string;
  role: "user" | "assistant";
  text: string;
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
  preview: boolean;
  conversationLabel?: string;
  name: string;
  progress?: Progress;
  stopping: boolean;
  stopped: boolean;
  reuse: (value: string) => void;
};
export function Thread({
  messages,
  preview,
  conversationLabel,
  name,
  progress,
  stopping,
  stopped,
  reuse,
}: Props) {
  const { t } = useAdminLocale();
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
            {!messages.length && !progress && (
              <section className="chat-welcome">
                <img src={thebeIcon} width={58} height={58} alt="" />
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
            <Messages messages={messages} name={name} reuse={reuse} />
            {progress && (
              <article className="chat-reply">
                <header>
                  <img src={thebeIcon} width={26} height={26} alt="" />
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
            {stopped && (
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
  reuse,
}: Pick<Props, "messages" | "name" | "reuse">) {
  const { t } = useAdminLocale();
  return (
    <ThreadPrimitive.Messages>
      {({ message }) => {
        const m = messages[message.index];
        if (!m || message.id !== m.id) return null;
        return m.role === "user" ? (
          <article className="chat-user" key={m.id} aria-label={t("You")}>
            <div className="chat-text">{m.text}</div>
            <div className="chat-actions">
              <CopyButton label="Copy message" text={m.text} />
              <Button
                theme="borderless"
                type="tertiary"
                icon={<IconEdit />}
                className="chat-icon"
                aria-label={t("Reuse message")}
                title={t("Reuse message")}
                onClick={() => reuse(m.text)}
              />
            </div>
          </article>
        ) : (
          <article className="chat-reply" key={m.id}>
            <header>
              <img src={thebeIcon} width={26} height={26} alt="" />
              {name}
            </header>
            <ToolSteps steps={m.steps} />
            <Reply text={m.text} reuse={reuse} latest={message.isLast} />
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
}: {
  text: string;
  reuse: Props["reuse"];
  latest: boolean;
}) {
  const { t } = useAdminLocale();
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
        </div>
      )}
    </>
  );
}

import { memo, useLayoutEffect, useRef, useState } from "react";
import {
  IconArrowDown,
  IconEdit,
  IconPulse,
  IconInbox,
  IconHistory,
  IconTerminal,
} from "@douyinfe/semi-icons";
import { useAdminLocale } from "../../shared/locale.tsx";
import thebeIcon from "../../thebe-icon.svg?no-inline";
import { CopyButton } from "./CopyButton.tsx";
import { Markdown } from "./Markdown.tsx";
import { splitSuggestions } from "./suggestions.ts";
import type { Progress } from "./stream.ts";

export type Entry = { id: string; role: "user" | "assistant"; text: string };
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
  name: string;
  progress?: Progress;
  stopping: boolean;
  stopped: boolean;
  reuse: (value: string) => void;
};
export function Thread({
  messages,
  preview,
  name,
  progress,
  stopping,
  stopped,
  reuse,
}: Props) {
  const { t } = useAdminLocale();
  const viewport = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [away, setAway] = useState(false);
  const last = messages.at(-1);
  function jump() {
    following.current = true;
    setAway(false);
    const el = viewport.current;
    if (el) el.scrollTop = el.scrollHeight;
  }
  useLayoutEffect(() => {
    if (last?.role === "user") jump();
  }, [last?.id, last?.role]);
  useLayoutEffect(() => {
    const el = viewport.current!;
    const resize = new ResizeObserver(() => {
      if (following.current) jump();
    });
    resize.observe(el);
    resize.observe(el.firstElementChild!);
    return () => resize.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (following.current) jump();
  }, [messages, progress]);
  return (
    <div className="chat-feed">
      <div
        className="chat-scroll"
        ref={viewport}
        onScroll={(e) => {
          const el = e.currentTarget;
          following.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          setAway(!following.current);
        }}
      >
        <div
          className="chat-column"
          role="log"
          aria-label={t(preview ? "Model preview" : "Main conversation")}
        >
          {!messages.length && (
            <section className="chat-welcome">
              <img src={thebeIcon} width={58} height={58} alt="" />
              <h2>{preview ? t("Try a model") : t("How can I help?")}</h2>
              <div className="chat-prompts">
                {(preview ? previewPrompts : prompts).map(
                  ({ title, text, icon: Icon }) => (
                    <button
                      key={title}
                      aria-label={t(title)}
                      onClick={() => reuse(t(text))}
                    >
                      <Icon />
                      {t(title)}
                    </button>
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
      </div>
      {away && (
        <button
          className="chat-icon chat-jump"
          aria-label={t("Jump to latest")}
          title={t("Jump to latest")}
          onClick={jump}
        >
          <IconArrowDown />
        </button>
      )}
    </div>
  );
}

const Messages = memo(function Messages({
  messages,
  name,
  reuse,
}: Pick<Props, "messages" | "name" | "reuse">) {
  const { t } = useAdminLocale();
  return (
    <>
      {messages.map((m) =>
        m.role === "user" ? (
          <article className="chat-user" key={m.id} aria-label={t("You")}>
            <div className="chat-text">{m.text}</div>
            <div className="chat-actions">
              <CopyButton label="Copy message" text={m.text} />
              <button
                className="chat-icon"
                aria-label={t("Reuse message")}
                title={t("Reuse message")}
                onClick={() => reuse(m.text)}
              >
                <IconEdit />
              </button>
            </div>
          </article>
        ) : (
          <article className="chat-reply" key={m.id}>
            <header>
              <img src={thebeIcon} width={26} height={26} alt="" />
              {name}
            </header>
            <Reply
              text={m.text}
              reuse={m === messages.at(-1) ? reuse : undefined}
            />
          </article>
        )
      )}
    </>
  );
});

function Reply({ text, reuse }: { text: string; reuse?: Props["reuse"] }) {
  const { t } = useAdminLocale();
  const { visible, items } = splitSuggestions(text);
  return (
    <>
      <Markdown text={visible} />
      {reuse && items.length > 0 && (
        <div
          className="chat-prompts chat-suggestions"
          role="group"
          aria-label={t("Suggested replies")}
        >
          {items.map((item) => (
            <button
              key={item}
              type="button"
              title={t("Reuse message")}
              onClick={() => reuse(item)}
            >
              {item}
            </button>
          ))}
        </div>
      )}
      {visible && (
        <div className="chat-actions">
          <CopyButton label="Copy message" text={visible} />
        </div>
      )}
    </>
  );
}

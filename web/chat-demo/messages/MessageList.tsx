import { useCallback, useLayoutEffect, useRef, type ReactNode } from "react";
import { AssistantMessage, type ToolStep } from "./AssistantMessage.tsx";
import { ScrollToBottomContext } from "./scrollContext.ts";
import { useI18n } from "../../i18n/index.ts";
import { UserMessage, type MessageAttachment } from "./UserMessage.tsx";
import styles from "./MessageList.module.css";

export interface ChatMessageItem {
  id: string;
  role: "user" | "assistant";
  text: string;
  thinking?: string;
  tools?: ToolStep[];
  attachments?: MessageAttachment[];
}

export interface ActiveTurn {
  id: number;
  phase: "sending" | "stopping";
  userText: string;
  userAttachments?: MessageAttachment[];
  thinkingText: string;
  streamingText: string;
  tools: ToolStep[];
}

const STICKY_THRESHOLD = 40;

export const MessageList = ({
  messages,
  turn,
  loadingHistory,
  footer,
  onSelectSuggestion,
}: {
  messages: ChatMessageItem[];
  turn: ActiveTurn | null;
  loadingHistory: boolean;
  footer: ReactNode;
  onSelectSuggestion?: (item: string) => void;
}) => {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stickyRef = useRef(true);
  const scrollTopRef = useRef(0);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el && stickyRef.current) {
      el.scrollTop = el.scrollHeight;
      scrollTopRef.current = el.scrollTop;
    }
  }, []);

  useLayoutEffect(() => {
    const content = contentRef.current;
    const scroll = scrollRef.current;
    if (!content || !scroll) {
      return;
    }
    const observer = new ResizeObserver(scrollToBottom);
    observer.observe(content);
    observer.observe(scroll);
    return () => observer.disconnect();
  }, [scrollToBottom]);

  const lastMessageId = turn ? `turn-${turn.id}` : (messages.at(-1)?.id ?? "");

  useLayoutEffect(() => {
    stickyRef.current = true;
    scrollToBottom();
  }, [lastMessageId, scrollToBottom]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    if (stickyRef.current) {
      scrollToBottom();
    } else {
      el.scrollTop = scrollTopRef.current;
    }
    const onScroll = () => {
      const nearBottom =
        el.scrollHeight - el.scrollTop - el.clientHeight < STICKY_THRESHOLD;
      if (nearBottom) {
        stickyRef.current = true;
      } else if (el.scrollTop < scrollTopRef.current) {
        stickyRef.current = false;
      }
      scrollTopRef.current = el.scrollTop;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [scrollToBottom]);

  const lastIndex = messages.length - 1;

  return (
    <ScrollToBottomContext.Provider value={scrollToBottom}>
      <div className={styles.container}>
        <div
          ref={scrollRef}
          className={styles.scroll}
          role="log"
          aria-label={t("聊天记录")}
          aria-live="polite"
        >
          <div ref={contentRef} className={styles.column}>
            {loadingHistory ? (
              <p className={styles.emptyState}>{t("正在读取聊天记录…")}</p>
            ) : null}
            {messages.map((message, index) =>
              message.role === "user" ? (
                <UserMessage
                  key={message.id}
                  text={message.text}
                  attachments={message.attachments}
                  isFirst={index === 0}
                  isLast={
                    !turn && (index === lastIndex || index === lastIndex - 1)
                  }
                />
              ) : (
                <AssistantMessage
                  key={message.id}
                  id={message.id}
                  text={message.text}
                  thinking={message.thinking}
                  tools={message.tools}
                  isLast={!turn && index === lastIndex}
                  onSelectSuggestion={onSelectSuggestion}
                />
              )
            )}
            {turn ? (
              <>
                <UserMessage
                  key={`turn-user-${turn.id}`}
                  text={turn.userText}
                  attachments={turn.userAttachments}
                  isFirst={messages.length === 0}
                  isLast={false}
                />
                <AssistantMessage
                  key={`turn-assistant-${turn.id}`}
                  id={`turn-${turn.id}`}
                  text={turn.streamingText}
                  thinking={turn.thinkingText}
                  tools={turn.tools}
                  streaming
                  stopping={turn.phase === "stopping"}
                  isLast
                />
              </>
            ) : null}
          </div>
        </div>
        {footer}
      </div>
    </ScrollToBottomContext.Provider>
  );
};

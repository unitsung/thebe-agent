import clsx from "clsx";
import { memo, useRef } from "react";
import { IconSendOutline16, IconStopFill16 } from "../base/icons.tsx";
import { useIsMobile } from "../base/viewport.ts";
import styles from "./ChatInput.module.css";

export const ChatInput = memo(function ChatInput({
  value,
  onChange,
  onSend,
  onStop,
  streaming,
  stopping,
  disabled,
  variant = "session",
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  streaming: boolean;
  stopping: boolean;
  disabled: boolean;
  variant?: "home" | "session";
}) {
  const isMobile = useIsMobile();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const canSend = !disabled && !streaming && value.trim().length > 0;

  const submit = () => {
    if (!canSend) {
      return;
    }
    onSend();
    if (isMobile) {
      textareaRef.current?.blur();
    } else {
      textareaRef.current?.focus({ preventScroll: true });
    }
  };

  return (
    <div
      className={clsx(
        styles.wrapper,
        variant === "home" ? styles.home : styles.session
      )}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          textareaRef.current?.focus({ preventScroll: true });
        }
      }}
    >
      <div className={styles.textareaWrapper}>
        <textarea
          ref={textareaRef}
          className={styles.textarea}
          aria-label="消息草稿"
          placeholder="问问 Thebe…"
          rows={2}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onMouseDown={(event) => {
            if (
              isMobile &&
              event.button === 0 &&
              document.activeElement !== event.currentTarget
            ) {
              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
            }
          }}
          onKeyDown={(event) => {
            if (
              event.key !== "Enter" ||
              event.shiftKey ||
              event.nativeEvent.isComposing ||
              event.keyCode === 229
            ) {
              return;
            }
            event.preventDefault();
            submit();
          }}
        />
        <div className={styles.mirror} aria-hidden="true">
          {`${value}\n`}
        </div>
      </div>
      <div className={styles.functionRow}>
        <div className={styles.right}>
          {streaming ? (
            <button
              type="button"
              className={clsx(styles.sendButton, stopping && styles.disabled)}
              aria-label="停止回复"
              disabled={stopping}
              onClick={onStop}
            >
              <IconStopFill16 />
            </button>
          ) : (
            <button
              type="button"
              className={clsx(styles.sendButton, !canSend && styles.disabled)}
              aria-label="发送"
              disabled={!canSend}
              onClick={submit}
            >
              <IconSendOutline16 />
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

import type { ReactNode } from "react";
import { ChatInput } from "./chatInput/ChatInput.tsx";
import styles from "./Welcome.module.css";

export const Welcome = ({
  draft,
  onDraftChange,
  onSend,
  onStop,
  disabled,
  notice,
  footerActions,
}: {
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  disabled: boolean;
  notice?: ReactNode;
  footerActions?: ReactNode;
}) => (
  <div className={styles.container}>
    <div className={styles.welcome}>
      <div
        className={styles.greeting}
        role="log"
        aria-label="聊天记录"
        aria-live="polite"
      >
        今天想让 Thebe 帮你做什么？
      </div>
      {notice ? <div className={styles.noticeWrap}>{notice}</div> : null}
      <ChatInput
        variant="home"
        value={draft}
        onChange={onDraftChange}
        onSend={onSend}
        onStop={onStop}
        streaming={false}
        stopping={false}
        disabled={disabled}
      />
      {footerActions ? (
        <div className={styles.footerWrap}>{footerActions}</div>
      ) : null}
    </div>
  </div>
);

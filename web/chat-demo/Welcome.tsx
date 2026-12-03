import type { ReactNode } from "react";
import type { DraftAttachment } from "./chatInput/attachments.ts";
import { ChatInput, type ModelOption } from "./chatInput/ChatInput.tsx";
import styles from "./Welcome.module.css";

export const Welcome = ({
  composerKey,
  draft,
  onDraftChange,
  onSend,
  onStop,
  disabled,
  notice,
  approvals,
  thinkingEnabled,
  onToggleThinking,
  models,
  selectedModelKey,
  onSelectModel,
  controlsDisabled,
  attachments,
  onAddFiles,
  onRemoveAttachment,
}: {
  composerKey?: string;
  draft: string;
  onDraftChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  disabled: boolean;
  notice?: ReactNode;
  approvals?: ReactNode;
  thinkingEnabled?: boolean;
  onToggleThinking?: () => void;
  models?: ModelOption[];
  selectedModelKey?: string;
  onSelectModel?: (key: string) => void;
  controlsDisabled?: boolean;
  attachments?: DraftAttachment[];
  onAddFiles?: (files: File[]) => void;
  onRemoveAttachment?: (id: string) => void;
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
      {approvals ? <div className={styles.noticeWrap}>{approvals}</div> : null}
      <ChatInput
        key={composerKey}
        variant="home"
        value={draft}
        onChange={onDraftChange}
        onSend={onSend}
        onStop={onStop}
        streaming={false}
        stopping={false}
        disabled={disabled}
        thinkingEnabled={thinkingEnabled}
        onToggleThinking={onToggleThinking}
        models={models}
        selectedModelKey={selectedModelKey}
        onSelectModel={onSelectModel}
        controlsDisabled={controlsDisabled}
        attachments={attachments}
        onAddFiles={onAddFiles}
        onRemoveAttachment={onRemoveAttachment}
      />
    </div>
  </div>
);

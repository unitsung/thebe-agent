import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import {
  IconEditOutline16,
  IconPanelLeftOutline16,
  IconRefreshOutline16,
  IconTrashOutline16,
  NewChatIcon,
} from "../base/icons.tsx";
import styles from "./SessionSider.module.css";

export type ChatTarget =
  | { kind: "main" }
  | { kind: "new" }
  | { kind: "session"; id: string };

export interface SessionListItem {
  thebeSessionId: string;
  title?: string;
  createdAt?: string;
  updatedAt?: string;
  lastActiveAt?: string;
  parentThebeSessionId?: string;
  status?: "idle" | "running" | "awaiting_permission";
  streaming?: boolean;
}

export const ChatTopBar = ({
  siderOpen,
  onToggleSider,
  title,
  onNewChat,
  onRefresh,
  streaming,
  loadingHistory,
}: {
  siderOpen: boolean;
  onToggleSider: () => void;
  title: string;
  onNewChat: () => void;
  onRefresh: () => void;
  streaming: boolean;
  loadingHistory: boolean;
}) => (
  <div className={styles.topBar}>
    <div className={styles.topLeft}>
      <button
        type="button"
        className={styles.iconBtn}
        aria-label="切换会话列表"
        aria-expanded={siderOpen}
        onClick={onToggleSider}
      >
        <IconPanelLeftOutline16 />
      </button>
      {!siderOpen ? (
        <button
          type="button"
          className={styles.iconBtn}
          aria-label="新建对话"
          disabled={streaming}
          onClick={onNewChat}
        >
          <NewChatIcon />
        </button>
      ) : null}
      <span className={styles.topTitle} title={title}>
        {title}
      </span>
    </div>
    <div className={styles.topRight}>
      <button
        type="button"
        className={styles.refreshBtn}
        disabled={streaming || loadingHistory}
        onClick={onRefresh}
      >
        <IconRefreshOutline16 />
        <span>刷新历史</span>
      </button>
    </div>
  </div>
);

function sessionSortTime(session: SessionListItem): number {
  const value = session.lastActiveAt || session.updatedAt || session.createdAt;
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const SessionRow = ({
  session,
  active,
  disabled,
  onSelect,
  onRename,
  onDelete,
}: {
  session: SessionListItem;
  active: boolean;
  disabled: boolean;
  onSelect: () => void;
  onRename: (title: string) => Promise<void> | void;
  onDelete: () => Promise<void> | void;
}) => {
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const displayTitle = session.title?.trim() || "未命名对话";
  const isRunning = Boolean(session.streaming || session.status === "running");

  const commitRename = async () => {
    if (!editing || busy) return;
    const trimmed = draftTitle.trim();
    if (!trimmed || trimmed === displayTitle) {
      setEditing(false);
      return;
    }
    setBusy(true);
    try {
      await onRename(trimmed);
    } finally {
      setBusy(false);
      setEditing(false);
    }
  };

  if (editing) {
    return (
      <div className={styles.rowEditWrap}>
        <input
          ref={inputRef}
          type="text"
          className={styles.renameInput}
          aria-label="对话标题"
          value={draftTitle}
          disabled={busy}
          onChange={(event) => setDraftTitle(event.target.value)}
          onBlur={() => void commitRename()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void commitRename();
            } else if (event.key === "Escape") {
              event.preventDefault();
              setEditing(false);
            }
          }}
        />
      </div>
    );
  }

  if (confirmingDelete) {
    return (
      <div className={clsx(styles.item, styles.confirmRow)}>
        <span className={styles.confirmLabel}>删除对话？</span>
        <div className={styles.confirmActions}>
          <button
            type="button"
            className={styles.confirmDeleteBtn}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onDelete();
              } finally {
                setBusy(false);
                setConfirmingDelete(false);
              }
            }}
          >
            确认删除
          </button>
          <button
            type="button"
            className={styles.confirmCancelBtn}
            disabled={busy}
            onClick={() => setConfirmingDelete(false)}
          >
            取消
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={clsx(styles.item, active && styles.active)}>
      <button
        type="button"
        className={styles.itemSelect}
        disabled={disabled}
        aria-current={active ? "page" : undefined}
        onClick={onSelect}
        title={displayTitle}
      >
        {isRunning ? <span className={styles.runningDot} /> : null}
        <span className={styles.itemTitle}>{displayTitle}</span>
      </button>
      <div className={styles.itemActions}>
        <button
          type="button"
          className={styles.itemActionBtn}
          aria-label="重命名"
          title="重命名"
          disabled={disabled}
          onClick={(event) => {
            event.stopPropagation();
            setDraftTitle(displayTitle);
            setEditing(true);
          }}
        >
          <IconEditOutline16 />
        </button>
        <button
          type="button"
          className={clsx(styles.itemActionBtn, styles.itemActionDanger)}
          aria-label="删除"
          title="删除"
          disabled={disabled}
          onClick={(event) => {
            event.stopPropagation();
            setConfirmingDelete(true);
          }}
        >
          <IconTrashOutline16 />
        </button>
      </div>
    </div>
  );
};

export const SessionSider = ({
  open,
  overlay,
  target,
  mainSessionId,
  sessions,
  streaming,
  onSelect,
  onNewChat,
  onRename,
  onDelete,
  onClose,
}: {
  open: boolean;
  overlay: boolean;
  target: ChatTarget;
  mainSessionId: string;
  sessions: SessionListItem[];
  streaming: boolean;
  onSelect: (next: ChatTarget) => void;
  onNewChat: () => void;
  onRename: (sessionId: string, title: string) => Promise<void> | void;
  onDelete: (sessionId: string) => Promise<void> | void;
  onClose: () => void;
}) => {
  if (!open) {
    return null;
  }

  const otherSessions = sessions
    .filter(
      (session) =>
        session &&
        !session.parentThebeSessionId &&
        session.thebeSessionId !== mainSessionId &&
        session.thebeSessionId !== "thebe-main"
    )
    .sort((a, b) => sessionSortTime(b) - sessionSortTime(a));

  const mainActive = target.kind === "main";

  return (
    <>
      {overlay ? (
        <div
          className={styles.drawerMask}
          aria-hidden="true"
          onClick={onClose}
        />
      ) : null}
      <aside
        className={clsx(styles.sider, overlay && styles.drawer)}
        aria-label="会话列表"
      >
        <button
          type="button"
          className={styles.newChat}
          disabled={streaming}
          onClick={onNewChat}
        >
          <span className={styles.newChatIcon}>
            <NewChatIcon />
          </span>
          <span>新建对话</span>
        </button>
        <div className={styles.list}>
          <div className={styles.section}>
            <div className={clsx(styles.item, mainActive && styles.active)}>
              <button
                type="button"
                className={styles.itemSelect}
                disabled={streaming}
                aria-current={mainActive ? "page" : undefined}
                onClick={() => onSelect({ kind: "main" })}
              >
                <span className={styles.itemTitle}>主会话</span>
                <span className={styles.mainBadge}>主</span>
              </button>
            </div>
          </div>
          {otherSessions.length > 0 ? (
            <div className={styles.section}>
              <div className={styles.sectionHeader}>历史对话</div>
              {otherSessions.map((session) => (
                <SessionRow
                  key={session.thebeSessionId}
                  session={session}
                  active={
                    target.kind === "session" &&
                    target.id === session.thebeSessionId
                  }
                  disabled={streaming}
                  onSelect={() =>
                    onSelect({ kind: "session", id: session.thebeSessionId })
                  }
                  onRename={(title) => onRename(session.thebeSessionId, title)}
                  onDelete={() => onDelete(session.thebeSessionId)}
                />
              ))}
            </div>
          ) : null}
        </div>
      </aside>
    </>
  );
};

import clsx from "clsx";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { copyText } from "../base/clipboard.ts";
import {
  IconCopyOutline16,
  IconEditOutline16,
  IconLockOutline16,
  IconPanelLeftOutline16,
  IconRefreshOutline16,
  IconTrashOutline16,
  NewChatIcon,
} from "../base/icons.tsx";
import { showToast } from "../base/toastState.ts";
import { useI18n } from "../../i18n/index.ts";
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
  runtimeId?: string;
  status?: "idle" | "running" | "awaiting_permission";
  streaming?: boolean;
}

type SiderContextMenuState =
  | { kind: "main"; x: number; y: number }
  | { kind: "session"; sessionId: string; title: string; x: number; y: number };

type RowMode =
  | { kind: "rename"; sessionId: string }
  | { kind: "delete"; sessionId: string }
  | null;

export const ChatTopBar = ({
  siderOpen,
  onToggleSider,
  title,
  onNewChat,
  onRefresh,
  streaming,
  loadingHistory,
  controls,
}: {
  siderOpen: boolean;
  onToggleSider: () => void;
  title: string;
  onNewChat: () => void;
  onRefresh: () => void;
  streaming: boolean;
  loadingHistory: boolean;
  controls?: ReactNode;
}) => {
  const { t } = useI18n();
  return (
    <div className={styles.topBar}>
      <div className={styles.topLeft}>
        <button
          type="button"
          className={styles.iconBtn}
          aria-label={t("切换会话列表")}
          aria-expanded={siderOpen}
          onClick={onToggleSider}
        >
          <IconPanelLeftOutline16 />
        </button>
        {!siderOpen ? (
          <button
            type="button"
            className={styles.iconBtn}
            aria-label={t("新建对话")}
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
        {controls}
        <button
          type="button"
          className={styles.refreshBtn}
          disabled={streaming || loadingHistory}
          onClick={onRefresh}
        >
          <IconRefreshOutline16 />
          <span>{t("刷新历史")}</span>
        </button>
      </div>
    </div>
  );
};

function sessionSortTime(session: SessionListItem): number {
  const value = session.lastActiveAt || session.updatedAt || session.createdAt;
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

const SessionRow = ({
  session,
  active,
  readOnly,
  disabled,
  editing,
  confirmingDelete,
  onStartEdit,
  onCancelMode,
  onStartDelete,
  onSelect,
  onRename,
  onDelete,
  onContextMenu,
}: {
  session: SessionListItem;
  active: boolean;
  readOnly: boolean;
  disabled: boolean;
  editing: boolean;
  confirmingDelete: boolean;
  onStartEdit: () => void;
  onCancelMode: () => void;
  onStartDelete: () => void;
  onSelect: () => void;
  onRename: (title: string) => Promise<void> | void;
  onDelete: () => Promise<void> | void;
  onContextMenu: (event: React.MouseEvent, displayTitle: string) => void;
}) => {
  const { t } = useI18n();
  const displayTitle = session.title?.trim() || t("未命名对话");
  const [draftTitle, setDraftTitle] = useState(displayTitle);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      setDraftTitle(displayTitle);
      const frame = requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
      return () => cancelAnimationFrame(frame);
    }
    return undefined;
  }, [displayTitle, editing]);

  const isRunning = Boolean(session.streaming || session.status === "running");
  const isAwaiting = session.status === "awaiting_permission";

  const commitRename = async () => {
    if (!editing || busy) return;
    const trimmed = draftTitle.trim();
    if (!trimmed || trimmed === displayTitle) {
      onCancelMode();
      return;
    }
    setBusy(true);
    try {
      await onRename(trimmed);
    } finally {
      setBusy(false);
      onCancelMode();
    }
  };

  if (editing) {
    return (
      <div className={styles.rowEditWrap}>
        <input
          ref={inputRef}
          type="text"
          className={styles.renameInput}
          aria-label={t("对话标题")}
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
              onCancelMode();
            }
          }}
        />
      </div>
    );
  }

  if (confirmingDelete) {
    return (
      <div className={clsx(styles.item, styles.confirmRow)}>
        <span className={styles.confirmLabel}>{t("删除对话？")}</span>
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
                onCancelMode();
              }
            }}
          >
            {t("确认删除")}
          </button>
          <button
            type="button"
            className={styles.confirmCancelBtn}
            disabled={busy}
            onClick={onCancelMode}
          >
            {t("取消")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={clsx(styles.item, active && styles.active)}
      onContextMenu={(event) => onContextMenu(event, displayTitle)}
    >
      <button
        type="button"
        className={styles.itemSelect}
        disabled={disabled}
        aria-current={active ? "page" : undefined}
        onClick={onSelect}
        title={readOnly ? `${displayTitle} · ${t("只读")}` : displayTitle}
      >
        {isAwaiting ? (
          <span
            className={styles.awaitingDot}
            role="img"
            aria-label={t("等待审批")}
          />
        ) : isRunning ? (
          <span className={styles.runningDot} />
        ) : null}
        <span className={styles.itemTitle}>{displayTitle}</span>
        {readOnly ? (
          <span className={styles.readOnlyBadge} aria-hidden="true">
            <IconLockOutline16 />
          </span>
        ) : null}
      </button>
      <div className={styles.itemActions}>
        <button
          type="button"
          className={styles.itemActionBtn}
          aria-label={t("重命名")}
          title={t("重命名")}
          disabled={disabled}
          onClick={(event) => {
            event.stopPropagation();
            onStartEdit();
          }}
        >
          <IconEditOutline16 />
        </button>
        <button
          type="button"
          className={clsx(styles.itemActionBtn, styles.itemActionDanger)}
          aria-label={t("删除")}
          title={t("删除")}
          disabled={disabled}
          onClick={(event) => {
            event.stopPropagation();
            onStartDelete();
          }}
        >
          <IconTrashOutline16 />
        </button>
      </div>
    </div>
  );
};

const ContextMenu = ({
  menu,
  target,
  streaming,
  onClose,
  onSelect,
  onNewChat,
  onRefresh,
  onStartRename,
  onFork,
  onStartDelete,
}: {
  menu: SiderContextMenuState;
  target: ChatTarget;
  streaming: boolean;
  onClose: () => void;
  onSelect: (next: ChatTarget) => void;
  onNewChat: () => void;
  onRefresh?: () => void;
  onStartRename: (sessionId: string) => void;
  onFork?: (sessionId: string) => void;
  onStartDelete: (sessionId: string) => void;
}) => {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const left = Math.max(
      pad,
      Math.min(menu.x, window.innerWidth - rect.width - pad)
    );
    const top = Math.max(
      pad,
      Math.min(menu.y, window.innerHeight - rect.height - pad)
    );
    setPos({ left, top });
  }, [menu.x, menu.y]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    const onViewportChange = () => onClose();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [onClose]);

  const isMainActive = target.kind === "main";
  const isSessionActive =
    menu.kind === "session" &&
    target.kind === "session" &&
    target.id === menu.sessionId;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={t("对话操作")}
      className={styles.contextMenu}
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {menu.kind === "main" ? (
        <>
          {!isMainActive ? (
            <button
              type="button"
              role="menuitem"
              className={styles.contextMenuItem}
              disabled={streaming}
              onClick={() => {
                onClose();
                onSelect({ kind: "main" });
              }}
            >
              <span>{t("打开主会话")}</span>
            </button>
          ) : null}
          {onRefresh ? (
            <button
              type="button"
              role="menuitem"
              className={styles.contextMenuItem}
              disabled={streaming}
              onClick={() => {
                onClose();
                onRefresh();
              }}
            >
              <IconRefreshOutline16 />
              <span>{t("刷新历史")}</span>
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className={styles.contextMenuItem}
            disabled={streaming}
            onClick={() => {
              onClose();
              onNewChat();
            }}
          >
            <NewChatIcon />
            <span>{t("新建对话")}</span>
          </button>
        </>
      ) : (
        <>
          {!isSessionActive ? (
            <button
              type="button"
              role="menuitem"
              className={styles.contextMenuItem}
              disabled={streaming}
              onClick={() => {
                onClose();
                onSelect({ kind: "session", id: menu.sessionId });
              }}
            >
              <span>{t("打开对话")}</span>
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className={styles.contextMenuItem}
            disabled={streaming}
            onClick={() => {
              onClose();
              onStartRename(menu.sessionId);
            }}
          >
            <IconEditOutline16 />
            <span>{t("重命名")}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={styles.contextMenuItem}
            disabled={streaming || !onFork}
            title={onFork ? undefined : t("当前运行时无法分叉会话")}
            onClick={() => {
              onClose();
              onFork?.(menu.sessionId);
            }}
          >
            <span>{t("分叉对话")}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={styles.contextMenuItem}
            onClick={async () => {
              onClose();
              const ok = await copyText(menu.title);
              showToast(
                ok ? t("已复制标题") : t("复制失败"),
                ok ? "info" : "error"
              );
            }}
          >
            <IconCopyOutline16 />
            <span>{t("复制标题")}</span>
          </button>
          <div className={styles.contextMenuDivider} role="separator" />
          <button
            type="button"
            role="menuitem"
            className={clsx(
              styles.contextMenuItem,
              styles.contextMenuItemDanger
            )}
            disabled={streaming}
            onClick={() => {
              onClose();
              onStartDelete(menu.sessionId);
            }}
          >
            <IconTrashOutline16 />
            <span>{t("删除对话")}</span>
          </button>
        </>
      )}
    </div>,
    document.body
  );
};

export const SessionSider = ({
  open,
  overlay,
  target,
  mainSessionId,
  sessions,
  runtimeId,
  streaming,
  onSelect,
  onNewChat,
  onRefresh,
  onRename,
  onFork,
  onDelete,
  onClose,
}: {
  open: boolean;
  overlay: boolean;
  target: ChatTarget;
  mainSessionId: string;
  sessions: SessionListItem[];
  /** The runtime prompts currently run on; sessions from another one are read-only. */
  runtimeId?: string | null;
  streaming: boolean;
  onSelect: (next: ChatTarget) => void;
  onNewChat: () => void;
  onRefresh?: () => void;
  onRename: (sessionId: string, title: string) => Promise<void> | void;
  onFork?: (sessionId: string) => void;
  onDelete: (sessionId: string) => Promise<void> | void;
  onClose: () => void;
}) => {
  const { t } = useI18n();
  const [contextMenu, setContextMenu] = useState<SiderContextMenuState | null>(
    null
  );
  const [rowMode, setRowMode] = useState<RowMode>(null);

  useEffect(() => {
    if (!open) {
      setContextMenu(null);
      setRowMode(null);
    }
  }, [open]);

  if (!open) {
    return null;
  }

  const otherSessions = sessions
    .filter(
      (session) =>
        session &&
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
        aria-label={t("会话列表")}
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
          <span>{t("新建对话")}</span>
        </button>
        <div className={styles.list}>
          <div className={styles.section}>
            <div
              className={clsx(styles.item, mainActive && styles.active)}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setContextMenu({
                  kind: "main",
                  x: event.clientX,
                  y: event.clientY,
                });
              }}
            >
              <button
                type="button"
                className={styles.itemSelect}
                disabled={streaming}
                aria-current={mainActive ? "page" : undefined}
                onClick={() => onSelect({ kind: "main" })}
              >
                <span className={styles.itemTitle}>{t("主会话")}</span>
                <span className={styles.mainBadge}>{t("主")}</span>
              </button>
            </div>
          </div>
          {otherSessions.length > 0 ? (
            <div className={styles.section}>
              <div className={styles.sectionHeader}>{t("历史对话")}</div>
              {otherSessions.map((session) => (
                <SessionRow
                  key={session.thebeSessionId}
                  session={session}
                  active={
                    target.kind === "session" &&
                    target.id === session.thebeSessionId
                  }
                  readOnly={Boolean(
                    runtimeId &&
                    session.runtimeId &&
                    session.runtimeId !== runtimeId
                  )}
                  disabled={streaming}
                  editing={
                    rowMode?.kind === "rename" &&
                    rowMode.sessionId === session.thebeSessionId
                  }
                  confirmingDelete={
                    rowMode?.kind === "delete" &&
                    rowMode.sessionId === session.thebeSessionId
                  }
                  onStartEdit={() =>
                    setRowMode({
                      kind: "rename",
                      sessionId: session.thebeSessionId,
                    })
                  }
                  onStartDelete={() =>
                    setRowMode({
                      kind: "delete",
                      sessionId: session.thebeSessionId,
                    })
                  }
                  onCancelMode={() => setRowMode(null)}
                  onSelect={() =>
                    onSelect({ kind: "session", id: session.thebeSessionId })
                  }
                  onRename={(title) => onRename(session.thebeSessionId, title)}
                  onDelete={() => onDelete(session.thebeSessionId)}
                  onContextMenu={(event, title) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setContextMenu({
                      kind: "session",
                      sessionId: session.thebeSessionId,
                      title,
                      x: event.clientX,
                      y: event.clientY,
                    });
                  }}
                />
              ))}
            </div>
          ) : null}
        </div>
      </aside>
      {contextMenu ? (
        <ContextMenu
          menu={contextMenu}
          target={target}
          streaming={streaming}
          onClose={() => setContextMenu(null)}
          onSelect={onSelect}
          onNewChat={onNewChat}
          onRefresh={onRefresh}
          onStartRename={(sessionId) =>
            setRowMode({ kind: "rename", sessionId })
          }
          onFork={onFork}
          onStartDelete={(sessionId) =>
            setRowMode({ kind: "delete", sessionId })
          }
        />
      ) : null}
    </>
  );
};

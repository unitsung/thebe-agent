import {
  ThreadListItemMorePrimitive,
  ThreadListItemPrimitive,
  ThreadListPrimitive,
  useAui,
  useAuiState,
} from "@assistant-ui/react";
import clsx from "clsx";
import {
  GitBranch,
  Lock,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  SquarePen,
  Trash2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useI18n } from "../../i18n/index.ts";
import type { SessionSummary } from "../../lib/agent-client.ts";
import { formatTimestamp } from "../../settings/model.ts";
import styles from "./ThreadList.module.css";

export function ChatTopBar({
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
}): React.JSX.Element {
  const { t } = useI18n();

  return (
    <header className={styles.topBar}>
      <div className={styles.topLeft}>
        <button
          type="button"
          className={styles.iconBtn}
          aria-label={t("切换会话列表")}
          aria-expanded={siderOpen}
          title={t("切换会话列表")}
          onClick={onToggleSider}
        >
          <PanelLeft size={16} strokeWidth={1.85} />
        </button>
        {!siderOpen ? (
          <button
            type="button"
            className={styles.iconBtn}
            aria-label={t("新建对话")}
            title={t("新建对话")}
            disabled={streaming}
            onClick={onNewChat}
          >
            <SquarePen size={16} strokeWidth={1.85} />
          </button>
        ) : null}
        <span className={styles.topTitle} title={title}>
          {title}
        </span>
        {streaming ? (
          <span className={styles.liveDot} title={t("生成中…")} />
        ) : null}
      </div>

      <div className={styles.topRight}>
        {controls}
        <button
          type="button"
          className={styles.iconBtn}
          aria-label={t("刷新会话")}
          title={t("刷新会话")}
          disabled={loadingHistory}
          onClick={onRefresh}
        >
          <RefreshCw
            size={15}
            strokeWidth={1.85}
            className={loadingHistory ? styles.spinning : undefined}
          />
        </button>
      </div>
    </header>
  );
}

function ThreadListItemRow({
  query,
  overlay,
  runtimeId,
  onFork,
  onClose,
}: {
  query: string;
  overlay: boolean;
  runtimeId: string | null;
  onFork?: (sessionId: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const aui = useAui();
  const item = useAuiState((s) => s.threadListItem);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const custom = item.custom as
    | { isMain?: boolean; session?: SessionSummary }
    | undefined;
  const isMain = Boolean(custom?.isMain);
  const session = custom?.session;
  const title = item.title || item.id;

  const q = query.trim().toLowerCase();
  if (!isMain && q && !title.toLowerCase().includes(q)) {
    return null;
  }

  const foreign =
    !isMain && Boolean(runtimeId) && session?.runtimeId !== runtimeId;

  async function submitRename() {
    const next = draftTitle.trim();
    setEditing(false);
    if (!next) return;
    setBusy(true);
    try {
      await aui.threadListItem().rename(next);
    } finally {
      setBusy(false);
    }
  }

  async function submitDelete() {
    setConfirmDelete(false);
    setBusy(true);
    try {
      await aui.threadListItem().delete();
    } finally {
      setBusy(false);
    }
  }

  if (editing) {
    return (
      <div className={styles.editRow}>
        <input
          type="text"
          className={styles.editInput}
          value={draftTitle}
          autoFocus
          onChange={(e) => setDraftTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              void submitRename();
            } else if (e.key === "Escape") {
              setEditing(false);
            }
          }}
          onBlur={() => void submitRename()}
        />
      </div>
    );
  }

  if (confirmDelete) {
    return (
      <div className={styles.confirmRow}>
        <span className={styles.confirmText}>{t("确认删除？")}</span>
        <button
          type="button"
          className={styles.confirmDanger}
          disabled={busy}
          onClick={() => void submitDelete()}
        >
          {t("删除")}
        </button>
        <button
          type="button"
          className={styles.confirmCancel}
          onClick={() => setConfirmDelete(false)}
        >
          {t("取消")}
        </button>
      </div>
    );
  }

  return (
    <ThreadListItemPrimitive.Root className={styles.sessionRow} role="listitem">
      <ThreadListItemPrimitive.Trigger
        className={styles.sessionMainBtn}
        onClick={() => {
          if (overlay) onClose();
        }}
      >
        <span className={styles.sessionTop}>
          {session?.streaming ? (
            <span className={styles.statusDotRunning} />
          ) : session?.status === "awaiting_permission" ? (
            <span className={styles.statusDotWarn} />
          ) : null}
          <span className={styles.sessionTitle}>
            <ThreadListItemPrimitive.Title fallback={title} />
          </span>
          {isMain ? <span className={styles.mainTag}>{t("默认")}</span> : null}
          {foreign ? (
            <Lock size={12} strokeWidth={2} className={styles.lockIcon} />
          ) : null}
        </span>
        {session ? (
          <span className={styles.sessionMeta}>
            {formatTimestamp(session.lastActiveAt ?? session.updatedAt)}
          </span>
        ) : null}
      </ThreadListItemPrimitive.Trigger>

      {!isMain && !foreign ? (
        <div className={styles.rowActions}>
          <ThreadListItemMorePrimitive.Root sharedFocusGroup>
            <ThreadListItemMorePrimitive.Trigger
              className={styles.rowIconBtn}
              title={t("更多操作")}
              aria-label={t("更多操作")}
              disabled={busy}
            >
              <MoreHorizontal size={14} />
            </ThreadListItemMorePrimitive.Trigger>
            <ThreadListItemMorePrimitive.Content
              side="right"
              align="start"
              className={styles.moreMenu}
            >
              <ThreadListItemMorePrimitive.Item
                className={styles.moreItem}
                onSelect={() => {
                  setDraftTitle(title);
                  setEditing(true);
                }}
              >
                <Pencil size={13} />
                {t("重命名")}
              </ThreadListItemMorePrimitive.Item>
              {onFork ? (
                <ThreadListItemMorePrimitive.Item
                  className={styles.moreItem}
                  onSelect={() => void onFork(item.id)}
                >
                  <GitBranch size={13} />
                  {t("创建分支")}
                </ThreadListItemMorePrimitive.Item>
              ) : null}
              <ThreadListItemMorePrimitive.Separator
                className={styles.moreSep}
              />
              <ThreadListItemMorePrimitive.Item
                className={clsx(styles.moreItem, styles.moreDanger)}
                onSelect={() => setConfirmDelete(true)}
              >
                <Trash2 size={13} />
                {t("删除")}
              </ThreadListItemMorePrimitive.Item>
            </ThreadListItemMorePrimitive.Content>
          </ThreadListItemMorePrimitive.Root>
        </div>
      ) : null}
    </ThreadListItemPrimitive.Root>
  );
}

export function ChatThreadList({
  open,
  overlay,
  runtimeId,
  streaming,
  onRefresh,
  onFork,
  onClose,
}: {
  open: boolean;
  overlay: boolean;
  runtimeId: string | null;
  streaming: boolean;
  onRefresh: () => void;
  onFork?: (sessionId: string) => Promise<void>;
  onClose: () => void;
}): React.JSX.Element | null {
  const { t } = useI18n();
  const [query, setQuery] = useState("");

  if (!open) return null;

  const siderNode = (
    <aside
      className={clsx(styles.sider, overlay && styles.siderOverlay)}
      aria-label={t("会话列表")}
    >
      <ThreadListPrimitive.Root
        style={{ display: "flex", flexDirection: "column", height: "100%" }}
      >
        <div className={styles.siderHead}>
          <ThreadListPrimitive.New
            className={styles.newChatBtn}
            disabled={streaming}
            onClick={() => {
              if (overlay) onClose();
            }}
          >
            <Plus size={15} strokeWidth={2.1} />
            <span>{t("新建对话")}</span>
          </ThreadListPrimitive.New>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label={t("刷新会话")}
            onClick={onRefresh}
          >
            <RefreshCw size={14} strokeWidth={1.85} />
          </button>
        </div>

        <div className={styles.searchBox}>
          <Search size={13} strokeWidth={1.9} className={styles.searchIcon} />
          <input
            type="text"
            className={styles.searchInput}
            value={query}
            placeholder={t("搜索会话…")}
            aria-label={t("搜索会话")}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className={styles.siderList} role="list">
          <ThreadListPrimitive.Items>
            {() => (
              <ThreadListItemRow
                query={query}
                overlay={overlay}
                runtimeId={runtimeId}
                onFork={onFork}
                onClose={onClose}
              />
            )}
          </ThreadListPrimitive.Items>
        </div>
      </ThreadListPrimitive.Root>
    </aside>
  );

  if (overlay) {
    return (
      <div
        className={styles.overlayBackdrop}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {siderNode}
      </div>
    );
  }

  return siderNode;
}

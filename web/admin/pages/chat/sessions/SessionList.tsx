import { useEffect, useState } from "react";
import { Banner, Button, Input, SideSheet, Spin } from "@douyinfe/semi-ui-19";
import {
  IconChevronDown,
  IconChevronRight,
  IconPin,
  IconPlus,
  IconRefresh,
  IconSearch,
} from "@douyinfe/semi-icons";
import { useAdminLocale } from "../../../shared/locale.tsx";
import type { AdminApi } from "../../../shared/types.ts";
import {
  chatRows,
  sessionLabels,
  isChat,
  mainId,
  previewId,
  chatCapabilities,
  type ChatRow,
} from "./core.ts";
import type { SessionBook } from "./management.ts";
import { useSessionMenu } from "./SessionMenu.tsx";
import { hasContent } from "../chat-input.ts";

export function useSessionList(
  api: AdminApi,
  token: string,
  book: SessionBook,
  updatedAt: Date | null
) {
  const { t, language } = useAdminLocale();
  const zh = language === "zh-CN";
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 900);
  const [open, show] = useState(!narrow);
  const [available, setAvailable] = useState<boolean>();
  const [management, setManagement] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [failed, setFailed] = useState(false);
  const [rows, setRows] = useState<ChatRow[]>([]);
  const revision = book.listRevision;
  useEffect(() => {
    const size = window.matchMedia("(max-width: 900px)");
    function resize() {
      setNarrow(size.matches);
      show(!size.matches);
    }
    size.addEventListener("change", resize);
    return () => size.removeEventListener("change", resize);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function refresh() {
      try {
        const supported = await chatCapabilities(token, signal);
        if (signal.aborted) return;
        const next = supported.threads
          ? chatRows((await api("/v1/session/status")).sessions)
          : [];
        if (signal.aborted) return;
        setAvailable(supported.threads);
        setManagement(supported.management);
        for (const row of next) {
          const chat = book.chats.get(row.id);
          if (chat) chat.local = false;
        }
        setRows(next);
        setFailed(false);
      } catch {
        if (!signal.aborted) {
          setFailed(true);
          setAvailable(false);
          setManagement(false);
        }
      }
    }
    void refresh();
    return () => controller.abort();
  }, [api, token, book, revision, updatedAt]);
  function choose(id: string) {
    book.selected = id;
    book.update();
    if (narrow) show(false);
  }
  const actions = useSessionMenu(api, token, book, choose);
  const local = [...book.chats]
    .filter(([id, state]) => isChat(id) && state.local)
    .map(([id]) => ({
      id,
      title: "",
      busy: false,
      updated: "",
      pinned: false,
      archived: false,
    }))
    .reverse();
  const sessions = [...local, ...rows.filter((row) => row.id !== mainId)].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned)
  );
  const byId = new Map([...rows, ...local].map((row) => [row.id, row]));
  const labels = sessionLabels(rows, t("Main conversation"));
  const title = (id: string) =>
    id === mainId
      ? t("Main conversation")
      : id === previewId
        ? t("Model preview")
        : labels.get(id) || (zh ? "新会话" : "New chat") + " · " + id.slice(-5);
  const label = zh ? "会话列表" : "Conversations";
  const add = zh ? "新建会话" : "New chat";
  const search = zh ? "搜索会话" : "Search conversations";
  const filtered = sessions.filter((row) =>
    title(row.id).toLowerCase().includes(book.query.trim().toLowerCase())
  );
  const archived = filtered.filter((row) => row.archived);
  const expanded = showArchived || !!book.query.trim();
  function item(id: string) {
    const chat = book.chats.get(id);
    const row = byId.get(id);
    const running = chat?.turn || row?.busy;
    const editable = chat?.local ? !chat.uncertain : management;
    return (
      <div key={id} className="chat-session-row">
        <Button
          type="tertiary"
          theme="borderless"
          className="chat-session"
          aria-current={book.selected === id}
          title={title(id)}
          onClick={() => choose(id)}
        >
          {(id === mainId || row?.pinned) && <IconPin />}
          <span className="chat-session-label">{title(id)}</span>
          {running ? (
            <small>{zh ? "进行中" : "Running"}</small>
          ) : (
            chat &&
            hasContent(chat.draft) && <small>{zh ? "草稿" : "Draft"}</small>
          )}
        </Button>
        {row && editable && actions.menu(row, title(id), !!chat?.local)}
      </div>
    );
  }
  const content = (
    <nav className="chat-sessions" aria-label={label}>
      <div className="chat-session-tools">
        <Button
          icon={<IconPlus />}
          disabled={!available}
          onClick={() => choose(book.create())}
        >
          {add}
        </Button>
        <Button
          icon={<IconRefresh />}
          title={t("Refresh")}
          aria-label={t("Refresh")}
          theme="borderless"
          onClick={book.reloadList}
        />
      </div>
      <Input
        value={book.query}
        aria-label={search}
        placeholder={search}
        prefix={<IconSearch />}
        showClear
        onChange={(value) => {
          book.query = value;
          book.update();
        }}
      />
      {actions.error}
      {available && !management && (
        <small className="chat-muted">
          {zh ? "升级 Core 后可管理会话。" : "Upgrade Core to manage chats."}
        </small>
      )}
      {item(mainId)}
      <div className="chat-session-scroll">
        {available === undefined ? (
          <Spin />
        ) : !available ? (
          <Banner
            type="warning"
            closeIcon={null}
            description={
              failed
                ? zh
                  ? "无法加载会话，请刷新重试。"
                  : "Cannot load chats. Refresh to retry."
                : zh
                  ? "此 Core 不支持独立会话，请升级后刷新。"
                  : "Upgrade Core and refresh to use independent chats."
            }
          />
        ) : !filtered.length && book.query.trim() ? (
          <small>{zh ? "未找到会话" : "No matching chats"}</small>
        ) : (
          <>
            {filtered.filter((row) => !row.archived).map((row) => item(row.id))}
            {!!archived.length && (
              <>
                <Button
                  className="chat-archived"
                  theme="borderless"
                  type="tertiary"
                  icon={expanded ? <IconChevronDown /> : <IconChevronRight />}
                  aria-expanded={expanded}
                  onClick={() => setShowArchived(!expanded)}
                  disabled={!!book.query.trim()}
                >
                  {zh ? "已归档" : "Archived"} ({archived.length})
                </Button>
                {expanded && archived.map((row) => item(row.id))}
              </>
            )}
          </>
        )}
      </div>
      {item(previewId)}
    </nav>
  );
  const panel = narrow ? (
    <SideSheet
      title={label}
      visible={open}
      placement="left"
      width="min(340px, 90vw)"
      onCancel={() => show(false)}
    >
      {content}
    </SideSheet>
  ) : (
    open && content
  );
  return {
    panel: (
      <>
        {panel}
        {actions.modal}
      </>
    ),
    open,
    label,
    show,
    title: title(book.selected),
    available,
  };
}

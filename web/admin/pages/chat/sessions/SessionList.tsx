import { useEffect, useState } from "react";
import { Banner, Button, Input, SideSheet, Spin } from "@douyinfe/semi-ui-19";
import {
  IconPin,
  IconPlus,
  IconRefresh,
  IconSearch,
} from "@douyinfe/semi-icons";
import { useAdminLocale } from "../../../shared/locale.tsx";
import type { AdminApi } from "../../../shared/types.ts";
import {
  chatRows,
  isChat,
  mainId,
  previewId,
  supportsChats,
  type ChatRow,
} from "./core.ts";
import type { chatMemory } from "./memory.ts";
import { hasContent } from "../chat-input.ts";

type Book = ReturnType<typeof chatMemory>;

export function useSessionList(
  api: AdminApi,
  token: string,
  book: Book,
  updatedAt: Date | null
) {
  const { t, language } = useAdminLocale();
  const zh = language === "zh-CN";
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 900);
  const [open, show] = useState(!narrow);
  const [available, setAvailable] = useState<boolean>();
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
        const supported = await supportsChats(token, signal);
        if (signal.aborted) return;
        setAvailable(supported);
        const next = supported
          ? chatRows((await api("/v1/session/status")).sessions)
          : [];
        if (signal.aborted) return;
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
  const sessions = [...book.chats]
    .filter(([id, state]) => isChat(id) && state.local)
    .map(([id]) => ({ id, title: "", busy: false, updated: "" }))
    .reverse()
    .concat(rows.filter((row) => row.id !== mainId));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const title = (id: string) =>
    id === mainId
      ? t("Main conversation")
      : id === previewId
        ? t("Model preview")
        : byId.get(id)?.title ||
          (zh ? "新会话" : "New chat") + " · " + id.slice(-5);
  const label = zh ? "会话列表" : "Conversations";
  const add = zh ? "新建会话" : "New chat";
  const search = zh ? "搜索会话" : "Search conversations";
  const filtered = sessions.filter((row) =>
    title(row.id).toLowerCase().includes(book.query.trim().toLowerCase())
  );
  function item(id: string) {
    const chat = book.chats.get(id);
    const running = chat?.turn || byId.get(id)?.busy;
    return (
      <Button
        type="tertiary"
        theme="borderless"
        key={id}
        className="chat-session"
        aria-current={book.selected === id}
        title={title(id)}
        onClick={() => choose(id)}
      >
        {id === mainId && <IconPin />}
        <span className="chat-session-label">{title(id)}</span>
        {running ? (
          <small>{zh ? "进行中" : "Running"}</small>
        ) : (
          chat &&
          hasContent(chat.draft) && <small>{zh ? "草稿" : "Draft"}</small>
        )}
      </Button>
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
          filtered.map((row) => item(row.id))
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
    panel,
    open,
    label,
    show,
    title: title(book.selected),
    available,
  };
}

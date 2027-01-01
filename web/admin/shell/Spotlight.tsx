import { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  Empty,
  Input,
  Modal,
  Typography,
  Spin,
} from "@douyinfe/semi-ui-19";
import { IconSearch, IconStar, IconHistory } from "@douyinfe/semi-icons";
import { useAdminLocale } from "../shared/locale.tsx";
import { searchPages, type AdminSection } from "./routes.ts";
import { icons } from "./icons.tsx";
import type { AdminApi } from "../shared/types.ts";
import {
  matchingTickets,
  ticketIndex,
  searchIndex,
  type SearchRow,
} from "./ticket-search.ts";

export type ChatSearch = {
  load: (signal: AbortSignal) => Promise<SearchRow[]>;
  select: (id: string) => void;
};
export const searchPlaceholder = (language: string) =>
  language === "zh-CN"
    ? "搜索页面、会话和工单"
    : "Search pages, chats and tickets";

function useSearchIndex(enabled: boolean, load: ChatSearch["load"]) {
  const [index, setIndex] = useState<{
    owner: typeof load;
    rows: SearchRow[];
    failed: boolean;
  }>();
  const current = index?.owner === load ? index : undefined;
  useEffect(() => {
    if (!enabled || current) return;
    const controller = new AbortController();
    const { signal } = controller;
    load(signal)
      .then((rows) => {
        if (!signal.aborted) setIndex({ owner: load, rows, failed: false });
      })
      .catch(() => {
        if (!signal.aborted) setIndex({ owner: load, rows: [], failed: true });
      });
    return () => controller.abort();
  }, [enabled, load, current]);
  return { index: current, retry: () => setIndex(undefined) };
}

// Port of the desktop Spotlight keyboard and search behavior.
export function Spotlight({
  chats,
  apiCall,
  openTasks,
  onClose,
  go,
  recent,
  favorites,
}: {
  chats: ChatSearch;
  apiCall: AdminApi;
  openTasks: (id: string) => void;
  onClose: () => void;
  go: (section: AdminSection) => void;
  recent: AdminSection[];
  favorites: AdminSection[];
}) {
  const { t, language } = useAdminLocale();
  const [query, setQuery] = useState("");
  const [selectedId, select] = useState<string>();
  const itemRefs = useRef<Array<HTMLDivElement | null>>([]);
  const term = query.trim().toLowerCase();
  const searching = !!term;
  const chatResults = useSearchIndex(searching, chats.load);
  const loadTickets = useCallback(
    (signal: AbortSignal) => ticketIndex(apiCall, signal),
    [apiCall]
  );
  const ticketResults = useSearchIndex(searching, loadTickets);
  const pending = searching && (!chatResults.index || !ticketResults.index);
  const filtered: {
    id: string;
    key: AdminSection;
    title: string;
    group: string;
    page: boolean;
    open: () => void;
  }[] = searchPages(query, t, [...favorites, ...recent]).map(
    ([key, , group]) => ({
      id: key,
      key,
      title: t(key),
      group: t(group),
      page: true,
      open: () => go(key),
    })
  );
  if (term)
    for (const row of chatResults.index?.rows ?? []) {
      if (row.title.toLowerCase().includes(term))
        filtered.push({
          id: "chat:" + row.id,
          key: "Chat",
          title: row.title,
          group: t("Chat"),
          page: false,
          open: () => {
            chats.select(row.id);
            go("Chat");
          },
        });
    }
  for (const row of matchingTickets(ticketResults.index?.rows ?? [], term)) {
    filtered.push({
      id: "ticket:" + row.id,
      key: "Task center",
      title: row.title,
      group: t("Ticket") + " · " + row.id.slice(-6),
      page: false,
      open: () => openTasks(row.id),
    });
  }
  const selectedIndex = searchIndex(filtered, selectedId);
  const first = filtered[0]?.id;
  useEffect(() => {
    if (!selectedId && first) select(first);
  }, [selectedId, first]);
  useEffect(() => {
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, query]);
  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!filtered.length || event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = searchIndex(
        filtered,
        selectedId,
        event.key === "ArrowDown" ? 1 : -1
      );
      select(filtered[next]?.id);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = filtered[selectedIndex] ?? filtered[0];
      target?.open();
    }
  }
  return (
    <Modal
      visible
      centered
      width="min(540px,94vw)"
      className="workbench-search"
      footer={null}
      title={t("Search workbench")}
      onCancel={onClose}
    >
      <Input
        prefix={<IconSearch />}
        size="large"
        autoFocus
        showClear
        placeholder={searchPlaceholder(language)}
        aria-label={t("Search workbench")}
        value={query}
        onChange={(value) => {
          setQuery(value);
          select(undefined);
        }}
        onKeyDown={handleKeyDown}
      />
      <div className="workbench-results">
        {pending && <Spin />}
        {searching && chatResults.index?.failed && (
          <div>
            <Typography.Text type="warning">
              {t("Conversation search unavailable")}
            </Typography.Text>
            <Button onClick={chatResults.retry} theme="borderless">
              {t("Retry")}
            </Button>
          </div>
        )}
        {searching && ticketResults.index?.failed && (
          <div>
            <Typography.Text type="warning">
              {language === "zh-CN"
                ? "工单搜索暂不可用"
                : "Ticket search unavailable"}
            </Typography.Text>
            <Button onClick={ticketResults.retry} theme="borderless">
              {t("Retry")}
            </Button>
          </div>
        )}
        {filtered.length === 0 &&
          !pending &&
          !ticketResults.index?.failed &&
          !chatResults.index?.failed && (
            <Empty description={t("No matching items")} />
          )}
        {filtered.map(({ id, key, title, group, page, open }, index) => (
          <div
            key={id}
            ref={(el) => {
              itemRefs.current[index] = el;
            }}
          >
            <Button
              data-result-id={id}
              aria-current={selectedIndex === index}
              block
              type={selectedIndex === index ? "primary" : "tertiary"}
              theme={selectedIndex === index ? "light" : "borderless"}
              icon={icons[key]}
              onClick={open}
            >
              <span className="result-title" title={title}>
                {title}
              </span>
              <span className="result-group">
                {page && favorites.includes(key) ? (
                  <IconStar />
                ) : page && recent.includes(key) ? (
                  <IconHistory />
                ) : null}
                <Typography.Text size="small" type="tertiary">
                  {group}
                </Typography.Text>
              </span>
            </Button>
          </div>
        ))}
      </div>
    </Modal>
  );
}

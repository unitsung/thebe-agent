import { useEffect, useRef, useState } from "react";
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

type Conversation = { id: string; title: string };
export type ChatSearch = {
  load: (signal: AbortSignal) => Promise<Conversation[]>;
  select: (id: string) => void;
};

// Port of the desktop Spotlight keyboard and search behavior.
export function Spotlight({
  chats,
  onClose,
  go,
  recent,
  favorites,
}: {
  chats: ChatSearch;
  onClose: () => void;
  go: (section: AdminSection) => void;
  recent: AdminSection[];
  favorites: AdminSection[];
}) {
  const { t } = useAdminLocale();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const itemRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [rows, setRows] = useState<Conversation[]>();
  const [failed, setFailed] = useState(false);
  const term = query.trim().toLowerCase();
  const searching = !!term;
  useEffect(() => {
    if (!searching || rows) return;
    const controller = new AbortController();
    setFailed(false);
    chats
      .load(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setRows(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [chats, searching, rows]);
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
    for (const row of rows ?? []) {
      if (row.title.toLowerCase().includes(term))
        filtered.push({
          id: row.id,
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
  useEffect(() => {
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, query]);
  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!filtered.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % filtered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex(
        (prev) => (prev - 1 + filtered.length) % filtered.length
      );
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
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
        placeholder={t("Search pages, settings and chats")}
        aria-label={t("Search workbench")}
        value={query}
        onChange={(value) => {
          setQuery(value);
          setSelectedIndex(0);
        }}
        onKeyDown={handleKeyDown}
      />
      <div className="workbench-results">
        {searching &&
          !rows &&
          (failed ? (
            <Typography.Text type="warning">
              {t("Conversation search unavailable")}
            </Typography.Text>
          ) : (
            <Spin />
          ))}
        {filtered.length === 0 && rows && (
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

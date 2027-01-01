import { useEffect, useState } from "react";
import {
  Banner,
  Button,
  Input,
  List,
  Sidebar,
  Spin,
  Typography,
} from "@douyinfe/semi-ui-19";
import { IconRefresh, IconSearch } from "@douyinfe/semi-icons";
import { errorMessage } from "../../shared/api.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminApi } from "../../shared/types.ts";

import { Markdown } from "./Markdown.tsx";
import { BackgroundMessage } from "./BackgroundMessage.tsx";
import { splitSuggestions } from "./suggestions.ts";

import { historyPage, type Page } from "./sessions/core.ts";

export function ChatHistory({
  agentName,
  apiCall,
  sessionId,
  close,
}: {
  agentName: string;
  apiCall: AdminApi;
  sessionId: string;
  close: () => void;
}) {
  const { t } = useAdminLocale();
  const [draft, setDraft] = useState("");
  const [request, load] = useState<{ query: string; before?: string }>({
    query: "",
  });
  const [page, setPage] = useState<Page>();
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setPending(true);
    setError("");
    if (!request.before) setPage(undefined);
    void historyPage(apiCall, sessionId, request.query, request.before)
      .then((next) => {
        if (!active) return;
        setPage((previous) => ({
          before: next.before,
          messages: [
            ...(request.before ? (previous?.messages ?? []) : []),
            ...next.messages.toReversed(),
          ],
        }));
      })
      .catch((e) => {
        if (active) setError(errorMessage(e));
      })
      .finally(() => {
        if (active) setPending(false);
      });
    return () => {
      active = false;
    };
  }, [apiCall, sessionId, request]);
  return (
    <Sidebar.Container
      visible
      closeOnEsc
      className="chat-sidebar"
      resizable={false}
      showClose
      title={t("Chat history")}
      onCancel={close}
    >
      <div className="chat-history-list acp-settings">
        <div className="toolbar-controls">
          <Input
            aria-label={t("Search messages")}
            onEnterPress={() => load({ query: draft.trim() })}
            showClear
            prefix={<IconSearch />}
            placeholder={t("Search messages")}
            value={draft}
            onChange={(value) => {
              setDraft(value);
              if (!value) load({ query: "" });
            }}
          />
          <Button
            icon={<IconSearch />}
            aria-label={t("Search")}
            title={t("Search")}
            theme="solid"
            onClick={() => load({ query: draft.trim() })}
          />
        </div>
        {error && (
          <Banner type="danger" description={t(error)} closeIcon={null} />
        )}
        {page && (
          <List
            dataSource={page.messages}
            emptyContent={t("No messages found.")}
            renderItem={(m) => (
              <List.Item
                main={
                  m.background ? (
                    <BackgroundMessage key={m.id} message={m} />
                  ) : (
                    <div className="quick-links">
                      <Typography.Text strong>
                        {m.role === "user" ? t("You") : agentName}
                      </Typography.Text>
                      {m.role === "assistant" ? (
                        <Markdown text={splitSuggestions(m.text).visible} />
                      ) : (
                        <div className="chat-text">{m.text}</div>
                      )}
                    </div>
                  )
                }
              />
            )}
          />
        )}
        {pending ? (
          <Spin />
        ) : error ? (
          <Button
            icon={<IconRefresh />}
            onClick={() => load({ query: request.query })}
          >
            {t("Retry")}
          </Button>
        ) : (
          page?.before && (
            <Button
              onClick={() =>
                load({ query: request.query, before: page.before })
              }
            >
              {t("Earlier messages")}
            </Button>
          )
        )}
      </div>
    </Sidebar.Container>
  );
}

import {
  useCallback,
  useSyncExternalStore,
  useEffect,
  useRef,
  useState,
} from "react";
import { Banner, Button, Spin, Tag, Typography } from "@douyinfe/semi-ui-19";
import {
  IconRefresh,
  IconAIStrokedLevel1,
  IconHistory,
  IconSidebar,
} from "@douyinfe/semi-icons";
import { ChatHistory } from "./ChatHistory.tsx";
import {
  chatModel,
  historyPage,
  inspectChat,
  isChat,
  previewId,
  sendPath,
  chatCapabilities,
} from "./sessions/core.ts";
import { TurnControls } from "./TurnControls.tsx";
import { readTurn, commandTurn, requestId, type ActiveTurn } from "./turns.ts";
import { chatMemory, type Turn } from "./sessions/memory.ts";
import { useSessionList } from "./sessions/SessionList.tsx";
import { MainApproval } from "./MainApproval.tsx";
import type {
  RuntimeModel,
  RuntimeModelRef,
} from "../../../../src/agent/runtime/interface.ts";
import { errorMessage, AdminApiError } from "../../shared/api.ts";
import type { AdminApi, Skill } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { modelKey } from "../models/model-settings.ts";
import { ModelSelect } from "../models/ModelSelect.tsx";
import {
  draftLabel,
  draftPrompt,
  hasContent,
  type Draft,
} from "./chat-input.ts";
import { Composer } from "./Composer.tsx";
import { useAgentIdentity } from "../supervisor/identity.tsx";
import { SessionStats } from "./SessionStats.tsx";
import { Thread, type Entry } from "./Thread.tsx";
import type { Progress } from "./stream.ts";
import "./chat.css";

type Props = {
  skills: Skill[];
  token: string;
  draftScope: object;
  apiCall: AdminApi;
  updatedAt: Date | null;
  paused: boolean;
  openModels: () => void;
  follow: (
    signal: AbortSignal,
    update: (value: Progress) => void,
    sessionId: string
  ) => Promise<void>;
};
export function AgentChat(props: Props) {
  const identity = useAgentIdentity(props.apiCall);
  const { t } = useAdminLocale();
  const book = chatMemory(props.draftScope);
  useSyncExternalStore(book.subscribe, book.snapshot);
  const list = useSessionList(
    props.apiCall,
    props.token,
    book,
    props.updatedAt
  );
  const [history, showHistory] = useState<string>();
  const id = book.selected;
  const chat = book.forId(id);
  const canRead = id !== previewId && !chat.local;
  return (
    <>
      <div className="chat-bar">
        <Button
          theme="borderless"
          icon={<IconSidebar />}
          title={list.label}
          aria-label={list.label}
          aria-expanded={list.open}
          onClick={() => list.show(!list.open)}
        />
        <strong className="chat-session-title" title={list.title}>
          {list.title}
        </strong>
        <Button
          theme="borderless"
          type="tertiary"
          className="chat-icon"
          aria-label={t("Providers & models")}
          title={t("Providers & models")}
          onClick={props.openModels}
        >
          <IconAIStrokedLevel1 />
          <span className="chat-bar-label">{t("Providers & models")}</span>
        </Button>
        {canRead && (
          <Button
            theme="borderless"
            type="tertiary"
            className="chat-icon"
            aria-label={t("Chat history")}
            aria-pressed={history === id}
            title={t("Chat history")}
            onClick={() => showHistory(history === id ? undefined : id)}
          >
            <IconHistory />
            <span className="chat-bar-label">{t("Chat history")}</span>
          </Button>
        )}
      </div>
      <div className="chat-workspace">
        {list.panel}
        <div className="main-chat">
          <Conversation
            identity={identity}
            key={id}
            {...props}
            sessionId={id}
            label={list.title}
            supported={list.available}
          />
        </div>
        {canRead && history === id && (
          <ChatHistory
            agentName={identity.name}
            key={id}
            apiCall={props.apiCall}
            sessionId={id}
            close={() => showHistory(undefined)}
          />
        )}
      </div>
    </>
  );
}

function Conversation({
  identity,
  skills,
  apiCall,
  updatedAt,
  paused,
  follow,
  token,
  draftScope,
  sessionId,
  label,
  supported,
}: Props & {
  identity: ReturnType<typeof useAgentIdentity>;
  sessionId: string;
  label: string;
  supported?: boolean;
}) {
  const book = chatMemory(draftScope);
  const chat = book.forId(sessionId);
  const preview = sessionId === previewId;
  const independent = isChat(sessionId);
  const draft = chat.draft;
  const change = useCallback(
    (value: Draft) => {
      chat.draft = value;
      book.update();
    },
    [book, chat]
  );
  const input = useRef<HTMLTextAreaElement>(null);
  const progress = chat.turn?.progress;
  const [stopped, setStopped] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [observing, setObserving] = useState(false);
  const pending = !!chat.turn;
  const { t, language } = useAdminLocale();
  const zh = language === "zh-CN";
  const failed = chat.failed;
  useEffect(
    () => () => {
      // A navigation can cancel preparation, never a POST accepted by Core.
      if (chat.turn && !chat.turn.posted) chat.turn.controller.abort();
    },
    [chat]
  );
  const [switching, setSwitching] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [loading, setLoading] = useState(!preview);
  const [retry, refresh] = useState(0);
  const [activeTurn, setActiveTurn] = useState<ActiveTurn | null>(null);
  const justReplied = useRef(false);
  const queued = useRef(false);
  const runningKey = chat.turn?.requestId;
  useEffect(() => {
    if (preview) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const current = await readTurn(apiCall, sessionId);
        if (signal.aborted) return;
        setActiveTurn(current);
        if (!chat.turn && current && !observing) refresh((n) => n + 1);
      } catch {
        if (!signal.aborted) setActiveTurn(null);
      }
      if (!signal.aborted)
        timer = setTimeout(poll, pending || observing ? 1500 : 5000);
    }
    void chatCapabilities(token, signal)
      .then((caps) => {
        if (caps.turns && !signal.aborted) void poll();
      })
      .catch(() => {
        if (!signal.aborted) setActiveTurn(null);
      });
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    sessionId,
    preview,
    runningKey,
    observing,
    apiCall,
    token,
    chat,
    pending,
  ]);
  const [models, setModels] = useState<RuntimeModel[]>();
  const [selection, select] = useState(chat.model ?? "");
  const [messages, setMessages] = useState<Entry[]>([]);
  const [error, setError] = useState("");
  const [latency, setLatency] = useState<number>();

  const model = chatModel(models, selection, !independent || !!chat.local);
  useEffect(() => {
    if (preview || pending) {
      setLoading(false);
      return;
    }
    // The POST already provided this answer and its live tool steps. A
    // remount, manual refresh or interrupted request still reads from Core.
    if (justReplied.current) {
      justReplied.current = false;
      return;
    }
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const state = await inspectChat(apiCall, sessionId, !!chat.local);
        if (!active || chat.turn) return;
        if (!state.empty) chat.local = false;
        const page = state.empty
          ? { messages: [] }
          : await historyPage(apiCall, sessionId);
        if (!active || chat.turn) return;
        setMessages(page.messages);
        setObserving(state.busy);
        setHistoryError("");
        if (independent && !chat.model)
          select(state.model ? modelKey(state.model) : "");
        if (state.busy) timer = setTimeout(read, 3000);
      } catch (reason) {
        if (active && !chat.turn) setHistoryError(errorMessage(reason));
      } finally {
        if (active) setLoading(false);
      }
    }
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    apiCall,
    updatedAt,
    preview,
    retry,
    pending,
    sessionId,
    independent,
    chat,
  ]);
  useEffect(() => {
    let active = true;

    void Promise.all([
      apiCall("/v1/model"),
      independent
        ? Promise.resolve({ model: null })
        : apiCall("/v1/main-session/model"),
    ])
      .then(([res, main]) => {
        if (!active) return;
        if (!Array.isArray(res.models))
          throw new Error("Incompatible response");
        const models = (res.models as RuntimeModel[]).filter(
          (item) => item.available !== false
        );
        setModels(models);
        if (independent) return;
        const current = main.model as RuntimeModelRef | null;
        select((old) =>
          preview && models.some((m) => modelKey(m) === old)
            ? old
            : current
              ? modelKey(current)
              : ""
        );
      })
      .catch((e) => {
        if (active) {
          setModels([]);
          setError(errorMessage(e));
        }
      });
    return () => {
      active = false;
    };
  }, [apiCall, updatedAt, preview, independent, retry]);
  async function switchModel(key: string) {
    const next = models?.find((item) => modelKey(item) === key);
    if (!next || paused || switching || chat.turn || observing) return;
    if (independent || preview) {
      chat.model = key;
      select(key);
      if (independent) return;
      setMessages([]);
      setLatency(undefined);
      setStopped(false);
      return;
    }
    setSwitching(true);
    setError("");
    try {
      await apiCall("/v1/main-session/model", "PUT", {
        providerId: next.providerId,
        modelId: next.modelId,
      });
      select(key);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setSwitching(false);
    }
  }

  async function stop() {
    const turn = chat.turn;
    if (!turn || preview || stopping || turn.stopping) return;
    if (!turn.posted) {
      turn.controller.abort();
      return;
    }
    turn.stopping = true;
    setStopping(true);
    try {
      const current = await readTurn(apiCall, sessionId);
      if (
        !current ||
        current.requestId !== turn.requestId ||
        chat.turn !== turn
      )
        throw new Error("Conversation turn changed");
      await commandTurn(apiCall, sessionId, current, "interrupt");
      turn.controller.abort();
    } catch (e) {
      turn.stopping = false;
      setError(errorMessage(e));
    } finally {
      setStopping(false);
    }
  }
  const blocked =
    !!chat.managing ||
    paused ||
    loading ||
    switching ||
    stopping ||
    observing ||
    !!historyError ||
    (independent && !supported);
  async function send() {
    if (!hasContent(draft) || blocked || chat.turn || !model) return;
    setError("");
    setLatency(undefined);
    setStopped(false);
    const controller = new AbortController();
    const { signal } = controller;
    const key = requestId();
    queued.current = false;
    const id = "web-" + key;
    const user: Entry = {
      id: id + "-user",
      role: "user",
      text: draftLabel(draft),
      draftText: draft.text,
    };
    const start = preview ? [] : messages;
    const request: Turn = {
      requestId: key,
      controller,
      posted: false,
      stopping: false,
      messages: [...start, user],
      progress: { text: "" },
    };
    chat.turn = request;
    chat.uncertain = false;
    chat.noText = false;
    chat.latencyMs = undefined;
    change({ text: "", thinking: draft.thinking });
    input.current?.focus();
    let frame = 0;
    let partial: Progress = { text: "" };
    function queueProgress(value: Progress) {
      if (signal.aborted) return;
      partial = value;
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (!signal.aborted && request === chat.turn) {
            request.progress = partial;
            if (book.selected === sessionId) book.update();
          }
        });
    }
    try {
      const { providerId, modelId } = model;
      const body = draftPrompt(draft, skills, preview);
      const path = preview
        ? "/v1/model/preview"
        : await sendPath(apiCall, token, sessionId, !!chat.local, signal);
      if (!preview)
        await follow(signal, queueProgress, sessionId).catch(() => {
          /* Live updates are optional. */
        });
      signal.throwIfAborted();
      request.posted = true;
      const reply = await apiCall(
        preview ? path : path + (independent ? "&" : "?") + "requestId=" + key,
        "POST",
        preview
          ? { providerId, modelId, ...body }
          : {
              ...body,
              ...(independent || selection !== modelKey(model)
                ? { model: { providerId, modelId } }
                : {}),
            }
      );
      if (
        !preview &&
        (reply.thebeSessionId !== sessionId ||
          (reply.requestId !== undefined && reply.requestId !== key))
      )
        throw new Error("Incompatible response");
      chat.local = false;
      if (
        !preview &&
        reply.requestId === key &&
        typeof reply.text === "string" &&
        !reply.text.trim()
      ) {
        chat.noText = !request.stopping;
        chat.latencyMs =
          typeof reply.latencyMs === "number" ? reply.latencyMs : undefined;
        if (request.stopping) setStopped(true);
        return;
      }
      if (typeof reply.text !== "string" || !reply.text.trim())
        throw new Error("No reply received.");
      justReplied.current = !preview && !request.stopping && !queued.current;
      setMessages([
        ...start,
        user,
        { id, role: "assistant", text: reply.text, steps: partial.steps },
      ]);
      if (request.stopping) setStopped(true);
      if (typeof reply.latencyMs === "number") {
        if (preview) setLatency(reply.latencyMs);
        else chat.latencyMs = reply.latencyMs;
      }
      if (!preview) select(modelKey(model));
    } catch (e) {
      if (
        request.stopping ||
        (e instanceof AdminApiError && e.code === "turn_interrupted")
      ) {
        setStopped(true);
      } else {
        setMessages(start);
        if (!signal.aborted) setError(errorMessage(e));
        chat.uncertain =
          !preview &&
          request.posted &&
          !(e instanceof AdminApiError && e.status < 500);
        if (chat.uncertain || hasContent(chat.draft)) chat.failed = draft;
        else chat.draft = draft;
      }
    } finally {
      cancelAnimationFrame(frame);
      controller.abort();
      chat.turn = undefined;
      if (preview) book.update();
      else book.reloadList();
    }
  }
  const reuse = useCallback(
    (value: string) => {
      const draft = chat.draft;
      change({
        ...draft,
        text: draft.text ? draft.text + "\n" + value : value,
      });
      input.current?.focus();
    },
    [change, chat]
  );
  return (
    <>
      {error && (
        <Banner
          type="danger"
          description={
            zh && error === "Session busy"
              ? "会话正在运行，请稍后再试。"
              : t(error)
          }
          onClose={() => setError("")}
        />
      )}
      {chat.noText && (
        <Banner
          type="info"
          onClose={() => {
            chat.noText = false;
            book.update();
          }}
          description={
            zh
              ? "Core 已处理请求，未返回文字。请查看任务或工具执行记录。"
              : "Core handled the request without a text reply. Check the task or tool log."
          }
        />
      )}
      {chat.uncertain && (
        <Banner
          type="warning"
          closeIcon={null}
          description={
            zh
              ? "发送结果未知。请先核对聊天记录，再决定是否重发。"
              : "Delivery unknown. Check history before sending again."
          }
        />
      )}
      {observing && (
        <Banner
          type="info"
          closeIcon={null}
          description={
            zh
              ? "会话正在运行，完成后可继续发送。"
              : "This chat is running. Wait until it finishes to send."
          }
        />
      )}
      {independent && supported === false && (
        <Banner
          type="warning"
          closeIcon={null}
          description={
            zh
              ? "无法确认独立会话支持，已暂停发送。请刷新会话列表。"
              : "Cannot verify chat support. Refresh the conversation list to enable sending."
          }
        />
      )}
      {failed && (
        <Button
          disabled={!!draft.files?.length && !!failed.files?.length}
          onClick={() => {
            chat.failed = undefined;
            chat.uncertain = false;
            change({
              ...draft,
              files: failed.files ?? draft.files,
              text: [failed.text, draft.text].filter(Boolean).join("\n"),
            });
          }}
        >
          {t("Restore failed message")}
        </Button>
      )}
      {historyError && (
        <div className="row-actions">
          <Typography.Text type="danger">{t(historyError)}</Typography.Text>
          <Button icon={<IconRefresh />} onClick={() => refresh((n) => n + 1)}>
            {t("Retry")}
          </Button>
        </div>
      )}
      {!preview && (
        <MainApproval
          api={apiCall}
          sessionId={sessionId}
          updatedAt={updatedAt}
          running={pending || observing}
          waiting={!!progress?.waiting}
        />
      )}
      {!models || loading ? (
        <Spin />
      ) : (
        <>
          <Thread
            avatar={preview ? undefined : identity.avatar}
            viewKey={chat}
            messages={chat.turn?.messages ?? messages}
            conversationLabel={independent ? label : undefined}
            progress={progress}
            preview={preview}
            stopped={stopped}
            stopping={stopping}
            name={
              preview && model
                ? model.displayName || model.modelId
                : identity.name
            }
            reuse={reuse}
          />
          {activeTurn &&
            !activeTurn.stopping &&
            !paused &&
            (observing ||
              (runningKey && activeTurn.requestId === runningKey)) && (
              <TurnControls
                key={activeTurn.turnId}
                api={apiCall}
                id={sessionId}
                turn={activeTurn}
                own={pending}
                draft={draft}
                consume={() => {
                  if (chat.draft === draft)
                    change({ text: "", thinking: draft.thinking });
                  queued.current = true;
                  justReplied.current = false;
                }}
                refresh={() => refresh((n) => n + 1)}
              />
            )}
          {!model ? (
            <div className="chat-model-recovery">
              {pending && !preview ? (
                <Button disabled={stopping} onClick={stop}>
                  {t("Stop generating")}
                </Button>
              ) : !models.length ? (
                <Banner
                  type="info"
                  description={t("Configure a provider to test a model.")}
                  closeIcon={null}
                />
              ) : (
                <>
                  <Typography.Text type="warning">
                    {zh
                      ? "当前会话的模型不可用，请重新选择模型。"
                      : "The chat model is unavailable. Choose a model to continue."}
                  </Typography.Text>
                  <ModelSelect
                    models={models}
                    value=""
                    disabled={blocked}
                    onChange={(key) => {
                      if (draft.thinking)
                        change({ ...draft, thinking: undefined });
                      void switchModel(key);
                    }}
                  />
                </>
              )}
            </div>
          ) : (
            <>
              <Composer
                apiCall={apiCall}
                agentName={identity.name}
                input={input}
                draft={draft}
                change={change}
                preview={preview}
                skills={skills}
                model={model}
                models={models}
                pending={pending}
                stopping={stopping}
                disabled={blocked}
                switchModel={switchModel}
                send={send}
                stop={stop}
                onError={setError}
              />
              <div className="chat-foot chat-muted">
                <span>
                  {independent
                    ? zh
                      ? "独立会话"
                      : "Independent chat"
                    : t(
                        preview
                          ? "Tests run independently, without tools or history."
                          : "Main conversation shared with the App"
                      )}
                </span>
                {preview ? (
                  latency !== undefined && <Tag color="green">{latency} ms</Tag>
                ) : (
                  <SessionStats
                    apiCall={apiCall}
                    sessionId={sessionId}
                    running={pending || observing}
                    latencyMs={chat.latencyMs}
                  />
                )}
                <span>{t("Enter to send · Shift + Enter for a new line")}</span>
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}

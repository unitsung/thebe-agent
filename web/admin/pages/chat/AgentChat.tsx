import {
  useCallback,
  type Dispatch,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Banner,
  Button,
  Modal,
  Spin,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import { IconAIStrokedLevel1, IconHistory } from "@douyinfe/semi-icons";
import { ChatHistory, historyPage, messagesPath } from "./ChatHistory.tsx";
import type {
  RuntimeModel,
  RuntimeModelRef,
} from "../../../../src/agent/runtime/interface.ts";
import { errorMessage } from "../../shared/api.ts";
import type { AdminApi, Skill } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { modelKey } from "../models/model-settings.ts";
import { promptText } from "./chat-input.ts";
import { Composer, type Draft } from "./Composer.tsx";
import { Thread, type Entry } from "./Thread.tsx";
import type { Progress } from "./stream.ts";
import "./chat.css";

type Props = {
  skills: Skill[];
  apiCall: AdminApi;
  updatedAt: Date | null;
  paused: boolean;
  openModels: () => void;
  follow: (
    signal: AbortSignal,
    update: (value: Progress) => void
  ) => Promise<void>;
};
export function AgentChat(props: Props) {
  const { t } = useAdminLocale();
  const [preview, setPreview] = useState(false);
  const [history, showHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mainDraft, changeMain] = useState<Draft>({ text: "" });
  const [testDraft, changeTest] = useState<Draft>({ text: "" });
  return (
    <>
      <div className="chat-bar">
        <div className="chat-modes">
          {[false, true].map((test) => (
            <button
              key={String(test)}
              aria-pressed={preview === test}
              disabled={busy}
              onClick={() => {
                setPreview(test);
                showHistory(false);
              }}
            >
              {t(test ? "Model preview" : "Main conversation")}
            </button>
          ))}
        </div>
        <button
          className="chat-icon"
          aria-label={t("Providers & models")}
          title={t("Providers & models")}
          onClick={props.openModels}
        >
          <IconAIStrokedLevel1 />
          <span>{t("Providers & models")}</span>
        </button>
        <button
          className="chat-icon"
          aria-label={t("Chat history")}
          aria-pressed={history}
          title={t("Chat history")}
          onClick={() => showHistory(!history)}
        >
          <IconHistory />
          <span>{t("Chat history")}</span>
        </button>
      </div>
      <div className="chat-workspace">
        <div className="main-chat">
          <Conversation
            key={preview ? "test" : "main"}
            {...props}
            preview={preview}
            setBusy={setBusy}
            draft={preview ? testDraft : mainDraft}
            change={preview ? changeTest : changeMain}
          />
        </div>
        {history && (
          <ChatHistory
            apiCall={props.apiCall}
            close={() => showHistory(false)}
          />
        )}
      </div>
    </>
  );
}

function Conversation({
  skills,
  apiCall,
  updatedAt,
  paused,
  preview,
  setBusy,
  follow,
  draft,
  change,
}: Props & {
  preview: boolean;
  setBusy: (busy: boolean) => void;
  draft: Draft;
  change: Dispatch<SetStateAction<Draft>>;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [progress, setProgress] = useState<Progress>();
  const [decision, setDecision] = useState<string>();
  const [decisionError, setDecisionError] = useState("");
  const [connection, setConnection] = useState<{
    id: string;
    name: string;
    url: string;
  }>();
  const waiting = progress?.waiting;
  const inFlight = !!progress;
  useEffect(() => {
    if (preview || decision) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function check() {
      try {
        const data = await apiCall("/v1/permissions");
        if (stopped || !Array.isArray(data.permissions)) return;
        const p = data.permissions.find(
          (item) =>
            item?.toolName === "mcp_connect" && item.sessionId === "thebe-main"
        );
        const next =
          p &&
          typeof p.id === "string" &&
          typeof p.input?.name === "string" &&
          typeof p.input?.url === "string"
            ? { id: p.id, name: p.input.name, url: p.input.url }
            : undefined;
        setConnection(next);
      } catch {
        // Keep the last request visible while the server is unreachable.
      } finally {
        if (!stopped && (inFlight || connection?.id))
          timer = setTimeout(check, 3000);
      }
    }
    void check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [
    apiCall,
    preview,
    decision,
    waiting,
    inFlight,
    connection?.id,
    updatedAt,
  ]);
  async function decide(response: "allow" | "deny") {
    if (!connection || decision || preview) return;
    const { id } = connection;
    setDecision(id);
    setDecisionError("");
    try {
      await apiCall(
        "/v1/session/thebe-main/permission/" + encodeURIComponent(id),
        "POST",
        { response, remember: false, rememberScope: "request" }
      );
      setConnection(undefined);
    } catch (reason) {
      setDecisionError(errorMessage(reason));
    } finally {
      setDecision(undefined);
    }
  }
  const [stopped, setStopped] = useState(false);
  const [stopping, setStopping] = useState(false);

  const [failed, setFailed] = useState<Draft>();
  const activeTurn = useRef<{
    controller: AbortController;
    posted: boolean;
    stopping: boolean;
  } | null>(null);
  useEffect(() => () => activeTurn.current?.controller.abort(), []);
  const pending = !!progress;
  const { t } = useAdminLocale();
  const [switching, setSwitching] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [loading, setLoading] = useState(!preview);
  const [retry, refresh] = useState(0);
  const turn = useRef(0);
  const [models, setModels] = useState<RuntimeModel[]>();
  const [selection, select] = useState("");
  const [messages, setMessages] = useState<Entry[]>([]);
  const [error, setError] = useState("");
  const [latency, setLatency] = useState<number>();

  const model =
    models?.find((item) => modelKey(item) === selection) ?? models?.[0];
  useEffect(() => {
    if (preview || activeTurn.current) return;
    let active = true;
    setStopped(false);
    setHistoryError("");
    setLoading(true);
    void historyPage(apiCall)
      .then((page) => {
        if (active) setMessages(page.messages);
      })
      .catch((reason) => {
        if (active) setHistoryError(errorMessage(reason));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [apiCall, updatedAt, preview, retry]);
  useEffect(() => {
    let active = true;
    if (activeTurn.current) return;
    setError("");
    void Promise.all([apiCall("/v1/model"), apiCall("/v1/main-session/model")])
      .then(([res, main]) => {
        if (!active) return;
        const models = res.models as RuntimeModel[];
        setModels(models);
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
  }, [apiCall, updatedAt, preview]);
  async function switchModel(key: string) {
    if (preview) {
      select(key);
      setMessages([]);
      setLatency(undefined);
      setStopped(false);
      return;
    }
    const next = models?.find((item) => modelKey(item) === key);
    if (!next || paused || switching || activeTurn.current) return;
    setSwitching(true);
    setBusy(true);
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
      setBusy(false);
    }
  }

  async function stop() {
    const turn = activeTurn.current;
    if (!turn || preview || stopping) return;
    if (!turn.posted) {
      turn.controller.abort();
      return;
    }
    turn.stopping = true;
    setStopping(true);
    try {
      await apiCall("/v1/main-session/interrupt", "POST", {});
      turn.controller.abort();
    } catch (e) {
      turn.stopping = false;
      setError(errorMessage(e));
    } finally {
      setStopping(false);
    }
  }
  function restoreDraft() {
    if (!input.current) return;
    if (!input.current.value) change(draft);
    else setFailed(draft);
  }
  async function send() {
    if (
      !draft.text.trim() ||
      paused ||
      loading ||
      switching ||
      stopping ||
      activeTurn.current ||
      !model
    )
      return;
    const text = promptText(draft.text, preview ? [] : skills, draft.file);
    if (preview && new TextEncoder().encode(text).length > 24576) {
      setError("Preview is limited to 24 KB.");
      return;
    }
    setError("");
    setLatency(undefined);
    setDecisionError("");
    setStopped(false);
    const controller = new AbortController();
    const request = { controller, posted: false, stopping: false };
    activeTurn.current = request;
    const { signal } = controller;
    change({ text: "" });
    input.current?.focus();
    setBusy(true);
    setProgress({ text: "" });
    const id = "web-" + ++turn.current;
    const user: Entry = {
      id: id + "-user",
      role: "user",
      text: draft.text + (draft.file ? "\n📎 " + draft.file.name : ""),
    };
    const start = preview ? [] : messages;
    setMessages([...start, user]);
    let frame = 0;
    let partial: Progress;
    function queueProgress(value: Progress) {
      if (signal.aborted) return;
      partial = value;
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (!signal.aborted) setProgress(partial);
        });
    }
    try {
      const { providerId, modelId } = model;
      if (!preview)
        await follow(signal, queueProgress).catch(() => {
          /* Live updates are optional. */
        });
      if (signal.aborted) {
        setMessages(start);
        restoreDraft();
        return;
      }
      request.posted = true;
      const reply = preview
        ? await apiCall("/v1/model/preview", "POST", {
            providerId,
            modelId,
            text,
          })
        : await apiCall(messagesPath, "POST", {
            text,
            ...(selection !== modelKey(model)
              ? { model: { providerId, modelId } }
              : {}),
          });
      if (typeof reply.text !== "string" || !reply.text.trim())
        throw new Error("No reply received.");
      setMessages([
        ...start,
        user,
        { id, role: "assistant", text: reply.text },
      ]);
      if (request.stopping) setStopped(true);
      if (typeof reply.latencyMs === "number") setLatency(reply.latencyMs);
      if (!preview) select(modelKey(model));
    } catch (e) {
      if (request.stopping) {
        setStopped(true);
      } else {
        setMessages(start);
        setError(errorMessage(e));
        restoreDraft();
      }
    } finally {
      cancelAnimationFrame(frame);
      controller.abort();
      activeTurn.current = null;
      setProgress(undefined);
      setBusy(false);
    }
  }
  const reuse = useCallback(
    (value: string) => {
      change((draft) => ({
        ...draft,
        text: draft.text ? draft.text + "\n" + value : value,
      }));
      input.current?.focus();
    },
    [change]
  );
  return (
    <>
      {error && (
        <Banner
          type="danger"
          description={t(error)}
          onClose={() => setError("")}
        />
      )}
      {failed && (
        <Button
          disabled={!!draft.file && !!failed.file}
          onClick={() => {
            change({
              file: failed.file ?? draft.file,
              text: [failed.text, draft.text].filter(Boolean).join("\n"),
            });
            setFailed(undefined);
          }}
        >
          {t("Restore failed message")}
        </Button>
      )}
      {historyError && (
        <div className="row-actions">
          <Typography.Text type="danger">{t(historyError)}</Typography.Text>
          <Button onClick={() => refresh((n) => n + 1)}>{t("Retry")}</Button>
        </div>
      )}
      {!models || loading ? (
        <Spin />
      ) : !model ? (
        <Banner
          type="info"
          description={t("Configure a provider to test a model.")}
          closeIcon={null}
        />
      ) : (
        <>
          {connection && !preview && (
            <Modal
              title={t("Connect this MCP service?")}
              visible
              maskClosable={false}
              closable={false}
              okText={t("Approve connection")}
              cancelText={t("Decline")}
              confirmLoading={!!decision}
              cancelButtonProps={{ disabled: !!decision }}
              onOk={() => void decide("allow")}
              onCancel={() => void decide("deny")}
            >
              <p>
                <strong>{connection.name}</strong>
              </p>
              <p style={{ overflowWrap: "anywhere" }}>
                <code>{connection.url}</code>
              </p>
              <p>
                {t(
                  "Core will save this server and check its tools. New Code Mode sessions can use it. This approval does not grant automatic access to its tools."
                )}
              </p>
              {decisionError && (
                <Banner
                  type="danger"
                  description={decisionError}
                  closeIcon={null}
                />
              )}
            </Modal>
          )}
          <Thread
            messages={messages}
            progress={progress}
            preview={preview}
            stopped={stopped}
            stopping={stopping}
            name={preview ? model.displayName || model.modelId : "Thebe Agent"}
            reuse={reuse}
          />
          <Composer
            input={input}
            draft={draft}
            change={change}
            preview={preview}
            skills={skills}
            model={model}
            models={models}
            pending={pending}
            stopping={stopping}
            disabled={paused || switching || stopping}
            switchModel={switchModel}
            send={send}
            stop={stop}
            onError={setError}
          />
          <div className="chat-foot chat-muted">
            <span>
              {t(
                preview
                  ? "Tests run independently, without tools or history."
                  : "Main conversation shared with the App"
              )}
            </span>
            {latency !== undefined && <Tag color="green">{latency} ms</Tag>}
            <span>{t("Enter to send · Shift + Enter for a new line")}</span>
          </div>
        </>
      )}
    </>
  );
}

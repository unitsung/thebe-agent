import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Button, TextArea } from "@douyinfe/semi-ui-19";
import { ModelSelect } from "../models/ModelSelect.tsx";
import {
  IconArrowUp,
  IconAt,
  IconPaperclip,
  IconPuzzle,
  IconStop,
} from "@douyinfe/semi-icons";
import {
  MAX_PROMPT_FILES,
  type RuntimeModel,
} from "../../../../src/agent/runtime/interface.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { Skill, AdminApi } from "../../shared/types.ts";
import { ReferencePicker } from "./compose/ReferencePicker.tsx";
import { insertReference } from "./compose/references.ts";
import { modelKey } from "../models/model-settings.ts";
import {
  type Draft,
  draftIssue,
  fileAccept,
  hasContent,
  inputIssues,
  matchingSkills,
  readAttachment,
  uploadAccept,
} from "./chat-input.ts";
import {
  Attachments,
  ThinkingSelect,
  useInputMessage,
} from "./compose/Controls.tsx";
import "./compose/compose.css";

export type { Draft };
type Props = {
  apiCall: AdminApi;
  agentName: string;
  input: RefObject<HTMLTextAreaElement | null>;
  draft: Draft;
  change: (draft: Draft) => void;
  preview: boolean;
  skills: Skill[];
  models: RuntimeModel[];
  model: RuntimeModel;
  switchModel: (key: string) => void;
  pending: boolean;
  stopping: boolean;
  disabled: boolean;
  send: () => void;
  stop: () => void;
  onError: (message: string) => void;
};

export function Composer({
  apiCall,
  agentName,
  input,
  draft,
  change,
  preview,
  skills,
  model,
  models,
  switchModel,
  pending,
  stopping,
  disabled,
  send,
  stop,
  onError,
}: Props) {
  const { t, language } = useAdminLocale();
  const zh = language === "zh-CN";
  const message = useInputMessage();
  const { text, files = [] } = draft;
  const latest = useRef(draft);
  useLayoutEffect(() => {
    latest.current = draft;
  }, [draft]);
  const picker = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [active, setActive] = useState(0);
  const [dismissed, dismiss] = useState(false);
  const [browsing, browse] = useState(false);
  const [reference, referenceAt] = useState<number>();
  const slash = /^\/\S*$/.test(text);
  const matches =
    !preview && !dismissed && (browsing || slash)
      ? matchingSkills(skills, slash ? text.slice(1) : "")
      : [];
  const issue = draftIssue(draft, skills, preview, model);
  const busy = pending || reading || disabled;
  const canSend = !busy && !issue && hasContent(draft);
  function choose(skill: Skill) {
    change({ ...draft, text: "/" + skill.name + " " + (slash ? "" : text) });
    browse(false);
    input.current?.focus();
  }
  async function attach(chosen: File[]) {
    const area = input.current;
    if (busy || !chosen.length || !area) return;
    if (chosen.length + files.length > MAX_PROMPT_FILES) {
      onError(message(inputIssues.count));
      return;
    }
    setReading(true);
    onError("");
    try {
      const added = await Promise.all(
        chosen.map((file) => readAttachment(file, preview))
      );
      if (input.current !== area) return;
      const current = latest.current;
      const next = [...(current.files ?? []), ...added];
      if (next.length > MAX_PROMPT_FILES) throw new Error(inputIssues.count);
      change({ ...current, files: next });
    } catch (e) {
      if (input.current === area)
        onError(
          message(
            e instanceof Error && !(e instanceof DOMException)
              ? e.message
              : inputIssues.read
          )
        );
    } finally {
      if (input.current === area) setReading(false);
    }
  }
  const attachLabel = preview
    ? zh
      ? "附加文本文件"
      : "Attach text files"
    : zh
      ? "附加图片或文本文件"
      : "Attach images or text files";
  const placeholder =
    !preview && agentName !== "Thebe Agent"
      ? zh
        ? "给 " + agentName + " 发消息"
        : "Message " + agentName
      : t(preview ? "Enter a test prompt" : "Message Thebe Agent");
  return (
    <div
      className="chat-composer"
      data-dragging={dragging}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = busy ? "none" : "copy";
        setDragging(!busy);
      }}
      onDragLeave={(e) => {
        if (!(
          e.relatedTarget instanceof Node &&
          e.currentTarget.contains(e.relatedTarget)
        ))
          setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void attach(Array.from(e.dataTransfer.files));
      }}
    >
      {!!matches.length && (
        <div
          className="chat-skills"
          id={listId}
          role="listbox"
          aria-label={t("Skills")}
        >
          {matches.map((s, i) => (
            <Button
              key={s.name}
              id={listId + "-" + i}
              type="tertiary"
              theme="borderless"
              role="option"
              tabIndex={-1}
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(s)}
            >
              <strong>/{s.name}</strong> {s.description}
            </Button>
          ))}
        </div>
      )}
      {!!files.length && (
        <Attachments
          files={files}
          remove={(i) =>
            change({
              ...draft,
              files:
                files.length === 1
                  ? undefined
                  : files.filter((_, j) => j !== i),
            })
          }
        />
      )}
      {issue && (
        <div className="compose-notice compose-error" role="alert">
          {message(issue)}
        </div>
      )}
      {reading && (
        <div className="compose-notice chat-muted" role="status">
          {zh ? "正在读取附件…" : "Reading attachments…"}
        </div>
      )}
      <TextArea
        borderless
        autosize={{ minRows: 1, maxRows: 7 }}
        aria-label={placeholder}
        aria-controls={matches.length ? listId : undefined}
        aria-activedescendant={
          matches.length ? listId + "-" + active : undefined
        }
        aria-autocomplete="list"
        placeholder={placeholder}
        rows={1}
        onBlur={() => {
          dismiss(true);
          browse(false);
        }}
        onPaste={(e) => {
          if (!e.clipboardData.files.length) return;
          e.preventDefault();
          void attach(Array.from(e.clipboardData.files));
        }}
        ref={input}
        value={text}
        onChange={(value) => {
          change({ ...draft, text: value });
          setActive(0);
          browse(false);
          dismiss(false);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          const position = e.currentTarget.selectionStart;
          if (
            !preview &&
            !busy &&
            e.key === "@" &&
            position === e.currentTarget.selectionEnd &&
            (!position || /\s/.test(text[position - 1]!))
          ) {
            e.preventDefault();
            change({
              ...draft,
              text: text.slice(0, position) + "@" + text.slice(position),
            });
            referenceAt(position + 1);
            return;
          }
          if (matches.length) {
            if (e.key === "Escape") {
              dismiss(true);
              browse(false);
              return;
            }
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const next =
                (active + (e.key === "ArrowDown" ? 1 : -1) + matches.length) %
                matches.length;
              setActive(next);
              document
                .getElementById(listId + "-" + next)
                ?.scrollIntoView({ block: "nearest" });
              return;
            }
            if (
              (e.key === "Enter" || e.key === "Tab") &&
              !e.shiftKey &&
              matches[active]
            ) {
              e.preventDefault();
              choose(matches[active]);
              return;
            }
          }
          if (e.key === "Enter" && !e.shiftKey) {
            if (
              !e.ctrlKey &&
              !e.metaKey &&
              window.matchMedia("(pointer: coarse)").matches
            )
              return;
            e.preventDefault();
            if (canSend) send();
          }
        }}
      />
      <div className="chat-tools">
        <input
          ref={picker}
          hidden
          type="file"
          multiple
          accept={preview ? fileAccept : uploadAccept}
          onChange={(e) => {
            const chosen = Array.from(e.target.files ?? []);
            e.target.value = "";
            void attach(chosen);
          }}
        />
        <Button
          theme="borderless"
          type="tertiary"
          icon={<IconPaperclip size="large" />}
          className="chat-icon"
          title={attachLabel}
          aria-label={attachLabel}
          disabled={busy || files.length >= MAX_PROMPT_FILES}
          onClick={() => picker.current?.click()}
        />
        {!preview && skills.some((skill) => skill.enabled) && (
          <Button
            theme="borderless"
            type="tertiary"
            icon={<IconPuzzle size="large" />}
            className="chat-icon"
            aria-label={t("Skills")}
            title={t("Skills") + " (/)"}
            aria-expanded={!!matches.length}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setActive(0);
              dismiss(!!matches.length);
              browse(!matches.length);
              input.current?.focus();
            }}
          />
        )}
        {!preview && (
          <Button
            theme="borderless"
            type="tertiary"
            icon={<IconAt size="large" />}
            className="chat-icon"
            aria-label={zh ? "引用资源" : "Reference a resource"}
            title={zh ? "引用资源 (@)" : "Reference a resource (@)"}
            disabled={busy}
            onClick={() =>
              referenceAt(input.current?.selectionStart ?? text.length)
            }
          />
        )}
        {!preview && reference !== undefined && (
          <ReferencePicker
            api={apiCall}
            close={() => referenceAt(undefined)}
            choose={(kind, id) => {
              referenceAt(undefined);
              if (busy) return;
              const result = insertReference(text, reference, kind, id);
              change({ ...draft, text: result.text });
              requestAnimationFrame(() => {
                input.current?.focus();
                input.current?.setSelectionRange(result.cursor, result.cursor);
              });
            }}
          />
        )}
        <ModelSelect
          className="chat-model"
          models={models}
          disabled={busy}
          value={modelKey(model)}
          onChange={(key) => {
            if (draft.thinking && key !== modelKey(model))
              change({ ...draft, thinking: undefined });
            switchModel(key);
          }}
        />
        {!preview && (model.supportsThinking || draft.thinking) && (
          <ThinkingSelect
            draft={draft}
            change={change}
            disabled={busy}
            supportsThinking={!!model.supportsThinking}
          />
        )}
        {pending && !preview ? (
          <Button
            theme="solid"
            icon={<IconStop size="large" />}
            className="chat-icon chat-submit"
            disabled={stopping}
            aria-label={t("Stop generating")}
            title={t("Stop generating")}
            onClick={stop}
          />
        ) : (
          <Button
            theme="solid"
            icon={<IconArrowUp size="large" />}
            className="chat-icon chat-submit"
            disabled={!canSend}
            aria-label={t("Send")}
            title={t("Send")}
            onClick={send}
          />
        )}
      </div>
    </div>
  );
}

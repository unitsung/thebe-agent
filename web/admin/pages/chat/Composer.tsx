import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Select, Tag, Typography } from "@douyinfe/semi-ui-19";
import { IconArrowUp, IconPaperclip, IconStop } from "@douyinfe/semi-icons";
import type { RuntimeModel } from "../../../../src/agent/runtime/interface.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { Skill } from "../../shared/types.ts";
import { modelKey } from "../models/model-settings.ts";
import { fileAccept, readDiagnosticFile } from "./chat-input.ts";
import { errorMessage } from "../../shared/api.ts";

export type Draft = {
  text: string;
  file?: Awaited<ReturnType<typeof readDiagnosticFile>>;
};
type Props = {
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
  const { t } = useAdminLocale();
  const { text, file } = draft;
  const picker = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [active, setActive] = useState(0);
  const [dismissed, dismiss] = useState(false);
  const matches =
    !preview && !dismissed && /^\/\S*$/.test(text)
      ? skills
          .filter(
            (s) =>
              s.enabled &&
              s.name.toLowerCase().includes(text.slice(1).toLowerCase())
          )
          .slice(0, 8)
      : [];
  const options = useMemo(
    () =>
      models.map((m) => ({
        value: modelKey(m),
        label: m.providerId + " / " + (m.displayName || m.modelId),
      })),
    [models]
  );
  const canSend = !pending && !reading && !disabled && !!text.trim();
  useLayoutEffect(() => {
    const area = input.current!;
    area.style.height = "auto";
    area.style.height = area.scrollHeight + "px";
  }, [text, input]);
  function choose(skill: Skill) {
    change({ ...draft, text: "/" + skill.name + " " });
    input.current?.focus();
  }
  async function attach(chosen: File) {
    setReading(true);
    onError("");
    try {
      const file = await readDiagnosticFile(chosen);
      change({ text: input.current?.value ?? text, file });
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setReading(false);
    }
  }
  const placeholder = t(
    preview ? "Enter a test prompt" : "Message Thebe Agent"
  );
  return (
    <div className="chat-composer">
      {!!matches.length && (
        <div className="chat-skills" role="listbox" aria-label={t("Skills")}>
          {matches.map((s, i) => (
            <button
              key={s.name}
              type="button"
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(s)}
            >
              <strong>/{s.name}</strong> {s.description}
            </button>
          ))}
        </div>
      )}
      {file && (
        <div className="chat-attachment">
          <Tag closable={!reading} onClose={() => change({ text })}>
            {file.name}
          </Tag>
          <Typography.Text type="warning">
            {t(
              "Sending shares this file with the model provider. Remove secrets first."
            )}
          </Typography.Text>
        </div>
      )}
      <textarea
        aria-label={placeholder}
        placeholder={placeholder}
        rows={1}
        onBlur={() => dismiss(true)}
        ref={input}
        value={text}
        onChange={(e) => {
          change({ ...draft, text: e.target.value });
          setActive(0);
          dismiss(false);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (matches.length) {
            if (e.key === "Escape") {
              dismiss(true);
              return;
            }
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const next =
                (active + (e.key === "ArrowDown" ? 1 : -1) + matches.length) %
                matches.length;
              setActive(next);
              e.currentTarget.parentElement
                ?.querySelectorAll('[role="option"]')
                [next]?.scrollIntoView({ block: "nearest" });
              return;
            }
            if (e.key === "Enter" && !e.shiftKey && matches[active]) {
              e.preventDefault();
              choose(matches[active]);
              return;
            }
          }
          if (e.key === "Enter" && !e.shiftKey) {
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
          accept={fileAccept}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void attach(file);
          }}
        />
        <button
          className="chat-icon"
          title={t("Attach log")}
          aria-label={t("Attach log")}
          disabled={disabled || pending || reading}
          onClick={() => picker.current?.click()}
        >
          <IconPaperclip size="large" />
        </button>
        <Select
          className="chat-model"
          aria-label={t("Model")}
          filter
          disabled={disabled || pending}
          value={modelKey(model)}
          optionList={options}
          onChange={(v) => switchModel(String(v))}
        />
        {pending && !preview ? (
          <button
            className="chat-icon chat-submit"
            disabled={stopping}
            aria-label={t("Stop generating")}
            title={t("Stop generating")}
            onClick={stop}
          >
            <IconStop size="large" />
          </button>
        ) : (
          <button
            className="chat-icon chat-submit"
            disabled={!canSend}
            aria-label={t("Send")}
            title={t("Send")}
            onClick={send}
          >
            <IconArrowUp size="large" />
          </button>
        )}
      </div>
    </div>
  );
}

import clsx from "clsx";
import { memo, useRef } from "react";
import {
  IconPaperclipOutline16,
  IconSendOutline16,
  IconStopFill16,
  IconThinkOutline14,
} from "../base/icons.tsx";
import { useIsMobile } from "../base/viewport.ts";
import { Select } from "../../semi/index.ts";
import { useI18n } from "../../i18n/index.ts";
import { FILE_ACCEPT, type DraftAttachment } from "./attachments.ts";
import { DraftAttachments } from "./DraftAttachments.tsx";
import { useVoiceInput } from "./useVoiceInput.ts";
import { VoiceButton } from "./VoiceButton.tsx";
import styles from "./ChatInput.module.css";

export interface ModelOption {
  providerId: string;
  modelId: string;
  displayName?: string;
  supportsThinking?: boolean;
  available?: boolean;
}

export const encodeModelKey = (model: {
  providerId: string;
  modelId: string;
}) => `${model.providerId}\0${model.modelId}`;

export const decodeModelKey = (
  key: string
): { providerId: string; modelId: string } | undefined => {
  if (!key) return undefined;
  const separator = key.indexOf("\0");
  if (separator <= 0 || separator === key.length - 1) return undefined;
  return {
    providerId: key.slice(0, separator),
    modelId: key.slice(separator + 1),
  };
};

export const ChatInput = memo(function ChatInput({
  value,
  onChange,
  onSend,
  onStop,
  streaming,
  stopping,
  disabled,
  variant = "session",
  thinkingEnabled = false,
  onToggleThinking,
  models = [],
  selectedModelKey = "",
  onSelectModel,
  controlsDisabled = false,
  attachments = [],
  onAddFiles,
  onRemoveAttachment,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  streaming: boolean;
  stopping: boolean;
  disabled: boolean;
  variant?: "home" | "session";
  thinkingEnabled?: boolean;
  onToggleThinking?: () => void;
  models?: ModelOption[];
  selectedModelKey?: string;
  onSelectModel?: (key: string) => void;
  controlsDisabled?: boolean;
  attachments?: DraftAttachment[];
  onAddFiles?: (files: File[]) => void;
  onRemoveAttachment?: (id: string) => void;
}) {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const valueRef = useRef(value);
  valueRef.current = value;

  const voice = useVoiceInput((transcript) => {
    const textarea = textareaRef.current;
    const current = valueRef.current;
    const start = textarea?.selectionStart ?? current.length;
    const end = textarea?.selectionEnd ?? current.length;
    onChange(current.slice(0, start) + transcript + current.slice(end));
    requestAnimationFrame(() => {
      textarea?.focus({ preventScroll: true });
      textarea?.setSelectionRange(
        start + transcript.length,
        start + transcript.length
      );
    });
  });

  const canSend =
    !disabled &&
    !streaming &&
    voice.status === "idle" &&
    (value.trim().length > 0 || attachments.length > 0);
  const availableModels = models.filter((model) => model.available !== false);
  const defaultModelValue = "__default__";
  const modelOptions = [
    { value: defaultModelValue, label: t("默认模型") },
    ...availableModels.map((model) => ({
      value: encodeModelKey(model),
      label: `${model.providerId} / ${model.displayName || model.modelId}`,
    })),
  ];

  const submit = () => {
    if (!canSend) {
      return;
    }
    onSend();
    if (isMobile) {
      textareaRef.current?.blur();
    } else {
      textareaRef.current?.focus({ preventScroll: true });
    }
  };

  return (
    <div
      className={clsx(
        styles.wrapper,
        variant === "home" ? styles.home : styles.session
      )}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          textareaRef.current?.focus({ preventScroll: true });
        }
      }}
    >
      {onRemoveAttachment ? (
        <DraftAttachments items={attachments} onRemove={onRemoveAttachment} />
      ) : null}
      <div className={styles.textareaWrapper}>
        <textarea
          ref={textareaRef}
          className={styles.textarea}
          aria-label={t("消息草稿")}
          placeholder={t("问问 Thebe…")}
          rows={2}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onMouseDown={(event) => {
            if (
              isMobile &&
              event.button === 0 &&
              document.activeElement !== event.currentTarget
            ) {
              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
            }
          }}
          onKeyDown={(event) => {
            if (
              event.key !== "Enter" ||
              event.shiftKey ||
              event.nativeEvent.isComposing ||
              event.keyCode === 229
            ) {
              return;
            }
            event.preventDefault();
            submit();
          }}
          onPaste={(event) => {
            if (!onAddFiles || disabled) return;
            const files = Array.from(event.clipboardData?.files ?? []);
            if (files.length > 0) {
              event.preventDefault();
              onAddFiles(files);
            }
          }}
        />
        <div className={styles.mirror} aria-hidden="true">
          {`${value}\n`}
        </div>
      </div>
      <div className={styles.functionRow}>
        <div className={styles.toggles}>
          <button
            type="button"
            className={clsx(styles.toggle, thinkingEnabled && styles.selected)}
            aria-pressed={thinkingEnabled}
            disabled={controlsDisabled || !onToggleThinking}
            title={
              onToggleThinking ? undefined : t("当前运行时无法调整推理级别")
            }
            onClick={onToggleThinking}
          >
            <IconThinkOutline14 />
            <span className={styles.toggleLabel}>{t("深度思考")}</span>
          </button>
          <Select
            className={styles.modelSelect}
            borderless
            size="small"
            aria-label={t("选择模型")}
            value={selectedModelKey || defaultModelValue}
            disabled={controlsDisabled}
            optionList={modelOptions}
            showArrow
            ellipsisTrigger
            dropdownMatchSelectWidth={false}
            dropdownClassName={styles.modelDropdown}
            onChange={(value) =>
              onSelectModel?.(
                value === defaultModelValue || value == null
                  ? ""
                  : String(value)
              )
            }
          />
        </div>
        <div className={styles.right}>
          <VoiceButton
            status={voice.status}
            disabled={!voice.available || disabled}
            unavailableReason={voice.unavailableReason}
            seconds={voice.seconds}
            onClick={voice.toggle}
          />
          {onAddFiles ? (
            <>
              <button
                type="button"
                className={styles.toolButton}
                aria-label={t("上传文件")}
                title={t("上传文件（图片、文本、代码、JSON）")}
                disabled={disabled || streaming}
                onClick={() => fileInputRef.current?.click()}
              >
                <IconPaperclipOutline16 />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                accept={FILE_ACCEPT}
                aria-label={t("选择附件")}
                onChange={(event) => {
                  const files = Array.from(event.target.files ?? []);
                  if (files.length > 0) {
                    onAddFiles(files);
                  }
                  event.target.value = "";
                }}
              />
            </>
          ) : null}
          {streaming ? (
            <button
              type="button"
              className={clsx(styles.sendButton, stopping && styles.disabled)}
              aria-label={t("停止回复")}
              disabled={stopping}
              onClick={onStop}
            >
              <IconStopFill16 />
            </button>
          ) : (
            <button
              type="button"
              className={clsx(styles.sendButton, !canSend && styles.disabled)}
              aria-label={t("发送")}
              disabled={!canSend}
              onClick={submit}
            >
              <IconSendOutline16 />
            </button>
          )}
        </div>
      </div>
    </div>
  );
});

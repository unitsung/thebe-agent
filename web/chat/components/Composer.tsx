import {
  AttachmentPrimitive,
  AuiIf,
  ComposerPrimitive,
  QueueItemPrimitive,
  useAui,
  useAuiState,
  WebSpeechDictationAdapter,
  type TriggerItem,
} from "@assistant-ui/react";
import clsx from "clsx";
import {
  ArrowUp,
  Bolt,
  ChevronRight,
  FileText,
  Mic,
  Paperclip,
  Quote,
  Square,
  X,
} from "lucide-react";
import { memo, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useI18n } from "../../i18n/index.ts";
import { Select } from "../../semi/index.ts";
import styles from "./Composer.module.css";

export interface SlashCommandItem {
  name: string;
  description: string;
  run: () => void;
}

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

const subscribeNoop = () => () => {};

function ComposerAttachmentItem() {
  const { t } = useI18n();
  const attachment = useAuiState((s) => s.attachment);
  const imgPart = attachment.content?.find(
    (part): part is { type: "image"; image: string } =>
      part.type === "image" && typeof part.image === "string"
  );

  return (
    <AttachmentPrimitive.Root className={styles.attachItem}>
      {imgPart ? (
        <img
          src={imgPart.image}
          alt={attachment.name}
          className={styles.attachThumb}
        />
      ) : (
        <span className={styles.attachChip}>
          <FileText size={13} />
          <span className={styles.attachName}>
            <AttachmentPrimitive.Name />
          </span>
        </span>
      )}
      <AttachmentPrimitive.Remove
        className={styles.attachRemove}
        aria-label={t("移除附件")}
      >
        <X size={11} />
      </AttachmentPrimitive.Remove>
    </AttachmentPrimitive.Root>
  );
}

function QueuedMessageChip() {
  const { t } = useI18n();
  return (
    <div className={styles.queueChip}>
      <QueueItemPrimitive.Text className={styles.queueText} />
      <QueueItemPrimitive.Steer
        className={styles.queueAction}
        aria-label={t("立即处理这条排队消息")}
        title={t("立即处理")}
      >
        <ChevronRight size={12} />
      </QueueItemPrimitive.Steer>
      <QueueItemPrimitive.Remove
        className={styles.queueAction}
        aria-label={t("移除排队消息")}
        title={t("移除")}
      >
        <X size={11} />
      </QueueItemPrimitive.Remove>
    </div>
  );
}

/**
 * Slash commands ride on assistant-ui's trigger popover: with no categories
 * and a `search` adapter, typing `/` renders the full command list and later
 * characters filter it.
 */
function SlashCommandPopover({ commands }: { commands: SlashCommandItem[] }) {
  const { t } = useI18n();
  const commandsRef = useRef(commands);
  commandsRef.current = commands;

  const adapter = useMemo(
    () => ({
      categories: () => [],
      categoryItems: () => [],
      search: (query: string): readonly TriggerItem[] => {
        const q = query.trim().toLowerCase();
        return commandsRef.current
          .filter(
            (cmd) =>
              !q ||
              cmd.name.toLowerCase().includes(q) ||
              cmd.description.toLowerCase().includes(q)
          )
          .map((cmd) => ({
            id: cmd.name,
            type: "command",
            label: `/${cmd.name}`,
            description: cmd.description,
          }));
      },
    }),
    []
  );

  const aui = useAui();

  return (
    <ComposerPrimitive.TriggerPopover
      char="/"
      adapter={adapter}
      className={styles.slashMenu}
      aria-label={t("快捷指令")}
    >
      <ComposerPrimitive.TriggerPopover.Action
        removeOnExecute
        onExecute={(item) => {
          const command = commandsRef.current.find(
            (cmd) => cmd.name === item.id
          );
          if (!command) return;
          aui.composer.setText("");
          command.run();
        }}
      />
      <ComposerPrimitive.TriggerPopoverItems>
        {(items) =>
          items.map((item) => (
            <ComposerPrimitive.TriggerPopoverItem
              key={item.id}
              item={item}
              className={styles.slashItem}
            >
              <span className={styles.slashName}>{item.label}</span>
              {item.description ? (
                <span className={styles.slashDesc}>{item.description}</span>
              ) : null}
            </ComposerPrimitive.TriggerPopoverItem>
          ))
        }
      </ComposerPrimitive.TriggerPopoverItems>
    </ComposerPrimitive.TriggerPopover>
  );
}

export const Composer = memo(function Composer({
  draftSyncKey,
  initialDraft = "",
  onDraftChange,
  reuseRequest,
  streaming,
  stopping,
  disabled,
  thinkingEnabled = false,
  onToggleThinking,
  models = [],
  selectedModelKey = "",
  onSelectModel,
  controlsDisabled = false,
  slashCommands,
}: {
  draftSyncKey: string;
  initialDraft?: string;
  onDraftChange: (value: string) => void;
  reuseRequest?: { seq: number; text: string } | null;
  streaming: boolean;
  stopping: boolean;
  disabled: boolean;
  thinkingEnabled?: boolean;
  onToggleThinking?: () => void;
  models?: ModelOption[];
  selectedModelKey?: string;
  onSelectModel?: (key: string) => void;
  controlsDisabled?: boolean;
  slashCommands?: SlashCommandItem[];
}) {
  const { t } = useI18n();
  const aui = useAui();
  const composerText = useAuiState((s) => s.composer.text);
  const hasAttachments = useAuiState((s) => s.composer.attachments.length > 0);
  const hasQuote = useAuiState((s) => s.composer.quote != null);
  const hasQueue = useAuiState((s) => s.composer.queue.length > 0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const syncedKeyRef = useRef<string | null>(null);
  const initialDraftRef = useRef(initialDraft);
  initialDraftRef.current = initialDraft;
  const appliedReuseSeqRef = useRef<number>(0);

  const dictationSupported = useSyncExternalStore(
    subscribeNoop,
    WebSpeechDictationAdapter.isSupported,
    () => false
  );

  // Restore saved draft when switching conversations.
  useEffect(() => {
    if (syncedKeyRef.current === draftSyncKey) return;
    syncedKeyRef.current = draftSyncKey;
    aui.composer.setText(initialDraftRef.current);
  }, [aui, draftSyncKey]);

  // Persist current composer text into host draft store.
  useEffect(() => {
    if (syncedKeyRef.current !== draftSyncKey) return;
    onDraftChange(composerText);
  }, [composerText, draftSyncKey, onDraftChange]);

  // Apply explicit "reuse / edit message" or "/clear" requests.
  useEffect(() => {
    if (!reuseRequest || reuseRequest.seq === appliedReuseSeqRef.current) {
      return;
    }
    appliedReuseSeqRef.current = reuseRequest.seq;
    aui.composer.setText(reuseRequest.text);
    requestAnimationFrame(() => {
      textareaRef.current?.focus({ preventScroll: true });
    });
  }, [aui, reuseRequest]);

  const availableModels = models.filter((model) => model.available !== false);
  const defaultModelValue = "__default__";
  const modelOptions = [
    { value: defaultModelValue, label: t("默认模型") },
    ...availableModels.map((model) => ({
      value: encodeModelKey(model),
      label: `${model.providerId} / ${model.displayName || model.modelId}`,
    })),
  ];

  return (
    <ComposerPrimitive.TriggerPopoverRoot>
      {slashCommands?.length ? (
        <SlashCommandPopover commands={slashCommands} />
      ) : null}
      <ComposerPrimitive.Root
        className={clsx(
          styles.root,
          (hasAttachments || hasQuote || hasQueue) && styles.isExpanded
        )}
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            textareaRef.current?.focus({ preventScroll: true });
          }
        }}
      >
        {hasQueue ? (
          <div className={styles.queue} aria-label={t("排队中的消息")}>
            <ComposerPrimitive.Queue>
              {() => <QueuedMessageChip />}
            </ComposerPrimitive.Queue>
          </div>
        ) : null}

        <ComposerPrimitive.Quote className={styles.quoteBar}>
          <Quote size={13} />
          <ComposerPrimitive.QuoteText className={styles.quoteText} />
          <ComposerPrimitive.QuoteDismiss
            className={styles.quoteDismiss}
            aria-label={t("取消引用")}
            title={t("取消引用")}
          >
            <X size={12} />
          </ComposerPrimitive.QuoteDismiss>
        </ComposerPrimitive.Quote>

        {hasAttachments ? (
          <div className={styles.attachments} aria-label={t("消息附件")}>
            <ComposerPrimitive.Attachments>
              {() => <ComposerAttachmentItem />}
            </ComposerPrimitive.Attachments>
          </div>
        ) : null}

        <AuiIf condition={(s) => s.composer.dictation != null}>
          <div className={styles.dictationBanner}>
            <ComposerPrimitive.DictationTranscript />
          </div>
        </AuiIf>

        <div className={styles.editorWrap}>
          <ComposerPrimitive.Input
            ref={textareaRef}
            className={styles.input}
            aria-label={t("消息草稿")}
            placeholder={t("问问 Thebe…（输入 / 呼出指令）")}
            rows={1}
            maxRows={7}
            submitMode="enter"
            addAttachmentOnPaste
            disabled={disabled}
          />
        </div>

        <div className={styles.toolbar}>
          <div className={styles.toolbarLeft}>
            <button
              type="button"
              className={clsx(
                styles.pillBtn,
                thinkingEnabled && styles.isActive
              )}
              aria-pressed={thinkingEnabled}
              disabled={controlsDisabled || !onToggleThinking}
              title={
                onToggleThinking ? undefined : t("当前运行时无法调整推理级别")
              }
              onClick={onToggleThinking}
            >
              <Bolt size={13} strokeWidth={2} />
              <span>{t("深度思考")}</span>
            </button>

            <Select
              className={styles.modelSelect}
              borderless
              size="small"
              aria-label={t("选择模型")}
              value={selectedModelKey || defaultModelValue}
              disabled={controlsDisabled}
              optionList={modelOptions}
              onChange={(next) => {
                if (!onSelectModel || typeof next !== "string") return;
                onSelectModel(next === defaultModelValue ? "" : next);
              }}
            />
          </div>

          <div className={styles.toolbarRight}>
            <ComposerPrimitive.AddAttachment
              className={styles.iconAction}
              disabled={disabled}
              aria-label={t("添加图片或文本文件")}
              title={t("添加图片或文本文件")}
            >
              <Paperclip size={16} strokeWidth={1.9} />
            </ComposerPrimitive.AddAttachment>

            {dictationSupported ? (
              <>
                <AuiIf condition={(s) => s.composer.dictation == null}>
                  <ComposerPrimitive.Dictate
                    className={styles.iconAction}
                    disabled={disabled || streaming}
                    aria-label={t("语音输入")}
                    title={t("语音输入")}
                  >
                    <Mic size={16} strokeWidth={1.9} />
                  </ComposerPrimitive.Dictate>
                </AuiIf>
                <AuiIf condition={(s) => s.composer.dictation != null}>
                  <ComposerPrimitive.StopDictation
                    className={clsx(styles.iconAction, styles.voiceActive)}
                    aria-label={t("停止语音输入")}
                    title={t("停止语音输入")}
                  >
                    <Square size={13} fill="currentColor" />
                  </ComposerPrimitive.StopDictation>
                </AuiIf>
              </>
            ) : null}

            {streaming ? (
              <ComposerPrimitive.Cancel
                className={clsx(styles.sendBtn, styles.stopBtn)}
                disabled={stopping}
                aria-label={t("停止生成")}
                title={t("停止生成")}
              >
                <Square size={12} fill="currentColor" />
              </ComposerPrimitive.Cancel>
            ) : (
              <ComposerPrimitive.Send
                className={styles.sendBtn}
                disabled={disabled}
                aria-label={t("发送")}
                title={t("发送")}
              >
                <ArrowUp size={16} strokeWidth={2.2} />
              </ComposerPrimitive.Send>
            )}
          </div>
        </div>
      </ComposerPrimitive.Root>
    </ComposerPrimitive.TriggerPopoverRoot>
  );
});

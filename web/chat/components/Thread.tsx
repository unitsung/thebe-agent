import {
  ActionBarMorePrimitive,
  ActionBarPrimitive,
  AttachmentPrimitive,
  AuiIf,
  BranchPickerPrimitive,
  ComposerPrimitive,
  ErrorPrimitive,
  MessagePrimitive,
  SelectionToolbarPrimitive,
  SuggestionPrimitive,
  ThreadPrimitive,
  groupPartByType,
  useAuiState,
  type ToolCallMessagePartComponent,
} from "@assistant-ui/react";
import clsx from "clsx";
import {
  AlertTriangle,
  ArrowDown,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileText,
  HeartPulse,
  Inbox,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Quote,
  RefreshCw,
  Terminal,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import {
  createContext,
  memo,
  useContext,
  useState,
  type ReactNode,
} from "react";
import { useI18n } from "../../i18n/index.ts";
import { Button, Spin } from "../../semi/index.ts";
import thebeIconUrl from "../../thebe-icon.svg";
import { MAX_ATTACHMENTS } from "../lib/attachments.ts";
import { Markdown } from "../markdown/Markdown.tsx";
import { MediaLightbox } from "./MediaLightbox.tsx";
import styles from "./Thread.module.css";

interface ThreadCallbacksContextValue {
  stopping: boolean;
  onReuseMessage?: (text: string) => void;
}

const ThreadCallbacksContext = createContext<ThreadCallbacksContextValue>({
  stopping: false,
});

const QUICK_PROMPTS = [
  {
    id: "health",
    title: "系统健康巡检",
    subtitle: "检查主机资源、容器状态与最近异常",
    prompt: "帮我检查当前主机资源占用、容器健康状态和最近异常",
    Icon: HeartPulse,
  },
  {
    id: "inbox",
    title: "待办与审批梳理",
    subtitle: "汇总待审批项、工单与定时任务状态",
    prompt: "汇总当前待审批项、进行中的工单和定时任务状态",
    Icon: Inbox,
  },
  {
    id: "media",
    title: "媒体与资源检索",
    subtitle: "查看下载队列并管理近期媒体任务",
    prompt: "查看当前下载队列状态，并帮我管理近期媒体任务",
    Icon: Download,
  },
  {
    id: "memory",
    title: "整理长期记忆",
    subtitle: "回顾最近保存的重要上下文与偏好",
    prompt: "回顾最近保存的重要记忆和上下文",
    Icon: Brain,
  },
] as const;

function formatToolResult(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  const text = typeof raw === "string" ? raw : JSON.stringify(raw, null, 2);
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return text;
  }
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return text;
  }
}

const TextLeaf = memo(function TextLeaf({
  text,
  running,
}: {
  text: string;
  running: boolean;
}) {
  const msgId = useAuiState((s) => s.message.id);

  return (
    <>
      {text ? (
        <Markdown
          className="ds-assistant-message-main-content"
          content={text}
          loading={running}
          cacheKey={msgId}
          disableLink={false}
        />
      ) : null}
      {running ? (
        <span className={styles.streamCaret} aria-hidden="true" />
      ) : null}
    </>
  );
});

const ReasoningText = memo(function ReasoningText({
  text,
  running,
}: {
  text: string;
  running: boolean;
}) {
  const msgId = useAuiState((s) => s.message.id);
  if (!text.trim()) return null;
  return (
    <div className={clsx(styles.partBody, "ds-think-content")}>
      <Markdown
        content={text}
        loading={running}
        cacheKey={`${msgId}-thinking`}
        disableLink={false}
      />
    </div>
  );
});

const ToolCallCard: ToolCallMessagePartComponent = memo(function ToolCallCard({
  toolName,
  result,
  isError,
  status,
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const running = status.type === "running" && result === undefined;
  const formatted = result !== undefined ? formatToolResult(result) : "";

  return (
    <div className={styles.toolCard}>
      <button
        type="button"
        className={styles.toolCardTrigger}
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        {running ? (
          <Spin size="small" />
        ) : isError ? (
          <span className={styles.statusErr}>
            <AlertTriangle size={14} />
          </span>
        ) : (
          <span className={styles.statusOk}>
            <CheckCircle2 size={14} />
          </span>
        )}
        <Terminal size={13} />
        <span className={styles.toolName}>{toolName}</span>
        <span className={styles.partStatus}>
          {running ? t("运行中…") : isError ? t("调用失败") : t("已完成")}
        </span>
        <ChevronDown
          size={13}
          className={clsx(styles.chevron, open && styles.chevronOpen)}
        />
      </button>
      {open && formatted ? (
        <div className={styles.partBody}>
          <pre className={styles.toolPre}>{formatted}</pre>
        </div>
      ) : null}
    </div>
  );
});

/** One collapsible accordion containing a run of reasoning and tool calls. */
function ThoughtAccordion({
  running,
  children,
}: {
  running: boolean;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <div className={styles.partCard}>
      <button
        type="button"
        className={styles.partTrigger}
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <Zap size={14} />
        <span>{running ? t("正在思考…") : t("思考过程与工具调用")}</span>
        <span className={styles.partStatus}>
          <ChevronDown
            size={13}
            className={clsx(styles.chevron, open && styles.chevronOpen)}
          />
        </span>
      </button>
      {open ? <div className={styles.thoughtBody}>{children}</div> : null}
    </div>
  );
}

function UserAttachmentItem({
  onPreview,
}: {
  onPreview: (src: string, alt?: string) => void;
}) {
  const attachment = useAuiState((s) => s.attachment);
  const imgPart = attachment.content?.find(
    (part): part is { type: "image"; image: string } =>
      part.type === "image" && typeof part.image === "string"
  );

  return (
    <AttachmentPrimitive.Root>
      {imgPart ? (
        <button
          type="button"
          className={styles.userImageThumb}
          title={attachment.name}
          onClick={() => onPreview(imgPart.image, attachment.name)}
        >
          <img src={imgPart.image} alt={attachment.name} />
        </button>
      ) : (
        <span className={styles.userFileChip}>
          <FileText size={14} />
          <span>
            <AttachmentPrimitive.Name />
          </span>
        </span>
      )}
    </AttachmentPrimitive.Root>
  );
}

/** In-place edit composer for the latest user message (edit = revert + resend). */
const UserEditComposer = memo(function UserEditComposer() {
  const { t } = useI18n();
  return (
    <ComposerPrimitive.Root className={styles.editComposer}>
      <ComposerPrimitive.Input
        className={styles.editInput}
        rows={2}
        maxRows={8}
        submitMode="enter"
        aria-label={t("编辑消息")}
      />
      <div className={styles.editActions}>
        <ComposerPrimitive.Cancel
          className={clsx(styles.editBtn, styles.editGhost)}
        >
          {t("取消")}
        </ComposerPrimitive.Cancel>
        <ComposerPrimitive.Send
          className={clsx(styles.editBtn, styles.editPrimary)}
        >
          {t("保存并重新发送")}
        </ComposerPrimitive.Send>
      </div>
    </ComposerPrimitive.Root>
  );
});

const UserMessage = memo(function UserMessage() {
  const { t } = useI18n();
  const isFirst = useAuiState((s) => s.message.index === 0);
  const content = useAuiState((s) => s.message.content);
  const editing = useAuiState((s) => s.message.composer.isEditing);
  const hasAttachments = useAuiState(
    (s) => (s.message.attachments?.length ?? 0) > 0
  );
  const custom = useAuiState(
    (s) =>
      s.message.metadata?.custom as
        | { isBackgroundTurn?: boolean; editable?: boolean }
        | undefined
  );
  const isBackgroundTurn = Boolean(custom?.isBackgroundTurn);
  const editable = Boolean(custom?.editable);

  const { onReuseMessage } = useContext(ThreadCallbacksContext);
  const [bgOpen, setBgOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{
    src: string;
    alt?: string;
  } | null>(null);

  const plainText = content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");

  if (isBackgroundTurn) {
    return (
      <MessagePrimitive.Root
        data-role="user"
        className={clsx(styles.userContainer, isFirst && styles.isFirst)}
      >
        <div className={styles.bgTurnCard}>
          <button
            type="button"
            className={styles.bgTurnTrigger}
            aria-expanded={bgOpen}
            onClick={() => setBgOpen((prev) => !prev)}
          >
            <Bot size={14} />
            <span>{t("后台自动巡检")}</span>
            <span className={styles.bgTurnChevron}>
              <ChevronDown
                size={13}
                className={clsx(styles.chevron, bgOpen && styles.chevronOpen)}
              />
            </span>
          </button>
          {bgOpen ? <pre className={styles.bgTurnBody}>{plainText}</pre> : null}
        </div>
      </MessagePrimitive.Root>
    );
  }

  if (editing) {
    return (
      <MessagePrimitive.Root
        data-role="user"
        className={clsx(styles.userContainer, isFirst && styles.isFirst)}
      >
        <UserEditComposer />
      </MessagePrimitive.Root>
    );
  }

  return (
    <MessagePrimitive.Root
      data-role="user"
      className={clsx(styles.userContainer, isFirst && styles.isFirst)}
    >
      {hasAttachments ? (
        <div className={styles.userAttachments} aria-label={t("消息附件")}>
          <MessagePrimitive.Attachments>
            {() => (
              <UserAttachmentItem
                onPreview={(src, alt) => setLightbox({ src, alt })}
              />
            )}
          </MessagePrimitive.Attachments>
        </div>
      ) : null}

      {plainText.trim() ? (
        <div className={styles.userBubble} data-aui-quote-selectable="">
          <MessagePrimitive.Quote>
            {({ text }) => (
              <blockquote className={styles.quoteBlock}>
                <Quote size={12} />
                <span>{text}</span>
              </blockquote>
            )}
          </MessagePrimitive.Quote>
          <MessagePrimitive.Parts />
        </div>
      ) : null}

      {plainText.trim() ? (
        <ActionBarPrimitive.Root className={styles.actionsRow}>
          <ActionBarPrimitive.Copy
            className={styles.actionBtn}
            aria-label={t("复制")}
            title={t("复制")}
          >
            <AuiIf condition={(s) => s.message.isCopied}>
              <Check size={15} />
            </AuiIf>
            <AuiIf condition={(s) => !s.message.isCopied}>
              <Copy size={15} />
            </AuiIf>
          </ActionBarPrimitive.Copy>
          {editable ? (
            <ActionBarPrimitive.Edit
              className={styles.actionBtn}
              aria-label={t("编辑消息")}
              title={t("编辑消息")}
            >
              <Pencil size={15} />
            </ActionBarPrimitive.Edit>
          ) : onReuseMessage ? (
            <button
              type="button"
              className={styles.actionBtn}
              aria-label={t("编辑并重发")}
              title={t("编辑并重发")}
              onClick={() => onReuseMessage(plainText)}
            >
              <Pencil size={15} />
            </button>
          ) : null}
        </ActionBarPrimitive.Root>
      ) : null}

      <MediaLightbox
        src={lightbox?.src ?? null}
        alt={lightbox?.alt}
        onClose={() => setLightbox(null)}
      />
    </MessagePrimitive.Root>
  );
});

const AssistantMessage = memo(function AssistantMessage() {
  const { t } = useI18n();
  const status = useAuiState((s) => s.message.status);
  const content = useAuiState((s) => s.message.content);
  const custom = useAuiState(
    (s) => s.message.metadata?.custom as { reloadable?: boolean } | undefined
  );
  const { stopping } = useContext(ThreadCallbacksContext);

  const streaming = status?.type === "running";
  const reloadable = custom?.reloadable !== false;
  const hasVisibleContent = content.some(
    (part) =>
      (part.type === "text" && part.text.trim().length > 0) ||
      (part.type === "reasoning" && part.text.trim().length > 0) ||
      part.type === "tool-call"
  );

  return (
    <MessagePrimitive.Root
      data-role="assistant"
      className={styles.assistantMessage}
    >
      <div className={styles.assistantHeader}>
        <span className={styles.assistantAvatar} aria-hidden="true">
          <img src={thebeIconUrl} alt="" />
        </span>
        <span className={styles.assistantName}>Thebe</span>
        {streaming ? (
          <span className={styles.streamingBadge}>
            {stopping ? t("正在停止…") : t("生成中…")}
          </span>
        ) : null}
      </div>

      <div className={styles.assistantBody} data-aui-quote-selectable="">
        <MessagePrimitive.GroupedParts
          groupBy={groupPartByType({
            reasoning: ["group-thought"],
            "tool-call": ["group-thought"],
          })}
          indicator="no-text"
        >
          {({ part, children }) => {
            switch (part.type) {
              case "group-thought":
                return (
                  <ThoughtAccordion running={part.status.type === "running"}>
                    {children}
                  </ThoughtAccordion>
                );
              case "text":
                return (
                  <TextLeaf
                    text={part.text}
                    running={part.status.type === "running"}
                  />
                );
              case "reasoning":
                return (
                  <ReasoningText
                    text={part.text ?? ""}
                    running={part.status.type === "running"}
                  />
                );
              case "tool-call":
                return part.toolUI ?? <ToolCallCard {...part} />;
              case "indicator":
                return (
                  <span className={styles.streamCaret} aria-hidden="true" />
                );
              default:
                return null;
            }
          }}
        </MessagePrimitive.GroupedParts>

        <MessagePrimitive.Error>
          <ErrorPrimitive.Root className={styles.messageError} role="alert">
            <AlertTriangle size={14} />
            <ErrorPrimitive.Message />
          </ErrorPrimitive.Root>
        </MessagePrimitive.Error>
      </div>

      {streaming && !hasVisibleContent ? (
        <div
          className={styles.waiting}
          role="status"
          aria-label={stopping ? t("正在停止回复") : t("Thebe 正在回复")}
        >
          <span className={styles.waitingDot} />
          <span className={styles.waitingDot} />
          <span className={styles.waitingDot} />
        </div>
      ) : null}

      {streaming && stopping ? (
        <div className={styles.stoppingHint} role="status">
          {t("正在停止回复…")}
        </div>
      ) : null}

      {!streaming && hasVisibleContent ? (
        <ActionBarPrimitive.Root className={styles.actionsRow}>
          <ActionBarPrimitive.Copy
            className={styles.actionBtn}
            aria-label={t("复制")}
            title={t("复制")}
          >
            <AuiIf condition={(s) => s.message.isCopied}>
              <Check size={15} />
            </AuiIf>
            <AuiIf condition={(s) => !s.message.isCopied}>
              <Copy size={15} />
            </AuiIf>
          </ActionBarPrimitive.Copy>
          {reloadable ? (
            <ActionBarPrimitive.Reload
              className={styles.actionBtn}
              aria-label={t("重新生成")}
              title={t("重新生成")}
            >
              <RefreshCw size={15} />
            </ActionBarPrimitive.Reload>
          ) : null}
          <AuiIf condition={(s) => s.message.speech == null}>
            <ActionBarPrimitive.Speak
              className={styles.actionBtn}
              aria-label={t("朗读")}
              title={t("朗读")}
            >
              <Volume2 size={15} />
            </ActionBarPrimitive.Speak>
          </AuiIf>
          <AuiIf condition={(s) => s.message.speech != null}>
            <ActionBarPrimitive.StopSpeaking
              className={styles.actionBtn}
              aria-label={t("停止朗读")}
              title={t("停止朗读")}
            >
              <VolumeX size={15} />
            </ActionBarPrimitive.StopSpeaking>
          </AuiIf>
          <AuiIf
            condition={(s) =>
              s.message.metadata.submittedFeedback?.type !== "positive"
            }
          >
            <ActionBarPrimitive.FeedbackPositive
              className={styles.actionBtn}
              aria-label={t("这条回复有帮助")}
              title={t("这条回复有帮助")}
            >
              <ThumbsUp size={15} />
            </ActionBarPrimitive.FeedbackPositive>
          </AuiIf>
          <AuiIf
            condition={(s) =>
              s.message.metadata.submittedFeedback?.type !== "negative"
            }
          >
            <ActionBarPrimitive.FeedbackNegative
              className={styles.actionBtn}
              aria-label={t("这条回复需改进")}
              title={t("这条回复需改进")}
            >
              <ThumbsDown size={15} />
            </ActionBarPrimitive.FeedbackNegative>
          </AuiIf>
          <ActionBarMorePrimitive.Root>
            <ActionBarMorePrimitive.Trigger
              className={styles.actionBtn}
              aria-label={t("更多操作")}
              title={t("更多操作")}
            >
              <MoreHorizontal size={15} />
            </ActionBarMorePrimitive.Trigger>
            <ActionBarMorePrimitive.Content
              sideOffset={6}
              align="start"
              className={styles.moreContent}
            >
              <ActionBarPrimitive.ExportMarkdown asChild>
                <ActionBarMorePrimitive.Item className={styles.moreItem}>
                  <Download size={13} />
                  <span>{t("导出 Markdown")}</span>
                </ActionBarMorePrimitive.Item>
              </ActionBarPrimitive.ExportMarkdown>
            </ActionBarMorePrimitive.Content>
          </ActionBarMorePrimitive.Root>
        </ActionBarPrimitive.Root>
      ) : null}

      <AuiIf condition={(s) => s.message.branchCount > 1}>
        <BranchPickerPrimitive.Root className={styles.branchPicker}>
          <BranchPickerPrimitive.Previous
            className={styles.actionBtn}
            aria-label={t("上一条分支")}
          >
            <ChevronLeft size={14} />
          </BranchPickerPrimitive.Previous>
          <span className={styles.branchSep}>
            <BranchPickerPrimitive.Number /> / <BranchPickerPrimitive.Count />
          </span>
          <BranchPickerPrimitive.Next
            className={styles.actionBtn}
            aria-label={t("下一条分支")}
          >
            <ChevronRight size={14} />
          </BranchPickerPrimitive.Next>
        </BranchPickerPrimitive.Root>
      </AuiIf>
    </MessagePrimitive.Root>
  );
});

const FollowUpSuggestions = memo(function FollowUpSuggestions() {
  const { t } = useI18n();
  const hasSuggestions = useAuiState(
    (s) => !s.thread.isRunning && s.thread.suggestions.length > 0
  );
  if (!hasSuggestions) return null;

  return (
    <div className={styles.suggestions} role="group" aria-label={t("推荐追问")}>
      <ThreadPrimitive.Suggestions>
        {() => (
          <SuggestionPrimitive.Trigger send className={styles.suggestionChip}>
            <SuggestionPrimitive.Title />
            <span aria-hidden="true">→</span>
          </SuggestionPrimitive.Trigger>
        )}
      </ThreadPrimitive.Suggestions>
    </div>
  );
});

export function Thread({
  loadingHistory,
  failedHistory,
  stopping,
  runtimeLabel,
  suggestionsDisabled,
  recent,
  footer,
  onRetry,
  onReuseMessage,
}: {
  loadingHistory: boolean;
  failedHistory?: boolean;
  stopping: boolean;
  runtimeLabel?: string;
  suggestionsDisabled?: boolean;
  recent?: ReactNode;
  footer: ReactNode;
  onRetry?: () => void;
  onReuseMessage?: (text: string) => void;
}): React.JSX.Element {
  const { t } = useI18n();

  return (
    <ThreadCallbacksContext.Provider value={{ stopping, onReuseMessage }}>
      <ComposerPrimitive.AttachmentDropzone className={styles.dropzone}>
        <div className={styles.dropOverlay} aria-hidden="true">
          <div className={styles.dropCard}>
            <Paperclip size={22} />
            <span>{t("拖放图片或文本文件到此处添加为附件")}</span>
            <span className={styles.dropSub}>
              {t("单条消息最多 {max} 个附件，单个不超过 2 MB", {
                max: MAX_ATTACHMENTS,
              })}
            </span>
          </div>
        </div>

        <ThreadPrimitive.Root className={styles.root}>
          <SelectionToolbarPrimitive.Root className={styles.selectionToolbar}>
            <SelectionToolbarPrimitive.Quote className={styles.selectionQuote}>
              <Quote size={13} />
              <span>{t("引用到输入框")}</span>
            </SelectionToolbarPrimitive.Quote>
          </SelectionToolbarPrimitive.Root>

          <ThreadPrimitive.Viewport
            className={styles.viewport}
            role="log"
            aria-label={t("聊天记录")}
          >
            <div className={styles.column}>
              {loadingHistory ? (
                <p className={styles.emptyState}>{t("正在读取聊天记录…")}</p>
              ) : failedHistory ? (
                <div className={styles.emptyState}>
                  <p style={{ margin: "0 0 10px" }}>{t("无法读取聊天记录")}</p>
                  {onRetry ? (
                    <Button size="small" onClick={onRetry}>
                      {t("重试")}
                    </Button>
                  ) : null}
                </div>
              ) : (
                <AuiIf condition={(s) => s.thread.isEmpty}>
                  <div className={styles.welcome}>
                    <div className={styles.hero}>
                      <div className={styles.emblem}>
                        <img src={thebeIconUrl} alt="" aria-hidden="true" />
                      </div>
                      <div className={styles.heroText}>
                        <h2 className={styles.greeting}>
                          {t("今天想让 Thebe 帮你做什么？")}
                        </h2>
                        <p className={styles.subline}>
                          {t("输入指令或按 / 呼出快捷操作，支持图片与文件拖放")}
                          {runtimeLabel ? (
                            <span className={styles.runtimePill}>
                              {runtimeLabel}
                            </span>
                          ) : null}
                        </p>
                      </div>
                    </div>

                    <div className={styles.promptGrid} role="list">
                      {QUICK_PROMPTS.map(
                        ({ id, title, subtitle, prompt, Icon }) => (
                          <ThreadPrimitive.Suggestion
                            key={id}
                            prompt={t(prompt)}
                            send
                            disabled={suggestionsDisabled}
                            role="listitem"
                            className={styles.promptCard}
                          >
                            <span className={styles.promptIcon}>
                              <Icon size={16} />
                            </span>
                            <span className={styles.promptMeta}>
                              <span className={styles.promptTitle}>
                                {t(title)}
                              </span>
                              <span className={styles.promptSub}>
                                {t(subtitle)}
                              </span>
                            </span>
                          </ThreadPrimitive.Suggestion>
                        )
                      )}
                    </div>

                    {recent}
                  </div>
                </AuiIf>
              )}

              <ThreadPrimitive.Messages
                components={{
                  UserMessage,
                  AssistantMessage,
                }}
              />

              <FollowUpSuggestions />
            </div>
          </ThreadPrimitive.Viewport>

          <ThreadPrimitive.ViewportFooter className={styles.footer}>
            <ThreadPrimitive.ScrollToBottom
              className={styles.scrollBottomBtn}
              aria-label={t("回到底部")}
              title={t("回到底部")}
            >
              <ArrowDown size={15} />
            </ThreadPrimitive.ScrollToBottom>
            {footer}
          </ThreadPrimitive.ViewportFooter>
        </ThreadPrimitive.Root>
      </ComposerPrimitive.AttachmentDropzone>
    </ThreadCallbacksContext.Provider>
  );
}

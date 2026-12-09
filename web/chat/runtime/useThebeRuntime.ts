import {
  WebSpeechDictationAdapter,
  WebSpeechSynthesisAdapter,
  createMessageQueue,
  useExternalStoreRuntime,
  type AppendMessage,
  type Attachment,
  type AttachmentAdapter,
  type CompleteAttachment,
  type ExternalStoreThreadData,
  type FeedbackAdapter,
  type MessageQueueController,
  type PendingAttachment,
  type ThreadMessageLike,
  type ThreadSuggestion,
} from "@assistant-ui/react";
import { useMemo, useRef, useSyncExternalStore } from "react";
import { translate } from "../../i18n/index.ts";
import type {
  RuntimeAttachment,
  SessionSummary,
  ToolStep,
} from "../../lib/agent-client.ts";
import {
  FILE_ACCEPT,
  MAX_ATTACHMENTS,
  prepareDraftAttachment,
  type DraftAttachment,
  type PromptFilePayload,
} from "../lib/attachments.ts";
import { showToast } from "../lib/toastState.ts";

export interface ThebeExternalMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  thinking?: string;
  tools?: ToolStep[];
  attachments?: RuntimeAttachment[];
  streaming?: boolean;
  error?: string;
  /** Only the latest user message may be edited (revert + resend). */
  editable?: boolean;
  /** Only the latest assistant reply may be regenerated. */
  reloadable?: boolean;
}

export interface ThebeSendPayload {
  files: PromptFilePayload[];
  runtimeAttachments: RuntimeAttachment[];
}

const BACKGROUND_TURN_PREFIX =
  "This is a self-initiated background turn, not a message from the person.";

export function isBackgroundTurnText(text: string): boolean {
  return text.trimStart().startsWith(BACKGROUND_TURN_PREFIX);
}

function appendMessageText(message: AppendMessage): string {
  return message.content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("");
}

function quoteFromMessage(message: AppendMessage): string {
  const custom = (message.metadata as { custom?: Record<string, unknown> })
    ?.custom;
  const quote = custom?.quote as { text?: unknown } | undefined;
  if (!quote || typeof quote.text !== "string") return "";
  const text = quote.text.trim();
  if (!text) return "";
  return `> ${text.split("\n").join("\n> ")}\n\n`;
}

function toCompleteAttachments(
  attachments?: RuntimeAttachment[]
): CompleteAttachment[] | undefined {
  if (!attachments || attachments.length === 0) return undefined;
  return attachments.map((item, idx) => {
    const isImage = Boolean(item.previewUrl);
    return {
      id: `att-hist-${idx}`,
      type: isImage ? "image" : "document",
      name: item.name?.trim() || item.mediaType || "file",
      contentType: item.mediaType,
      status: { type: "complete" },
      content:
        isImage && item.previewUrl
          ? [{ type: "image", image: item.previewUrl }]
          : [],
    };
  });
}

export function toThreadMessageLike(
  message: ThebeExternalMessage,
  stripFollowUps?: (text: string) => string
): ThreadMessageLike {
  if (message.role === "user") {
    const attachments = toCompleteAttachments(message.attachments);
    return {
      id: message.id,
      role: "user",
      content: message.text ? [{ type: "text", text: message.text }] : [],
      ...(attachments ? { attachments } : {}),
      metadata: {
        custom: {
          attachments: message.attachments ?? [],
          isBackgroundTurn: isBackgroundTurnText(message.text),
          ...(message.editable ? { editable: true } : {}),
        },
      },
    };
  }

  type Part = Exclude<ThreadMessageLike["content"], string>[number];
  const parts: Part[] = [];

  if (message.thinking?.trim()) {
    parts.push({ type: "reasoning", text: message.thinking });
  }

  for (const tool of message.tools ?? []) {
    parts.push({
      type: "tool-call",
      toolCallId: tool.id,
      toolName: tool.name,
      args: {},
      argsText: "",
      ...(tool.status !== "running" ? { result: tool.output ?? "" } : {}),
      ...(tool.status === "error" ? { isError: true } : {}),
    });
  }

  if (message.text) {
    const text = stripFollowUps ? stripFollowUps(message.text) : message.text;
    if (text) parts.push({ type: "text", text });
  }

  const status = message.error
    ? ({ type: "incomplete", reason: "error", error: message.error } as const)
    : message.streaming
      ? ({ type: "running" } as const)
      : ({ type: "complete", reason: "stop" } as const);

  return {
    id: message.id,
    role: "assistant",
    content: parts,
    status,
    metadata: {
      custom: message.reloadable ? { reloadable: true } : {},
    },
  };
}

class ThebeAttachmentAdapter implements AttachmentAdapter {
  accept = FILE_ACCEPT;
  private drafts = new Map<string, DraftAttachment>();

  async add({ file }: { file: File }): Promise<PendingAttachment> {
    if (this.drafts.size >= MAX_ATTACHMENTS) {
      const msg = translate(`单条消息最多添加 ${MAX_ATTACHMENTS} 个附件`);
      showToast(msg, "error");
      throw new Error(msg);
    }
    const prepared = await prepareDraftAttachment(file);
    if (!prepared.ok) {
      showToast(prepared.error, "error");
      throw new Error(prepared.error);
    }
    const draft = prepared.attachment;
    this.drafts.set(draft.id, draft);
    return {
      id: draft.id,
      type: draft.isImage ? "image" : "document",
      name: draft.name,
      contentType: draft.mediaType,
      file,
      status: { type: "requires-action", reason: "composer-send" },
      content:
        draft.isImage && draft.previewUrl
          ? [{ type: "image", image: draft.previewUrl }]
          : [],
    };
  }

  async remove(attachment: Attachment): Promise<void> {
    this.drafts.delete(attachment.id);
  }

  async send(attachment: PendingAttachment): Promise<CompleteAttachment> {
    const draft = this.drafts.get(attachment.id);
    if (!draft) {
      return {
        ...attachment,
        status: { type: "complete" },
        content: attachment.content ?? [],
      };
    }
    return {
      id: draft.id,
      type: draft.isImage ? "image" : "document",
      name: draft.name,
      contentType: draft.mediaType,
      status: { type: "complete" },
      content:
        draft.isImage && draft.previewUrl
          ? [{ type: "image", image: draft.previewUrl }]
          : [
              {
                type: "file",
                data: draft.payload.data,
                mimeType: draft.payload.mediaType,
                ...(draft.payload.filename
                  ? { filename: draft.payload.filename }
                  : {}),
              },
            ],
    };
  }

  consume(attachments?: readonly CompleteAttachment[]): {
    files: PromptFilePayload[];
    runtimeAttachments: RuntimeAttachment[];
  } {
    const files: PromptFilePayload[] = [];
    const runtimeAttachments: RuntimeAttachment[] = [];
    for (const att of attachments ?? []) {
      const draft = this.drafts.get(att.id);
      if (draft) {
        files.push(draft.payload);
        runtimeAttachments.push({
          name: draft.name,
          mediaType: draft.mediaType,
          previewUrl: draft.previewUrl,
        });
        this.drafts.delete(att.id);
      }
    }
    return { files, runtimeAttachments };
  }

  clear(): void {
    this.drafts.clear();
  }
}

/** Keeps a local, per-message rating; there is no server-side feedback store. */
class ThebeFeedbackAdapter implements FeedbackAdapter {
  private key = (messageId: string) => `thebe.chat.feedback.${messageId}`;

  submit(feedback: {
    message: { id: string };
    type: "positive" | "negative";
    comment?: string;
  }): void {
    try {
      localStorage.setItem(
        this.key(feedback.message.id),
        JSON.stringify({
          type: feedback.type,
          comment: feedback.comment ?? "",
          at: new Date().toISOString(),
        })
      );
    } catch {
      // Storage is best-effort; the toast still confirms the rating.
    }
    showToast(
      feedback.type === "positive"
        ? translate("已记录认可")
        : translate("已记录反馈"),
      "info"
    );
  }
}

const subscribeNoop = () => () => {};

function useWebSpeechDictation(): WebSpeechDictationAdapter | undefined {
  const supported = useSyncExternalStore(
    subscribeNoop,
    WebSpeechDictationAdapter.isSupported,
    () => false
  );
  return useMemo(() => {
    if (!supported) return undefined;
    const lang =
      typeof navigator !== "undefined" && navigator.language?.startsWith("en")
        ? "en-US"
        : "zh-CN";
    return new WebSpeechDictationAdapter({
      language: lang,
      continuous: true,
      interimResults: true,
    });
  }, [supported]);
}

export function useThebeRuntime({
  messages,
  isRunning,
  isDisabled,
  activeThreadId,
  mainThreadId,
  mainTitle,
  sessions,
  suggestions,
  stripFollowUps,
  onSend,
  onCancel,
  onReload,
  onEdit,
  onSwitchToThread,
  onSwitchToNewThread,
  onRenameThread,
  onDeleteThread,
}: {
  messages: ThebeExternalMessage[];
  isRunning: boolean;
  isDisabled: boolean;
  activeThreadId: string;
  mainThreadId?: string | undefined;
  mainTitle: string;
  sessions: SessionSummary[];
  suggestions?: ThreadSuggestion[];
  stripFollowUps?: (text: string) => string;
  onSend: (text: string, payload: ThebeSendPayload) => Promise<void>;
  onCancel: () => Promise<void>;
  onReload?: () => Promise<void>;
  onEdit?: (text: string) => Promise<void>;
  onSwitchToThread: (threadId: string) => void;
  onSwitchToNewThread: () => void;
  onRenameThread: (threadId: string, newTitle: string) => Promise<void>;
  onDeleteThread: (threadId: string) => Promise<void>;
}) {
  const dictation = useWebSpeechDictation();
  const attachmentAdapterRef = useRef<ThebeAttachmentAdapter | null>(null);
  if (!attachmentAdapterRef.current) {
    attachmentAdapterRef.current = new ThebeAttachmentAdapter();
  }
  const attachmentAdapter = attachmentAdapterRef.current;
  const speechRef = useRef<WebSpeechSynthesisAdapter | null>(null);
  if (!speechRef.current) speechRef.current = new WebSpeechSynthesisAdapter();
  const feedbackRef = useRef<ThebeFeedbackAdapter | null>(null);
  if (!feedbackRef.current) feedbackRef.current = new ThebeFeedbackAdapter();
  const queueRef = useRef<MessageQueueController | null>(null);
  const dispatchRef = useRef<(message: AppendMessage) => Promise<void>>(
    async () => {}
  );
  dispatchRef.current = async (message) => {
    const text = appendMessageText(message).trim();
    const quoted = quoteFromMessage(message) + text;
    const consumed = attachmentAdapter.consume(message.attachments);
    if (!quoted && consumed.files.length === 0) return;
    await onSend(quoted, consumed);
  };
  if (!queueRef.current) {
    queueRef.current = createMessageQueue({
      run: (message) => {
        const controller = queueRef.current!;
        controller.notifyBusy();
        void (async () => {
          try {
            await dispatchRef.current(message);
          } finally {
            controller.notifyIdle();
          }
        })();
      },
    });
  }
  const queue = queueRef.current;

  const threads = useMemo<ExternalStoreThreadData<"regular">[]>(() => {
    const others = sessions
      .filter((s) => s.thebeSessionId !== mainThreadId)
      .sort((a, b) =>
        (b.lastActiveAt ?? b.updatedAt ?? "").localeCompare(
          a.lastActiveAt ?? a.updatedAt ?? ""
        )
      )
      .map((s): ExternalStoreThreadData<"regular"> => ({
        status: "regular",
        id: s.thebeSessionId,
        title: s.title || s.thebeSessionId,
        custom: { session: s },
      }));
    if (!mainThreadId) return others;
    return [
      {
        status: "regular",
        id: mainThreadId,
        title: mainTitle,
        custom: { isMain: true },
      },
      ...others,
    ];
  }, [sessions, mainThreadId, mainTitle]);

  return useExternalStoreRuntime({
    messages,
    isRunning,
    isDisabled,
    suggestions,
    convertMessage: (message) => toThreadMessageLike(message, stripFollowUps),
    queue: queue.adapter,
    onNew: async (message) => {
      await dispatchRef.current(message);
    },
    onEdit: onEdit
      ? async (message) => {
          const text = appendMessageText(message).trim();
          if (!text) return;
          await onEdit(text);
        }
      : undefined,
    onCancel,
    onReload: onReload ? async () => await onReload() : undefined,
    adapters: {
      attachments: attachmentAdapter,
      speech: speechRef.current,
      feedback: feedbackRef.current,
      ...(dictation ? { dictation } : {}),
      threadList: {
        threadId: activeThreadId,
        threads,
        onSwitchToThread,
        onSwitchToNewThread,
        onRename: onRenameThread,
        onDelete: onDeleteThread,
      },
    },
  });
}

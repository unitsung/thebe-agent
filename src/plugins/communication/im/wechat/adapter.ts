import { createHash } from "node:crypto";
import type {
  ImAccount,
  ImAdapter,
  ImAdapterCredentials,
  ImAdapterFactory,
  ImCapabilities,
  ImHealth,
  ImInbound,
  ImSendInput,
  ImSendResult,
} from "../../../../agent/communication/im/types.ts";
import {
  WECHAT_DEFAULT_BASE_URL,
  WECHAT_MAX_TEXT,
  WechatApiError,
  getWechatUpdates,
  isWechatSessionExpired,
  resolveWechatBaseUrl,
  sendWechatMessage,
  truncateWechatText,
  type WechatMessage,
} from "./protocol.ts";
import { createWechatLoginAdapter } from "./login.ts";

const BACKOFF_MS = [1_000, 2_000, 5_000, 15_000, 30_000, 60_000];

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function tokenOf(credentials: ImAdapterCredentials): string {
  return credentials.token?.trim() ?? "";
}

export function validateWechatCredentials(
  credentials: ImAdapterCredentials
): string | undefined {
  if (!tokenOf(credentials)) return "missing credential: token";
  return undefined;
}

export function wechatCursorIdentity(
  credentials: ImAdapterCredentials
): string | undefined {
  const token = tokenOf(credentials);
  return token
    ? createHash("sha256").update(token).digest("hex").slice(0, 16)
    : undefined;
}

/** Replies require an inbound context. Only the QR owner's context can be reused for notices. */
export function createWechatImAdapter(input: {
  account: ImAccount;
  credentials: ImAdapterCredentials;
  cursor?: string;
  onCursor(cursor: string): void;
  saveCredentials?(credentials: ImAdapterCredentials): Promise<void>;
  onError?(message: string): void;
  fetch?: typeof fetch;
  now?: () => Date;
}): ImAdapter {
  const now = input.now ?? (() => new Date());
  const token = tokenOf(input.credentials);
  const baseUrl = resolveWechatBaseUrl(input.credentials);
  const owner = input.credentials.userId?.trim();
  let ownerContext = input.credentials.ownerContext?.trim();
  const capabilities: ImCapabilities = {
    proactive: false,
    replyOnly: true,
    recall: false,
    media: false,
    maxTextLength: WECHAT_MAX_TEXT,
    markdown: false,
    threads: false,
    typing: false,
  };
  let health: ImHealth = { state: "stopped" };
  let cursor = input.cursor;
  let controller: AbortController | undefined;
  let loop: Promise<void> | undefined;
  let inbound: ((message: ImInbound) => Promise<void>) | undefined;

  function setHealth(next: ImHealth): void {
    health = next;
    if (next.state === "error" && next.detail) input.onError?.(next.detail);
  }

  function parseMessage(
    message: WechatMessage,
    accountId: string
  ): ImInbound | undefined {
    if (message.message_type !== 1) return undefined;
    if (message.group_id) return undefined;
    const from = message.from_user_id?.trim();
    if (!from) return undefined;
    const text = message.item_list
      ?.find((item) => item.type === 1)
      ?.text_item?.text?.trim();
    if (!text) return undefined;
    const messageId = message.message_id;
    if (messageId === undefined || messageId === null) return undefined;
    const receivedAt =
      typeof message.create_time_ms === "number"
        ? new Date(message.create_time_ms).toISOString()
        : now().toISOString();
    return {
      platform: "wechat",
      accountId,
      chat: { kind: "direct", id: from },
      sender: { id: from },
      messageId: String(messageId),
      text,
      replyTo: String(messageId),
      ...(message.context_token ? { contextToken: message.context_token } : {}),
      receivedAt,
    };
  }

  async function pollLoop(
    active: AbortController,
    clearActiveLoop: () => void
  ): Promise<void> {
    let backoff = 0;
    while (!active.signal.aborted) {
      try {
        const updates = await getWechatUpdates({
          baseUrl,
          token,
          ...(cursor ? { cursor } : {}),
          ...(input.fetch ? { fetchImpl: input.fetch } : {}),
          signal: active.signal,
        });
        setHealth({ state: "connected", since: now().toISOString() });
        let deliveredAll = true;
        for (const raw of updates.messages) {
          if (active.signal.aborted) return;
          const message = parseMessage(raw, input.account.id);
          if (!message || !inbound) continue;
          const context = message.contextToken?.trim();
          if (
            message.sender.id === owner &&
            context &&
            context !== ownerContext
          ) {
            try {
              await input.saveCredentials?.({
                ...input.credentials,
                ownerContext: context,
              });
            } catch {
              input.onError?.("Weixin notification context could not be saved");
            }
            ownerContext = context;
          }
          try {
            await inbound(message);
          } catch (error) {
            deliveredAll = false;
            const detail =
              error instanceof Error ? error.message : "Weixin inbound failed";
            input.onError?.(detail);
            break;
          }
        }
        if (!deliveredAll) {
          if (active.signal.aborted) return;
          const wait = BACKOFF_MS[Math.min(backoff, BACKOFF_MS.length - 1)]!;
          backoff += 1;
          await sleep(wait, active.signal);
          continue;
        }
        backoff = 0;
        if (
          !active.signal.aborted &&
          updates.cursor &&
          updates.cursor !== cursor
        ) {
          cursor = updates.cursor;
          input.onCursor(cursor);
        }
      } catch (error) {
        if (active.signal.aborted) return;
        if (isWechatSessionExpired(error)) {
          clearActiveLoop();
          setHealth({
            state: "needs_login",
            detail: "Weixin session expired; scan a new QR code",
            code: "session_expired",
            since: now().toISOString(),
          });
          return;
        }
        const detail =
          error instanceof WechatApiError
            ? error.message
            : "Weixin polling failed";
        setHealth({ state: "error", detail, since: now().toISOString() });
        const wait = BACKOFF_MS[Math.min(backoff, BACKOFF_MS.length - 1)]!;
        backoff += 1;
        await sleep(wait, active.signal);
      }
    }
  }

  return {
    platform: "wechat",
    capabilities,
    ownerNotificationRoute() {
      return owner && ownerContext
        ? { chat: { kind: "direct", id: owner }, contextToken: ownerContext }
        : undefined;
    },
    async start() {
      if (loop) return;
      if (!token) {
        setHealth({
          state: "needs_login",
          detail: "Weixin bot token is missing",
          code: "token_missing",
        });
        return;
      }
      const activeController = new AbortController();
      controller = activeController;
      setHealth({ state: "starting", since: now().toISOString() });
      let activeLoop: Promise<void> | undefined;
      const clearActiveLoop = () => {
        if (activeLoop && loop === activeLoop) loop = undefined;
        if (controller === activeController) controller = undefined;
      };
      activeLoop = pollLoop(activeController, clearActiveLoop).finally(
        clearActiveLoop
      );
      loop = activeLoop;
    },
    async stop() {
      controller?.abort();
      controller = undefined;
      await loop?.catch(() => undefined);
      loop = undefined;
      setHealth({ state: "stopped" });
    },
    async health() {
      return health;
    },
    async send(sendInput: ImSendInput): Promise<ImSendResult> {
      if (!token) return { status: "discard", reason: "token_missing" };
      if (sendInput.mode === "proactive") {
        return { status: "discard", reason: "proactive_not_supported" };
      }
      if (!sendInput.contextToken) {
        return { status: "discard", reason: "context_token_required" };
      }
      try {
        const result = await sendWechatMessage({
          baseUrl,
          token,
          toUserId: sendInput.chat.id,
          text: truncateWechatText(sendInput.text),
          contextToken: sendInput.contextToken,
          clientId: sendInput.idempotencyKey.slice(0, 64),
          ...(input.fetch ? { fetchImpl: input.fetch } : {}),
        });
        setHealth({ state: "connected", since: now().toISOString() });
        return {
          status: "sent",
          ...(result.messageId ? { platformMessageId: result.messageId } : {}),
        };
      } catch (error) {
        if (isWechatSessionExpired(error)) {
          setHealth({
            state: "needs_login",
            detail: "Weixin session expired; scan a new QR code",
            code: "session_expired",
          });
          return { status: "discard", reason: "session_expired" };
        }
        if (error instanceof WechatApiError) {
          if (
            error.status === 429 ||
            (error.status ?? 0) >= 500 ||
            error.status === undefined
          ) {
            return { status: "retry", reason: "wechat_unavailable" };
          }
          return {
            status: "discard",
            reason: error.code
              ? "wechat_error_" + error.code
              : "wechat_rejected",
          };
        }
        return {
          status: "retry",
          reason: "wechat_send_failed",
        };
      }
    },
    onInbound(handler) {
      inbound = handler;
    },
    canSendProactively() {
      return false;
    },
  };
}

/** The host factory: QR login plus the token/baseurl credentials it returns. */
export function createWechatFactory(
  env: NodeJS.ProcessEnv = process.env
): ImAdapterFactory {
  const apiBase = env.THEBE_WECHAT_API_BASE?.trim() || WECHAT_DEFAULT_BASE_URL;
  return {
    platform: "wechat",
    credentials: [],
    validateCredentials: validateWechatCredentials,
    cursorIdentity: wechatCursorIdentity,
    create: (createInput) =>
      createWechatImAdapter({
        account: createInput.account,
        credentials: {
          ...createInput.credentials,
          ...(createInput.credentials.baseurl?.trim()
            ? {}
            : { baseurl: apiBase }),
        },
        ...(createInput.cursor ? { cursor: createInput.cursor } : {}),
        onCursor: createInput.onCursor,
        saveCredentials: createInput.saveCredentials,
        ...(createInput.onError ? { onError: createInput.onError } : {}),
        ...(createInput.fetch ? { fetch: createInput.fetch } : {}),
        ...(createInput.now ? { now: createInput.now } : {}),
      }),
    createLogin: (loginInput) =>
      createWechatLoginAdapter({
        baseUrl: apiBase,
        ...(loginInput.fetch ? { fetchImpl: loginInput.fetch } : {}),
        ...(loginInput.now ? { now: loginInput.now } : {}),
      }),
  };
}

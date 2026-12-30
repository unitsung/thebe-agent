import { z } from "zod";
import type {
  NotificationAdapter,
  NotificationSendInput,
} from "../../../../agent/communication/notifications/types.ts";
import type { ChannelRef } from "../../../../agent/events/sources/types.ts";
import {
  addressValue,
  classifyHttp,
  httpUrl,
  postJson,
  renderNotice,
  retryAfter,
  truncateWithLink,
} from "../shared.ts";

const MAX_TEXT = 4_096;
const reply = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    result: z.object({ message_id: z.int().nonnegative() }),
    error_code: z.never().optional(),
  }),
  z.object({
    ok: z.literal(false),
    error_code: z.int().min(400).max(599).optional(),
    parameters: z
      .object({ retry_after: z.number().nonnegative().optional() })
      .optional(),
  }),
]);

/** Telegram Bot API. The bot token is host configuration, never part of a notification target. */
export function createTelegramNotificationAdapter(options: {
  botToken: string;
  apiBase?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): NotificationAdapter {
  const send = options.fetch ?? fetch;
  const endpoint = telegramEndpoint(options.apiBase, options.botToken);
  return {
    id: "telegram",
    capabilities: { proactive: true, markdown: false, maxTextLength: MAX_TEXT },
    accepts(channel: ChannelRef): boolean {
      return (
        endpoint !== undefined && destination(channel.address) !== undefined
      );
    },
    async send(input: NotificationSendInput) {
      if (!endpoint)
        return { status: "discard", reason: "telegram_endpoint_invalid" };
      const target = destination(input.target.channel.address);
      if (!target)
        return { status: "discard", reason: "telegram_target_invalid" };
      const result = await postJson(
        send,
        endpoint,
        {
          ...target,
          text: truncateWithLink(
            renderNotice(input, { link: false }),
            input.notification.deepLink,
            MAX_TEXT
          ),
          disable_web_page_preview: true,
        },
        {
          timeoutMs: options.timeoutMs ?? 10_000,
          headers: { "idempotency-key": input.idempotencyKey },
        }
      );
      if (result.kind !== "response") return classifyHttp(result);
      const body = reply.safeParse(result.body).data;
      if (!result.response.ok && result.response.status !== 429)
        return classifyHttp(result);
      if (body?.ok) return classifyHttp(result);
      const code = result.response.status === 429 ? 429 : body?.error_code;
      if (code === 429) {
        const delay = body?.parameters?.retry_after;
        return {
          status: "retry",
          reason: "provider_busy (429)",
          ...(delay === undefined
            ? retryAfter(result.response)
            : {
                retryAfterMs: Math.max(
                  1_000,
                  Math.min(delay * 1_000, 5 * 60_000)
                ),
              }),
        };
      }
      if (!body)
        return { status: "unknown", reason: "provider_response_invalid" };
      if (code && (code >= 500 || code === 408 || code === 425)) {
        return {
          status: "retry",
          reason: `provider_unavailable (${code})`,
          ...retryAfter(result.response),
        };
      }
      return {
        status: "discard",
        reason: code ? `provider_refused (${code})` : "provider_refused",
      };
    },
  };
}

function telegramEndpoint(
  apiBase: string | undefined,
  token: string
): string | undefined {
  const base = httpUrl(apiBase ?? "https://api.telegram.org");
  if (!base || /[?#]/.test(base) || !/^[a-zA-Z0-9_:-]+$/.test(token))
    return undefined;
  const url = new URL(base);
  if (
    url.protocol === "http:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  )
    return undefined;
  return `${base.replace(/\/+$/, "")}/bot${token}/sendMessage`;
}

function destination(address: ChannelRef["address"]) {
  const chatId = addressValue(address, "chatId");
  if (!chatId || !/^(?:-?\d{1,20}|@[A-Za-z0-9_]{3,64})$/.test(chatId))
    return undefined;
  const topic = addressValue(address, "threadId");
  if (!topic) return { chat_id: chatId };
  if (!/^[1-9]\d*$/.test(topic) || !Number.isSafeInteger(Number(topic)))
    return undefined;
  return { chat_id: chatId, message_thread_id: Number(topic) };
}

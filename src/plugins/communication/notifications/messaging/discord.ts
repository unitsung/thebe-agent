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
  truncateWithLink,
} from "../shared.ts";

const MAX_TEXT = 2_000;

/** Discord webhook. `allowed_mentions` is empty so a notice can never ping a role or user. */
export function createDiscordNotificationAdapter(
  options: { fetch?: typeof fetch; timeoutMs?: number } = {}
): NotificationAdapter {
  const send = options.fetch ?? fetch;
  return {
    id: "discord",
    capabilities: { proactive: true, markdown: true, maxTextLength: MAX_TEXT },
    accepts(channel: ChannelRef): boolean {
      return webhookUrl(channel.address) !== undefined;
    },
    async send(input: NotificationSendInput) {
      const url = webhookUrl(input.target.channel.address);
      if (!url) return { status: "discard", reason: "discord_url_missing" };
      const { title, body, deepLink } = input.notification;
      const result = await postJson(
        send,
        url,
        {
          content: truncateWithLink(
            `**${title}**\n\n${body}`,
            deepLink,
            MAX_TEXT
          ),
          allowed_mentions: { parse: [] },
        },
        {
          timeoutMs: options.timeoutMs ?? 10_000,
          headers: { "idempotency-key": input.idempotencyKey },
        }
      );
      const attempt = classifyHttp(result);
      if (attempt.status === "sent" && result.kind === "response") {
        const body = result.body;
        if (
          !body ||
          typeof body !== "object" ||
          !("id" in body) ||
          typeof body.id !== "string" ||
          !/^\d{1,20}$/.test(body.id)
        ) {
          return { status: "unknown", reason: "provider_response_invalid" };
        }
      }
      // Discord reports its rate limit as a body field in seconds; Retry-After is not always sent.
      if (attempt.status === "retry" && result.kind === "response") {
        const retry = retryAfterMs(result.body);
        if (retry !== undefined) return { ...attempt, retryAfterMs: retry };
      }
      return attempt;
    },
  };
}

function retryAfterMs(body: unknown): number | undefined {
  if (!body || typeof body !== "object" || Array.isArray(body))
    return undefined;
  const seconds = "retry_after" in body ? body.retry_after : undefined;
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
    return undefined;
  }
  return Math.max(1_000, Math.min(seconds * 1_000, 5 * 60_000));
}

function webhookUrl(
  address: Record<string, string> | undefined
): string | undefined {
  const raw = httpUrl(addressValue(address, "url"));
  if (!raw) return undefined;
  const url = new URL(raw);
  url.searchParams.set("wait", "true");
  return url.toString();
}

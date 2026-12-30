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
  truncate,
} from "../shared.ts";

const MAX_TEXT = 39_000;

/** Slack Incoming Webhook. The address owns the secret; only HTTP(S) endpoints are accepted. */
export function createSlackNotificationAdapter(
  options: { fetch?: typeof fetch; timeoutMs?: number } = {}
): NotificationAdapter {
  const send = options.fetch ?? fetch;
  return {
    id: "slack",
    capabilities: { proactive: true, markdown: true, maxTextLength: MAX_TEXT },
    accepts(channel: ChannelRef): boolean {
      return webhookUrl(channel.address) !== undefined;
    },
    async send(input: NotificationSendInput) {
      const url = webhookUrl(input.target.channel.address);
      if (!url) return { status: "discard", reason: "slack_url_missing" };
      const result = await postJson(
        send,
        url,
        {
          text: truncate(render(input), MAX_TEXT),
          mrkdwn: true,
          unfurl_links: false,
          unfurl_media: false,
        },
        {
          timeoutMs: options.timeoutMs ?? 10_000,
          headers: { "idempotency-key": input.idempotencyKey },
        }
      );
      if (
        result.kind === "response" &&
        result.response.ok &&
        result.text.trim() !== "ok"
      ) {
        return { status: "unknown", reason: "provider_response_invalid" };
      }
      return classifyHttp(result);
    },
  };
}

function render(input: NotificationSendInput): string {
  const lines = [`*${input.notification.title}*`, input.notification.body];
  if (input.notification.deepLink) lines.push(input.notification.deepLink);
  return lines.join("\n\n");
}

function webhookUrl(
  address: Record<string, string> | undefined
): string | undefined {
  return httpUrl(addressValue(address, "url"));
}

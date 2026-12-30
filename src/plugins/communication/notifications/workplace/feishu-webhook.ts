import { createHmac } from "node:crypto";
import type {
  NotificationAdapter,
  NotificationSendInput,
} from "../../../../agent/communication/notifications/types.ts";
import type { ChannelRef } from "../../../../agent/events/sources/types.ts";
import { fitJsonText } from "../json-text.ts";
import { providerReceipt } from "../provider-receipt.ts";
import {
  addressValue,
  httpUrl,
  postJson,
  renderNotice,
  retryAfter,
  truncate,
} from "../shared.ts";

const MAX_TEXT = 10_000;
const RATE_LIMIT_CODES = new Set([11232, 11233, 11247, 99991400]);

/**
 * Feishu (Lark) custom bot webhook. This is the owner-configured notification path; the Feishu Source's
 * ticket channel keeps its own `feishu` adapter and app credentials. A signing secret is applied exactly
 * as Feishu documents it.
 */
export function createFeishuWebhookNotificationAdapter(
  options: {
    webhookUrl?: string;
    secret?: string;
    fetch?: typeof fetch;
    timeoutMs?: number;
  } = {}
): NotificationAdapter {
  const send = options.fetch ?? fetch;
  return {
    id: "feishu-webhook",
    capabilities: {
      proactive: true,
      markdown: false,
      maxTextLength: MAX_TEXT,
    },
    accepts(channel: ChannelRef): boolean {
      return feishuUrl(channel.address, options) !== undefined;
    },
    async send(input: NotificationSendInput) {
      const url = feishuUrl(input.target.channel.address, options);
      if (!url) return { status: "discard", reason: "feishu_url_missing" };
      const secret =
        addressValue(input.target.channel.address, "secret") ?? options.secret;
      const timestamp = Math.floor(Date.now() / 1_000).toString();
      const body = {
        msg_type: "text",
        content: { text: "" },
        ...(secret ? { timestamp, sign: sign(secret, timestamp) } : {}),
      };
      body.content.text = fitJsonText(
        truncate(renderNotice(input, { link: false }), MAX_TEXT),
        {
          envelope: body,
          maxBytes: 20_000,
          suffix: input.notification.deepLink
            ? `\n\n${input.notification.deepLink}`
            : "",
        }
      );
      const result = await postJson(send, url, body, {
        timeoutMs: options.timeoutMs ?? 10_000,
        headers: { "idempotency-key": input.idempotencyKey },
      });
      // Older Feishu gateways report throttling as HTTP 400.
      if (
        result.kind === "response" &&
        (result.response.status === 400 || result.response.status === 429) &&
        result.body &&
        typeof result.body === "object" &&
        "code" in result.body &&
        result.body.code === 99991400
      ) {
        const reset = Number(
          result.response.headers.get("x-ogw-ratelimit-reset")
        );
        return {
          status: "retry",
          reason: "feishu_error_99991400",
          retryAfterMs:
            Number.isSafeInteger(reset) && reset > 0
              ? Math.min(reset, 600) * 1000
              : (retryAfter(result.response).retryAfterMs ?? 60_000),
        };
      }
      const receipt = providerReceipt(result, "feishu");
      if (receipt.status !== "received") return receipt;
      const { code } = receipt;
      if (code === 0) return { status: "sent" };
      const reason = `feishu_error_${code}`;
      if (RATE_LIMIT_CODES.has(code)) {
        return { status: "retry", reason, retryAfterMs: 60_000 };
      }
      return { status: "discard", reason };
    },
  };
}

function feishuUrl(
  address: Record<string, string> | undefined,
  options: { webhookUrl?: string }
): string | undefined {
  return httpUrl(
    addressValue(address, "url") ??
      addressValue(address, "webhookUrl") ??
      options.webhookUrl
  );
}

function sign(secret: string, timestamp: string): string {
  return createHmac("sha256", `${timestamp}\n${secret}`)
    .update("")
    .digest("base64");
}

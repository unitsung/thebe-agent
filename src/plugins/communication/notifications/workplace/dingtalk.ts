import { createHmac } from "node:crypto";
import type {
  NotificationAdapter,
  NotificationSendInput,
} from "../../../../agent/communication/notifications/types.ts";
import type { ChannelRef } from "../../../../agent/events/sources/types.ts";
import { fitJsonText } from "../json-text.ts";
import { providerReceipt } from "../provider-receipt.ts";
import { addressValue, httpUrl, postJson, truncate } from "../shared.ts";

const MAX_TEXT = 20_000;

/**
 * DingTalk custom robot. The access token may live in the target address (it is a credential and the
 * settings file is owner-only) or in host configuration. When a signing secret is present, the webhook
 * query carries `timestamp` and `sign` exactly as DingTalk documents.
 */
export function createDingtalkNotificationAdapter(
  options: {
    webhookUrl?: string;
    secret?: string;
    fetch?: typeof fetch;
    timeoutMs?: number;
  } = {}
): NotificationAdapter {
  const send = options.fetch ?? fetch;
  return {
    id: "dingtalk",
    capabilities: { proactive: true, markdown: true, maxTextLength: MAX_TEXT },
    accepts(channel: ChannelRef): boolean {
      return dingtalkUrl(channel.address, options) !== undefined;
    },
    async send(input: NotificationSendInput) {
      const raw = dingtalkUrl(input.target.channel.address, options);
      if (!raw) return { status: "discard", reason: "dingtalk_url_missing" };
      const secret =
        addressValue(input.target.channel.address, "secret") ?? options.secret;
      const url = secret ? signedUrl(raw, secret) : raw;
      const { title, body, deepLink } = input.notification;
      const payload = {
        msgtype: "markdown",
        msgUuid: input.idempotencyKey,
        markdown: { title: truncate(title, 100), text: "" },
      };
      payload.markdown.text = fitJsonText(`### ${title}\n\n${body}`, {
        envelope: payload,
        maxBytes: MAX_TEXT,
        suffix: deepLink ? `\n\n[Open](${deepLink})` : "",
      });
      const result = await postJson(send, url, payload, {
        timeoutMs: options.timeoutMs ?? 10_000,
        headers: { "idempotency-key": input.idempotencyKey },
      });
      const receipt = providerReceipt(result, "dingtalk");
      if (receipt.status !== "received") return receipt;
      const { code } = receipt;
      if (code === 0) return { status: "sent" };
      const reason = `dingtalk_error_${code}`;
      if (code === -1) return { status: "retry", reason };
      if (code === 410100 || code === 130101) {
        return {
          status: "retry",
          reason,
          retryAfterMs: code === 410100 ? 600_000 : 60_000,
        };
      }
      return { status: "discard", reason };
    },
  };
}

function dingtalkUrl(
  address: Record<string, string> | undefined,
  options: { webhookUrl?: string }
): string | undefined {
  const direct =
    addressValue(address, "url") ?? addressValue(address, "webhookUrl");
  if (direct) return httpUrl(direct);
  const token = addressValue(address, "accessToken");
  if (token) {
    return `https://oapi.dingtalk.com/robot/send?access_token=${encodeURIComponent(token)}`;
  }
  return httpUrl(options.webhookUrl);
}

function signedUrl(raw: string, secret: string): string {
  const url = new URL(raw);
  const timestamp = Date.now();
  const sign = createHmac("sha256", secret)
    .update(`${timestamp}\n${secret}`, "utf8")
    .digest("base64");
  url.searchParams.set("timestamp", String(timestamp));
  url.searchParams.set("sign", sign);
  return url.toString();
}

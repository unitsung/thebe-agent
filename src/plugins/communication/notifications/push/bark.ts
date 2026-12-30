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
  truncate,
} from "../shared.ts";

const DEFAULT_SERVER = "https://api.day.app";
const MAX_TITLE = 250;
// Bark adds the APNs alert wrapper, category, sound and thread ID to the 4096-byte payload.
const MAX_BODY = 4096 - 256;

/**
 * Bark, the open-source iOS push app. The device key is the credential; a self-hosted Bark server is
 * selected with `server`. Critical notices use Bark's time-sensitive level so Focus does not hide them.
 */
export function createBarkNotificationAdapter(
  options: { fetch?: typeof fetch; timeoutMs?: number } = {}
): NotificationAdapter {
  const send = options.fetch ?? fetch;
  return {
    id: "bark",
    capabilities: { proactive: true, markdown: false, maxTextLength: MAX_BODY },
    accepts(channel: ChannelRef): boolean {
      return barkTarget(channel.address) !== undefined;
    },
    async send(input: NotificationSendInput) {
      const target = barkTarget(input.target.channel.address);
      if (!target) return { status: "discard", reason: "bark_key_missing" };
      const payload = {
        title: truncate(input.notification.title, MAX_TITLE),
        body: "",
        group: "thebe",
        level: levelFor(input),
        ...(input.notification.deepLink
          ? { url: input.notification.deepLink }
          : {}),
      };
      if (Buffer.byteLength(JSON.stringify(payload)) >= MAX_BODY)
        delete payload.url;
      payload.body = fitJsonText(renderNotice(input, { link: false }), {
        envelope: payload,
        maxBytes: MAX_BODY,
      });
      const result = await postJson(
        send,
        `${target.server}/${encodeURIComponent(target.deviceKey)}`,
        payload,
        {
          timeoutMs: options.timeoutMs ?? 10_000,
          headers: { "idempotency-key": input.idempotencyKey },
        }
      );
      const receipt = providerReceipt(result, "bark");
      if (receipt.status !== "received") return receipt;
      const { code } = receipt;
      if (code === 200) return { status: "sent" };
      const reason = `bark_error_${code}`;
      if (code === 429)
        return { status: "retry", reason, retryAfterMs: 60_000 };
      if (code === 408 || (code >= 500 && code < 600))
        return { status: "retry", reason };
      return { status: "discard", reason };
    },
  };
}

function barkTarget(
  address: Record<string, string> | undefined
): { server: string; deviceKey: string } | undefined {
  const deviceKey = addressValue(address, "deviceKey");
  if (!deviceKey || !/^[A-Za-z0-9_-]{6,128}$/.test(deviceKey)) return undefined;
  const server = httpUrl(addressValue(address, "server") ?? DEFAULT_SERVER);
  if (!server) return undefined;
  return { server: server.replace(/\/$/, ""), deviceKey };
}

function levelFor(input: NotificationSendInput): string {
  if (input.notification.priority === "critical") return "timeSensitive";
  if (input.notification.priority === "low") return "passive";
  return "active";
}

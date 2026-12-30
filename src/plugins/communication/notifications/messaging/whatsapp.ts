import { z } from "zod";
import type {
  NotificationAdapter,
  NotificationSendInput,
} from "../../../../agent/communication/notifications/types.ts";
import type { ChannelRef } from "../../../../agent/events/sources/types.ts";
import { addressValue, classifyHttp, postJson, truncate } from "../shared.ts";

const MAX_TEXT = 4_096;
const receipt = z.object({
  messages: z.array(z.object({ id: z.string().trim().min(1) })).nonempty(),
  error: z.never().optional(),
});

/**
 * WhatsApp Cloud API. The Meta access token and phone-number id are host configuration; a target names
 * the recipient. Outside the 24-hour customer-service window Meta refuses free-form text, which is a
 * permanent refusal here rather than an endless retry.
 */
export function createWhatsAppNotificationAdapter(options: {
  accessToken: string;
  phoneNumberId: string;
  apiVersion?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}): NotificationAdapter {
  const send = options.fetch ?? fetch;
  const version = options.apiVersion?.trim() || "v26.0";
  return {
    id: "whatsapp",
    capabilities: { proactive: true, markdown: false, maxTextLength: MAX_TEXT },
    accepts(channel: ChannelRef): boolean {
      return recipient(channel.address) !== undefined;
    },
    async send(input: NotificationSendInput) {
      const to = recipient(input.target.channel.address);
      if (!to) return { status: "discard", reason: "whatsapp_to_missing" };
      const result = await postJson(
        send,
        `https://graph.facebook.com/${version}/${encodeURIComponent(
          options.phoneNumberId
        )}/messages`,
        {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to,
          type: "text",
          text: {
            preview_url: false,
            body: truncate(
              [
                input.notification.title,
                input.notification.body,
                ...(input.notification.deepLink
                  ? [input.notification.deepLink]
                  : []),
              ].join("\n\n"),
              MAX_TEXT
            ),
          },
        },
        {
          timeoutMs: options.timeoutMs ?? 10_000,
          headers: {
            authorization: `Bearer ${options.accessToken}`,
            "idempotency-key": input.idempotencyKey,
          },
        }
      );
      if (result.kind !== "response" || !result.response.ok)
        return classifyHttp(result);
      if (!receipt.safeParse(result.body).success)
        return { status: "unknown", reason: "provider_response_invalid" };
      return { status: "sent" };
    },
  };
}

function recipient(
  address: Record<string, string> | undefined
): string | undefined {
  const raw = addressValue(address, "to");
  if (!raw || !/^\+?\d{7,20}$/.test(raw)) return undefined;
  return raw.replace(/^\+/, "");
}

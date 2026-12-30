import type {
  NotificationAdapter,
  NotificationSendInput,
} from "../../../../agent/communication/notifications/types.ts";
import type { ChannelRef } from "../../../../agent/events/sources/types.ts";
import { fitJsonText } from "../json-text.ts";
import {
  addressValue,
  classifyHttp,
  httpUrl,
  postJson,
  renderNotice,
  truncate,
  truncateUtf8,
} from "../shared.ts";

const DEFAULT_SERVER = "https://ntfy.sh";
const MAX_TEXT = 4_096;
const MAX_JSON_BYTES = 8_192;
const MAX_TITLE = 250;

/**
 * ntfy publishes to a topic over plain HTTP. A target names a topic and may use the public server or
 * a self-hosted one; a token is sent as a Bearer credential and never appears in the URL.
 */
export function createNtfyNotificationAdapter(
  options: { fetch?: typeof fetch; timeoutMs?: number } = {}
): NotificationAdapter {
  const send = options.fetch ?? fetch;
  return {
    id: "ntfy",
    capabilities: {
      proactive: true,
      markdown: true,
      maxTextLength: MAX_TEXT,
    },
    accepts(channel: ChannelRef): boolean {
      return ntfyTarget(channel.address) !== undefined;
    },
    async send(input: NotificationSendInput) {
      const target = ntfyTarget(input.target.channel.address);
      if (!target) return { status: "discard", reason: "ntfy_topic_missing" };
      const payload = {
        topic: target.topic,
        title: truncate(input.notification.title, MAX_TITLE),
        message: "",
        priority: priorityFor(input),
        tags: [input.notification.category],
        ...(input.notification.deepLink
          ? { click: input.notification.deepLink }
          : {}),
      };
      if (Buffer.byteLength(JSON.stringify(payload)) >= MAX_JSON_BYTES)
        delete payload.click;
      const message = truncateUtf8(renderNotice(input), MAX_TEXT);
      const encoded = fitJsonText(message, {
        envelope: payload,
        maxBytes: MAX_JSON_BYTES,
      });
      // Replacing a JSON escape with an ellipsis can increase decoded UTF-8 size.
      payload.message = truncateUtf8(encoded, MAX_TEXT);
      const result = await postJson(send, target.server, payload, {
        timeoutMs: options.timeoutMs ?? 10_000,
        headers: {
          "idempotency-key": input.idempotencyKey,
          ...(target.token ? { authorization: `Bearer ${target.token}` } : {}),
        },
      });
      if (result.kind === "response" && result.response.ok) {
        const body = result.body;
        if (
          !body ||
          typeof body !== "object" ||
          !("id" in body) ||
          typeof body.id !== "string" ||
          !body.id.trim() ||
          ("topic" in body && body.topic !== target.topic)
        ) {
          return { status: "unknown", reason: "provider_response_invalid" };
        }
      }
      return classifyHttp(result);
    },
  };
}

function ntfyTarget(
  address: Record<string, string> | undefined
): { server: string; topic: string; token?: string } | undefined {
  const raw = httpUrl(addressValue(address, "url") ?? DEFAULT_SERVER);
  if (!raw) return undefined;
  const url = new URL(raw);
  const explicit = addressValue(address, "topic");
  const topic = explicit ?? lastPathSegment(url);
  if (!topic || !/^[-_A-Za-z0-9]{1,64}$/.test(topic)) return undefined;
  if (!explicit) {
    url.pathname = url.pathname.replace(/\/[^/]+\/*$/, "");
    url.search = "";
    url.hash = "";
  }
  const server = url.toString().replace(/\/$/, "");
  const token = addressValue(address, "token");
  return { server, topic, ...(token ? { token } : {}) };
}

function lastPathSegment(url: URL): string | undefined {
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length === 0) return undefined;
  try {
    return decodeURIComponent(segments.at(-1)!);
  } catch {
    return undefined;
  }
}

function priorityFor(input: NotificationSendInput): number {
  if (input.notification.priority === "critical") return 5;
  if (input.notification.priority === "low") return 2;
  return 3;
}

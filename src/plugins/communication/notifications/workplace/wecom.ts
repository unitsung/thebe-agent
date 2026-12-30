import type {
  NotificationAdapter,
  NotificationDeliveryAttempt,
  NotificationSendInput,
} from "../../../../agent/communication/notifications/types.ts";
import type { ChannelRef } from "../../../../agent/events/sources/types.ts";
import { providerReceipt } from "../provider-receipt.ts";
import {
  addressValue,
  httpUrl,
  postJson,
  truncateUtf8,
  type HttpResult,
} from "../shared.ts";

const ROBOT_MAX = 4_096;
const APP_MAX = 2_048;

/**
 * WeCom (企业微信). A group robot is the default because it needs no organization API; an application
 * message is used when the target names a member (`toUser`) and host credentials are configured. Both
 * speak plain HTTPS, so no Python or SDK is involved.
 */
export function createWecomNotificationAdapter(
  options: {
    webhookUrl?: string;
    corpId?: string;
    corpSecret?: string;
    agentId?: string;
    fetch?: typeof fetch;
    timeoutMs?: number;
  } = {}
): NotificationAdapter {
  const send = options.fetch ?? fetch;
  let token: { value: string; expiresAt: number } | undefined;

  async function accessToken(): Promise<
    | { ok: true; value: string }
    | { ok: false; attempt: NotificationDeliveryAttempt }
  > {
    if (token && token.expiresAt > Date.now()) {
      return { ok: true, value: token.value };
    }
    if (!options.corpId || !options.corpSecret) {
      return {
        ok: false,
        attempt: { status: "discard", reason: "wecom_app_credentials_missing" },
      };
    }
    const url = new URL("https://qyapi.weixin.qq.com/cgi-bin/gettoken");
    url.searchParams.set("corpid", options.corpId);
    url.searchParams.set("corpsecret", options.corpSecret);
    const result = await getJson(send, url.toString(), options.timeoutMs);
    const receipt = providerReceipt(result, "wecom");
    if (receipt.status !== "received") {
      return {
        ok: false,
        attempt:
          receipt.status === "unknown"
            ? { status: "retry", reason: "wecom_token_unavailable" }
            : receipt,
      };
    }
    if (receipt.code !== 0)
      return { ok: false, attempt: wecomFailure(receipt.code) };
    const { access_token: value, expires_in: expires } = receipt.body;
    if (
      typeof value !== "string" ||
      !value.trim() ||
      typeof expires !== "number" ||
      !Number.isSafeInteger(expires) ||
      expires <= 0
    ) {
      return {
        ok: false,
        attempt: { status: "retry", reason: "wecom_token_unavailable" },
      };
    }
    token = {
      value,
      expiresAt: Date.now() + Math.max(0, expires - 60) * 1_000,
    };
    return { ok: true, value };
  }

  async function sendApp(
    input: NotificationSendInput,
    toUser: string
  ): Promise<NotificationDeliveryAttempt> {
    if (!options.agentId) {
      return { status: "discard", reason: "wecom_agent_id_missing" };
    }
    const current = await accessToken();
    if (!current.ok) return current.attempt;
    const url = new URL("https://qyapi.weixin.qq.com/cgi-bin/message/send");
    url.searchParams.set("access_token", current.value);
    const content = render(input, "app");
    const result = await postJson(
      send,
      url.toString(),
      {
        touser: toUser,
        msgtype: "text",
        agentid: Number(options.agentId),
        text: { content },
        safe: 0,
      },
      {
        timeoutMs: options.timeoutMs ?? 10_000,
        headers: { "idempotency-key": input.idempotencyKey },
      }
    );
    const receipt = providerReceipt(result, "wecom");
    if (receipt.status !== "received") return receipt;
    const { code, body } = receipt;
    if (code === 40014 || code === 42001) {
      if (token?.value === current.value) token = undefined;
      return { status: "retry", reason: `wecom_error_${code}` };
    }
    if (code !== 0) return wecomFailure(code);
    if (body.invaliduser || body.unlicenseduser) {
      return { status: "unknown", reason: "wecom_recipients_rejected" };
    }
    return { status: "sent" };
  }

  return {
    id: "wecom",
    capabilities: { proactive: true, markdown: true, maxTextLength: ROBOT_MAX },
    accepts(channel: ChannelRef): boolean {
      return wecomMode(channel.address, options) !== undefined;
    },
    async send(input: NotificationSendInput) {
      const mode = wecomMode(input.target.channel.address, options);
      if (!mode) return { status: "discard", reason: "wecom_target_missing" };
      if (mode.kind === "app") return sendApp(input, mode.toUser);
      const content = render(input, "robot");
      const result = await postJson(
        send,
        mode.url,
        { msgtype: "markdown", markdown: { content } },
        {
          timeoutMs: options.timeoutMs ?? 10_000,
          headers: { "idempotency-key": input.idempotencyKey },
        }
      );
      const receipt = providerReceipt(result, "wecom");
      if (receipt.status !== "received") return receipt;
      return receipt.code === 0
        ? { status: "sent" }
        : wecomFailure(receipt.code);
    },
  };
}

function wecomFailure(code: number): NotificationDeliveryAttempt {
  const reason = `wecom_error_${code}`;
  if (code === -1) return { status: "retry", reason };
  if (code === 45009 || code === 45033) {
    return { status: "retry", reason, retryAfterMs: 60_000 };
  }
  return { status: "discard", reason };
}

function wecomMode(
  address: Record<string, string> | undefined,
  options: {
    webhookUrl?: string;
    corpId?: string;
    corpSecret?: string;
    agentId?: string;
  }
):
  | { kind: "app"; toUser: string }
  | { kind: "robot"; url: string }
  | undefined {
  const toUser = addressValue(address, "toUser");
  if (toUser) {
    return options.corpId &&
      options.corpSecret &&
      options.agentId &&
      /^\d+$/.test(options.agentId)
      ? { kind: "app", toUser }
      : undefined;
  }
  const raw =
    addressValue(address, "url") ??
    addressValue(address, "webhookUrl") ??
    options.webhookUrl;
  const url = httpUrl(raw);
  return url ? { kind: "robot", url } : undefined;
}

function render(input: NotificationSendInput, mode: "app" | "robot"): string {
  const { title, body, deepLink } = input.notification;
  const max = mode === "app" ? APP_MAX : ROBOT_MAX;
  const text = mode === "app" ? `${title}\n${body}` : `**${title}**\n${body}`;
  if (deepLink) {
    const suffix = mode === "app" ? `\n${deepLink}` : `\n[Open](${deepLink})`;
    const remaining = max - Buffer.byteLength(suffix);
    if (remaining >= 3) return truncateUtf8(text, remaining) + suffix;
  }
  return truncateUtf8(text, max);
}

async function getJson(
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs = 10_000
): Promise<HttpResult> {
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    return { kind: "response", response, body, text };
  } catch (error) {
    return { kind: "error", error };
  }
}

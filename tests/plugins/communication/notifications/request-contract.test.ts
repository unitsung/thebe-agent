import { createHash, createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type {
  Notification,
  NotificationSendInput,
  NotificationTarget,
} from "../../../../src/agent/communication/notifications/types.ts";
import { createAppriseNotificationAdapter } from "../../../../src/plugins/communication/notifications/push/apprise.ts";
import { createBarkNotificationAdapter } from "../../../../src/plugins/communication/notifications/push/bark.ts";
import { createBlueBubblesNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/bluebubbles.ts";
import { createDingtalkNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/dingtalk.ts";
import { createDiscordNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/discord.ts";
import { createFeishuWebhookNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/feishu-webhook.ts";
import { createGoogleChatNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/googlechat.ts";
import { createGotifyNotificationAdapter } from "../../../../src/plugins/communication/notifications/push/gotify.ts";
import { createLineNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/line.ts";
import { createMatrixNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/matrix.ts";
import { createMattermostNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/mattermost.ts";
import { createNextcloudTalkNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/nextcloud-talk.ts";
import { createNtfyNotificationAdapter } from "../../../../src/plugins/communication/notifications/push/ntfy.ts";
import { createPushoverNotificationAdapter } from "../../../../src/plugins/communication/notifications/push/pushover.ts";
import { createSignalNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/signal.ts";
import { createSlackNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/slack.ts";
import { createSynologyChatNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/synology-chat.ts";
import { createTeamsNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/teams.ts";
import { createTelegramNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/telegram.ts";
import { createTwilioNotificationAdapter } from "../../../../src/plugins/communication/notifications/transport/twilio.ts";
import { createTwitchNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/twitch.ts";
import { createWebhookNotificationAdapter } from "../../../../src/plugins/communication/notifications/transport/webhook.ts";
import { createWecomNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/wecom.ts";
import { createWhatsAppNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/whatsapp.ts";
import { createZaloNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/zalo.ts";

const notification: Notification = {
  id: "event-1",
  category: "attention",
  priority: "critical",
  title: "Thebe",
  body: "Something needs you.",
  deepLink: "thebe://goal/42",
  ticketId: "ticket-1",
  createdAt: "2026-11-14T10:00:00.000Z",
};

const RENDERED = "Thebe\n\nSomething needs you.\n\nthebe://goal/42";

function input(
  source: string,
  address: Record<string, string>
): NotificationSendInput {
  const target: NotificationTarget = {
    id: "target-1",
    channel: { source, thread: "target-1", address },
    categories: "all",
    enabled: true,
  };
  return { target, notification, idempotencyKey: "idem-1" };
}

function response(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): Response {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

type Captured = { url: string; init: RequestInit };

/** Captures every request; replies are consumed in order and the last one repeats. */
function capture(...replies: Response[]): {
  fetcher: typeof fetch;
  calls: Captured[];
} {
  const calls: Captured[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return replies[Math.min(calls.length - 1, replies.length - 1)]!;
  }) as typeof fetch;
  return { fetcher, calls };
}

function body(call: Captured): Record<string, unknown> {
  return JSON.parse(String(call.init.body)) as Record<string, unknown>;
}

function form(call: Captured): URLSearchParams {
  return new URLSearchParams(String(call.init.body));
}

function headers(call: Captured): Record<string, string> {
  return call.init.headers as Record<string, string>;
}

describe("webhook request contract", () => {
  it("POSTs the normalized event and signs the exact body", async () => {
    const { fetcher, calls } = capture(response(204, undefined));
    const adapter = createWebhookNotificationAdapter({ fetch: fetcher });
    await adapter.send(
      input("webhook", {
        url: "https://example.test/hook",
        secret: "shared" + "-secret",
      })
    );
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.url).toBe("https://example.test/hook");
    expect(headers(calls[0]!).authorization).toBeUndefined();
    expect(headers(calls[0]!)["idempotency-key"]).toBe("idem-1");
    expect(headers(calls[0]!)["x-thebe-event"]).toBe("event-1");
    const raw = String(calls[0]!.init.body);
    expect(headers(calls[0]!)["x-thebe-signature"]).toBe(
      `sha256=${createHmac("sha256", "shared-secret").update(raw).digest("hex")}`
    );
    expect(JSON.parse(raw)).toEqual({
      version: 1,
      id: "event-1",
      category: "attention",
      priority: "critical",
      title: "Thebe",
      body: "Something needs you.",
      deepLink: "thebe://goal/42",
      ticketId: "ticket-1",
      createdAt: "2026-11-14T10:00:00.000Z",
    });
  });

  it("classifies 400 as terminal and 503 as retryable", async () => {
    const refused = createWebhookNotificationAdapter({
      fetch: async () => response(400, { error: "bad request" }),
    });
    expect(
      await refused.send(input("webhook", { url: "https://example.test/h" }))
    ).toMatchObject({ status: "discard" });
    const unavailable = createWebhookNotificationAdapter({
      fetch: async () => response(503, { error: "offline" }),
    });
    expect(
      await unavailable.send(
        input("webhook", { url: "https://example.test/h" })
      )
    ).toMatchObject({ status: "retry" });
  });
});

describe("Slack request contract", () => {
  it("POSTs mrkdwn text with link unfurling disabled", async () => {
    const { fetcher, calls } = capture(new Response("ok"));
    const adapter = createSlackNotificationAdapter({ fetch: fetcher });
    await adapter.send(
      input("slack", { url: "https://hooks.slack.com/services/T/B/X" })
    );
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.url).toBe("https://hooks.slack.com/services/T/B/X");
    expect(headers(calls[0]!)["content-type"]).toBe("application/json");
    expect(body(calls[0]!)).toEqual({
      text: "*Thebe*\n\nSomething needs you.\n\nthebe://goal/42",
      mrkdwn: true,
      unfurl_links: false,
      unfurl_media: false,
    });
  });

  it("classifies a malformed payload as terminal and a 429 as retryable", async () => {
    const refused = createSlackNotificationAdapter({
      fetch: async () => response(400, "invalid_payload"),
    });
    expect(
      await refused.send(input("slack", { url: "https://hooks.slack.com/x" }))
    ).toMatchObject({ status: "discard" });
    const busy = createSlackNotificationAdapter({
      fetch: async () => response(429, "ratelimited", { "retry-after": "12" }),
    });
    expect(
      await busy.send(input("slack", { url: "https://hooks.slack.com/x" }))
    ).toMatchObject({ status: "retry", retryAfterMs: 12_000 });
  });
});

describe("Discord request contract", () => {
  it("POSTs content with mentions suppressed", async () => {
    const { fetcher, calls } = capture(response(200, { id: "123456789" }));
    const adapter = createDiscordNotificationAdapter({ fetch: fetcher });
    await adapter.send(
      input("discord", { url: "https://discord.com/api/webhooks/1/token" })
    );
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.url).toBe(
      "https://discord.com/api/webhooks/1/token?wait=true"
    );
    expect(body(calls[0]!)).toEqual({
      content: "**Thebe**\n\nSomething needs you.\n\nthebe://goal/42",
      allowed_mentions: { parse: [] },
    });
  });

  it("uses the body retry_after on 429 and discards a 404", async () => {
    const busy = createDiscordNotificationAdapter({
      fetch: async () => response(429, { retry_after: 2.5, global: false }),
    });
    expect(
      await busy.send(
        input("discord", { url: "https://discord.com/api/webhooks/1/t" })
      )
    ).toMatchObject({ status: "retry", retryAfterMs: 2_500 });
    const gone = createDiscordNotificationAdapter({
      fetch: async () => response(404, { message: "Unknown Webhook" }),
    });
    expect(
      await gone.send(
        input("discord", { url: "https://discord.com/api/webhooks/1/t" })
      )
    ).toMatchObject({ status: "discard" });
  });
});

describe("Telegram request contract", () => {
  it("POSTs sendMessage with the bot token in the path and a topic id", async () => {
    const { fetcher, calls } = capture(
      response(200, { ok: true, result: { message_id: 1 } })
    );
    const adapter = createTelegramNotificationAdapter({
      botToken: "bot-token",
      fetch: fetcher,
    });
    await adapter.send(input("telegram", { chatId: "-100123", threadId: "9" }));
    expect(calls[0]!.url).toBe(
      "https://api.telegram.org/botbot-token/sendMessage"
    );
    expect(calls[0]!.init.method).toBe("POST");
    expect(body(calls[0]!)).toEqual({
      chat_id: "-100123",
      text: RENDERED,
      disable_web_page_preview: true,
      message_thread_id: 9,
    });
  });

  it("discards ok:false and retries with the provider retry_after", async () => {
    const refused = createTelegramNotificationAdapter({
      botToken: "x",
      fetch: async () =>
        response(200, {
          ok: false,
          error_code: 400,
          description: "chat not found",
        }),
    });
    expect(
      await refused.send(input("telegram", { chatId: "1" }))
    ).toMatchObject({ status: "discard" });
    const busy = createTelegramNotificationAdapter({
      botToken: "x",
      fetch: async () =>
        response(429, {
          ok: false,
          error_code: 429,
          description: "Too Many Requests",
          parameters: { retry_after: 3 },
        }),
    });
    expect(await busy.send(input("telegram", { chatId: "1" }))).toMatchObject({
      status: "retry",
      retryAfterMs: 3_000,
    });
  });
});

describe("Teams request contract", () => {
  it("POSTs a MessageCard with a critical theme colour", async () => {
    const { fetcher, calls } = capture(response(200, "1"));
    const adapter = createTeamsNotificationAdapter({ fetch: fetcher });
    await adapter.send(
      input("teams", {
        url: "https://prod-1.westus.logic.azure.com/workflows/x",
      })
    );
    expect(calls[0]!.url).toBe(
      "https://prod-1.westus.logic.azure.com/workflows/x"
    );
    expect(body(calls[0]!)).toEqual({
      "@type": "MessageCard",
      "@context": "https://schema.org/extensions",
      themeColor: "D13438",
      summary: "Thebe",
      sections: [
        {
          activityTitle: "Thebe",
          text: "Something needs you.\n\n[Open](thebe://goal/42)",
          markdown: true,
        },
      ],
    });
  });

  it("classifies a 400 as terminal and a 502 as retryable", async () => {
    const refused = createTeamsNotificationAdapter({
      fetch: async () => response(400, "Bad payload"),
    });
    expect(
      await refused.send(input("teams", { url: "https://example.test/hook" }))
    ).toMatchObject({ status: "discard" });
    const unavailable = createTeamsNotificationAdapter({
      fetch: async () => response(502, "Bad gateway"),
    });
    expect(
      await unavailable.send(
        input("teams", { url: "https://example.test/hook" })
      )
    ).toMatchObject({ status: "retry" });
  });
});

describe("Google Chat request contract", () => {
  it("POSTs plain text joined by single newlines", async () => {
    const { fetcher, calls } = capture(response(200, { name: "spaces/1" }));
    const adapter = createGoogleChatNotificationAdapter({ fetch: fetcher });
    await adapter.send(
      input("googlechat", { url: "https://chat.googleapis.com/v1/spaces/x" })
    );
    expect(body(calls[0]!)).toEqual({
      text: "Thebe\nSomething needs you.\nthebe://goal/42",
    });
  });

  it("discards a 403 and retries a 500", async () => {
    const refused = createGoogleChatNotificationAdapter({
      fetch: async () => response(403, { error: { message: "forbidden" } }),
    });
    expect(
      await refused.send(
        input("googlechat", { url: "https://chat.googleapis.com/x" })
      )
    ).toMatchObject({ status: "discard" });
    const unavailable = createGoogleChatNotificationAdapter({
      fetch: async () => response(500, "boom"),
    });
    expect(
      await unavailable.send(
        input("googlechat", { url: "https://chat.googleapis.com/x" })
      )
    ).toMatchObject({ status: "retry" });
  });
});

describe("Mattermost request contract", () => {
  it("POSTs text, the channel override, and disables mentions", async () => {
    const { fetcher, calls } = capture(response(200, "ok"));
    const adapter = createMattermostNotificationAdapter({ fetch: fetcher });
    await adapter.send(
      input("mattermost", {
        url: "https://mm.example/hooks/abc",
        channel: "town-square",
      })
    );
    expect(body(calls[0]!)).toEqual({
      text: RENDERED,
      channel: "town-square",
      props: { disable_mentions: true },
    });
  });

  it("discards a 404 and retries a 500", async () => {
    const refused = createMattermostNotificationAdapter({
      fetch: async () => response(404, { message: "no hook" }),
    });
    expect(
      await refused.send(
        input("mattermost", { url: "https://mm.example/hooks/x" })
      )
    ).toMatchObject({ status: "discard" });
    const unavailable = createMattermostNotificationAdapter({
      fetch: async () => response(500, "boom"),
    });
    expect(
      await unavailable.send(
        input("mattermost", { url: "https://mm.example/hooks/x" })
      )
    ).toMatchObject({ status: "retry" });
  });
});

describe("ntfy request contract", () => {
  it("POSTs JSON to the server root with the topic and Bearer token", async () => {
    const { fetcher, calls } = capture(response(200, { id: "m1" }));
    const adapter = createNtfyNotificationAdapter({ fetch: fetcher });
    await adapter.send(
      input("ntfy", { url: "https://ntfy.example/ops", token: "tk_123" })
    );
    expect(calls[0]!.url).toBe("https://ntfy.example");
    expect(headers(calls[0]!).authorization).toBe("Bearer tk_123");
    expect(body(calls[0]!)).toEqual({
      topic: "ops",
      title: "Thebe",
      message: RENDERED,
      priority: 5,
      tags: ["attention"],
      click: "thebe://goal/42",
    });
  });

  it("discards a 401 and retries a 429", async () => {
    const refused = createNtfyNotificationAdapter({
      fetch: async () => response(401, { error: "unauthorized" }),
    });
    expect(await refused.send(input("ntfy", { topic: "ops" }))).toMatchObject({
      status: "discard",
    });
    const busy = createNtfyNotificationAdapter({
      fetch: async () => response(429, {}, { "retry-after": "9" }),
    });
    expect(await busy.send(input("ntfy", { topic: "ops" }))).toMatchObject({
      status: "retry",
      retryAfterMs: 9_000,
    });
  });
});

describe("Bark request contract", () => {
  it("POSTs to the device key with level, group, and deep link", async () => {
    const { fetcher, calls } = capture(response(200, { code: 200 }));
    const adapter = createBarkNotificationAdapter({ fetch: fetcher });
    await adapter.send(
      input("bark", {
        deviceKey: "unitTestBarkKey",
        server: "https://bark.example",
      })
    );
    expect(calls[0]!.url).toBe("https://bark.example/unitTestBarkKey");
    expect(body(calls[0]!)).toEqual({
      title: "Thebe",
      body: "Thebe\n\nSomething needs you.",
      group: "thebe",
      level: "timeSensitive",
      url: "thebe://goal/42",
    });
  });

  it("treats a JSON refusal as terminal and a 500 as retryable", async () => {
    const refused = createBarkNotificationAdapter({
      fetch: async () => response(200, { code: 400, message: "invalid key" }),
    });
    expect(
      await refused.send(input("bark", { deviceKey: "unitTestBarkKey" }))
    ).toMatchObject({ status: "discard" });
    const unavailable = createBarkNotificationAdapter({
      fetch: async () => response(500, "boom"),
    });
    expect(
      await unavailable.send(input("bark", { deviceKey: "unitTestBarkKey" }))
    ).toMatchObject({ status: "retry" });
  });
});

describe("Feishu webhook request contract", () => {
  it("POSTs text with the documented timestamp/sign pair", async () => {
    const { fetcher, calls } = capture(response(200, { code: 0 }));
    const adapter = createFeishuWebhookNotificationAdapter({
      fetch: fetcher,
      secret: "signing" + "-secret",
    });
    await adapter.send(
      input("feishu-webhook", { url: "https://open.feishu.cn/hook/x" })
    );
    const sent = body(calls[0]!);
    expect(sent.msg_type).toBe("text");
    expect(sent.content).toEqual({ text: RENDERED });
    expect(typeof sent.timestamp).toBe("string");
    expect(sent.sign).toBe(
      createHmac("sha256", `${String(sent.timestamp)}\nsigning-secret`)
        .update("")
        .digest("base64")
    );
  });

  it("retries Feishu's frequency codes and discards a signature refusal", async () => {
    const busy = createFeishuWebhookNotificationAdapter({
      fetch: async () => response(200, { code: 11232, msg: "frequency" }),
    });
    expect(
      await busy.send(
        input("feishu-webhook", { url: "https://open.feishu.cn/hook/x" })
      )
    ).toMatchObject({ status: "retry", retryAfterMs: 60_000 });
    const refused = createFeishuWebhookNotificationAdapter({
      fetch: async () => response(200, { code: 19021, msg: "sign match fail" }),
    });
    expect(
      await refused.send(
        input("feishu-webhook", { url: "https://open.feishu.cn/hook/x" })
      )
    ).toMatchObject({ status: "discard" });
  });
});

describe("DingTalk request contract", () => {
  it("POSTs markdown to a signed webhook URL", async () => {
    const { fetcher, calls } = capture(response(200, { errcode: 0 }));
    const adapter = createDingtalkNotificationAdapter({ fetch: fetcher });
    await adapter.send(
      input("dingtalk", {
        url: "https://oapi.dingtalk.com/robot/send?access_token=abc",
        secret: "SECxyz",
      })
    );
    const url = new URL(calls[0]!.url);
    expect(url.searchParams.get("access_token")).toBe("abc");
    const timestamp = url.searchParams.get("timestamp")!;
    expect(url.searchParams.get("sign")).toBe(
      createHmac("sha256", "SECxyz")
        .update(`${timestamp}\nSECxyz`)
        .digest("base64")
    );
    expect(body(calls[0]!)).toEqual({
      msgtype: "markdown",
      msgUuid: "idem-1",
      markdown: {
        title: "Thebe",
        text: "### Thebe\n\nSomething needs you.\n\n[Open](thebe://goal/42)",
      },
    });
  });

  it("retries 130101 and discards a keyword/sign refusal", async () => {
    const busy = createDingtalkNotificationAdapter({
      fetch: async () =>
        response(200, { errcode: 130101, errmsg: "send too fast" }),
    });
    expect(
      await busy.send(input("dingtalk", { accessToken: "token" }))
    ).toMatchObject({ status: "retry", retryAfterMs: 60_000 });
    const refused = createDingtalkNotificationAdapter({
      fetch: async () =>
        response(200, { errcode: 310000, errmsg: "keywords not in content" }),
    });
    expect(
      await refused.send(input("dingtalk", { accessToken: "token" }))
    ).toMatchObject({ status: "discard" });
  });
});

describe("WeCom request contract", () => {
  it("POSTs markdown to a group robot webhook", async () => {
    const { fetcher, calls } = capture(response(200, { errcode: 0 }));
    const adapter = createWecomNotificationAdapter({ fetch: fetcher });
    await adapter.send(
      input("wecom", {
        url: "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=x",
      })
    );
    expect(body(calls[0]!)).toEqual({
      msgtype: "markdown",
      markdown: {
        content: "**Thebe**\nSomething needs you.\n[Open](thebe://goal/42)",
      },
    });
  });

  it("fetches a token then sends an application text message", async () => {
    const { fetcher, calls } = capture(
      response(200, {
        errcode: 0,
        access_token: "app-token",
        expires_in: 7200,
      }),
      response(200, { errcode: 0 })
    );
    const adapter = createWecomNotificationAdapter({
      fetch: fetcher,
      corpId: "corp",
      corpSecret: "secret",
      agentId: "1000002",
    });
    await adapter.send(input("wecom", { toUser: "zhangsan" }));
    expect(calls[0]!.init.method).toBe("GET");
    expect(calls[0]!.url).toBe(
      "https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=corp&corpsecret=secret"
    );
    expect(calls[1]!.url).toBe(
      "https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=app-token"
    );
    expect(body(calls[1]!)).toEqual({
      touser: "zhangsan",
      msgtype: "text",
      agentid: 1000002,
      text: { content: "Thebe\nSomething needs you.\nthebe://goal/42" },
      safe: 0,
    });
  });

  it("retries a robot rate limit and discards an invalid agent", async () => {
    const busy = createWecomNotificationAdapter({
      fetch: async () =>
        response(200, { errcode: 45009, errmsg: "freq limit" }),
    });
    expect(
      await busy.send(input("wecom", { url: "https://qyapi.weixin.qq.com/x" }))
    ).toMatchObject({ status: "retry", retryAfterMs: 60_000 });
    const refused = createWecomNotificationAdapter({
      fetch: async () =>
        response(200, { errcode: 81013, errmsg: "invalid user" }),
    });
    expect(
      await refused.send(
        input("wecom", { url: "https://qyapi.weixin.qq.com/x" })
      )
    ).toMatchObject({ status: "discard" });
  });
});

describe("Pushover request contract", () => {
  it("POSTs a form with the high priority and supplementary URL", async () => {
    const { fetcher, calls } = capture(response(200, { status: 1 }));
    const adapter = createPushoverNotificationAdapter({
      token: "app-token",
      fetch: fetcher,
    });
    await adapter.send(input("pushover", { user: "unitTestPushoverUser0000" }));
    expect(calls[0]!.url).toBe("https://api.pushover.net/1/messages.json");
    expect(headers(calls[0]!)["content-type"]).toBe(
      "application/x-www-form-urlencoded"
    );
    expect(Object.fromEntries(form(calls[0]!))).toEqual({
      token: "app-token",
      user: "unitTestPushoverUser0000",
      title: "Thebe",
      message: "Thebe\n\nSomething needs you.",
      priority: "1",
      url: "thebe://goal/42",
      url_title: "Open",
    });
  });

  it("discards a validation error and retries a 429", async () => {
    const refused = createPushoverNotificationAdapter({
      token: "app-token",
      fetch: async () =>
        response(400, { status: 0, errors: ["user is invalid"] }),
    });
    expect(
      await refused.send(
        input("pushover", { user: "unitTestPushoverUser0000" })
      )
    ).toMatchObject({ status: "discard" });
    const busy = createPushoverNotificationAdapter({
      token: "app-token",
      fetch: async () => response(429, {}, { "retry-after": "5" }),
    });
    expect(
      await busy.send(input("pushover", { user: "unitTestPushoverUser0000" }))
    ).toMatchObject({ status: "retry", retryAfterMs: 5_000 });
  });
});

describe("Gotify request contract", () => {
  it("POSTs to /message with the application token header", async () => {
    const { fetcher, calls } = capture(response(200, { id: 1 }));
    const adapter = createGotifyNotificationAdapter({
      url: "https://gotify.example",
      fetch: fetcher,
    });
    await adapter.send(input("gotify", { token: "unitTestMatrixToken" }));
    expect(calls[0]!.url).toBe("https://gotify.example/message");
    expect(headers(calls[0]!)["X-Gotify-Key"]).toBe("unitTestMatrixToken");
    expect(body(calls[0]!)).toEqual({
      title: "Thebe",
      message: RENDERED,
      priority: 8,
      extras: { "client::display": { contentType: "text/markdown" } },
    });
  });

  it("discards a 401 and retries a 500", async () => {
    const refused = createGotifyNotificationAdapter({
      url: "https://gotify.example",
      fetch: async () => response(401, { error: "unauthorized" }),
    });
    expect(await refused.send(input("gotify", { token: "t" }))).toMatchObject({
      status: "discard",
    });
    const unavailable = createGotifyNotificationAdapter({
      url: "https://gotify.example",
      fetch: async () => response(500, "boom"),
    });
    expect(
      await unavailable.send(input("gotify", { token: "t" }))
    ).toMatchObject({ status: "retry" });
  });
});

describe("Matrix request contract", () => {
  it("PUTs an m.room.message under a deterministic transaction id", async () => {
    const { fetcher, calls } = capture(response(200, { event_id: "$e" }));
    const adapter = createMatrixNotificationAdapter({
      homeserverUrl: "https://matrix.example",
      accessToken: "matrix-token",
      fetch: fetcher,
    });
    await adapter.send(input("matrix", { roomId: "!ops:matrix.example" }));
    expect(calls[0]!.init.method).toBe("PUT");
    const transaction = createHash("sha256").update("idem-1").digest("hex");
    expect(calls[0]!.url).toBe(
      `https://matrix.example/_matrix/client/v3/rooms/!ops%3Amatrix.example/send/m.room.message/${transaction}`
    );
    expect(headers(calls[0]!).authorization).toBe("Bearer matrix-token");
    expect(body(calls[0]!)).toEqual({ msgtype: "m.text", body: RENDERED });
  });

  it("honours retry_after_ms and discards a forbidden room", async () => {
    const busy = createMatrixNotificationAdapter({
      homeserverUrl: "https://matrix.example",
      accessToken: "t",
      fetch: async () =>
        response(429, { errcode: "M_LIMIT_EXCEEDED", retry_after_ms: 4_000 }),
    });
    expect(
      await busy.send(input("matrix", { roomId: "!ops:matrix.example" }))
    ).toMatchObject({ status: "retry", retryAfterMs: 4_000 });
    const refused = createMatrixNotificationAdapter({
      homeserverUrl: "https://matrix.example",
      accessToken: "t",
      fetch: async () => response(403, { errcode: "M_FORBIDDEN" }),
    });
    expect(
      await refused.send(input("matrix", { roomId: "!ops:matrix.example" }))
    ).toMatchObject({ status: "discard" });
  });
});

describe("Nextcloud Talk request contract", () => {
  it("POSTs a signed message to the bot endpoint", async () => {
    const { fetcher, calls } = capture(
      response(200, { ocs: { meta: { statuscode: 200 } } })
    );
    const adapter = createNextcloudTalkNotificationAdapter({
      url: "https://cloud.example",
      botSecret: "bot-secret",
      fetch: fetcher,
    });
    await adapter.send(input("nextcloud-talk", { roomToken: "room-1" }));
    expect(calls[0]!.url).toBe(
      "https://cloud.example/ocs/v2.php/apps/spreed/api/v1/bot/room-1/message"
    );
    expect(body(calls[0]!)).toEqual({ message: RENDERED });
    const random = headers(calls[0]!)["X-Nextcloud-Talk-Bot-Random"];
    expect(headers(calls[0]!)["X-Nextcloud-Talk-Bot-Signature"]).toBe(
      createHmac("sha256", "bot-secret")
        .update(String(random) + RENDERED)
        .digest("hex")
    );
    expect(headers(calls[0]!)["OCS-APIRequest"]).toBe("true");
  });

  it("retries an OCS 429 and discards an OCS 404", async () => {
    const busy = createNextcloudTalkNotificationAdapter({
      url: "https://cloud.example",
      botSecret: "secret",
      fetch: async () =>
        response(200, { ocs: { meta: { statuscode: 429, message: "busy" } } }),
    });
    expect(
      await busy.send(input("nextcloud-talk", { roomToken: "room-1" }))
    ).toMatchObject({ status: "retry", retryAfterMs: 60_000 });
    const refused = createNextcloudTalkNotificationAdapter({
      url: "https://cloud.example",
      botSecret: "secret",
      fetch: async () =>
        response(200, {
          ocs: { meta: { statuscode: 404, message: "no room" } },
        }),
    });
    expect(
      await refused.send(input("nextcloud-talk", { roomToken: "room-1" }))
    ).toMatchObject({ status: "discard" });
  });
});

describe("Signal request contract", () => {
  it("POSTs v2/send with the sender number and recipients", async () => {
    const { fetcher, calls } = capture(response(201, { timestamp: 1 }));
    const adapter = createSignalNotificationAdapter({
      url: "http://127.0.0.1:8080",
      number: "15550104",
      fetch: fetcher,
    });
    await adapter.send(input("signal", { recipients: "15550103,15550102" }));
    expect(calls[0]!.url).toBe("http://127.0.0.1:8080/v2/send");
    expect(body(calls[0]!)).toEqual({
      number: "15550104",
      recipients: ["15550103", "15550102"],
      message: RENDERED,
    });
  });

  it("discards a 400 and retries a 500", async () => {
    const refused = createSignalNotificationAdapter({
      url: "http://127.0.0.1:8080",
      number: "15550104",
      fetch: async () => response(400, { error: "bad recipient" }),
    });
    expect(
      await refused.send(input("signal", { recipients: "15550103" }))
    ).toMatchObject({ status: "discard" });
    const unavailable = createSignalNotificationAdapter({
      url: "http://127.0.0.1:8080",
      number: "15550104",
      fetch: async () => response(500, "boom"),
    });
    expect(
      await unavailable.send(input("signal", { recipients: "15550103" }))
    ).toMatchObject({ status: "retry" });
  });
});

describe("WhatsApp request contract", () => {
  it("POSTs Cloud API text to the current Graph version", async () => {
    const { fetcher, calls } = capture(
      response(200, { messages: [{ id: "wamid" }] })
    );
    const adapter = createWhatsAppNotificationAdapter({
      accessToken: "wa" + "-token",
      phoneNumberId: "123456789",
      fetch: fetcher,
    });
    await adapter.send(input("whatsapp", { to: "+15550103" }));
    expect(calls[0]!.url).toBe(
      "https://graph.facebook.com/v26.0/123456789/messages"
    );
    expect(headers(calls[0]!).authorization).toBe("Bearer wa-token");
    expect(body(calls[0]!)).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "15550103",
      type: "text",
      text: { preview_url: false, body: RENDERED },
    });
  });

  it("honours an explicit API version", async () => {
    const { fetcher, calls } = capture(response(200, { messages: [] }));
    const adapter = createWhatsAppNotificationAdapter({
      accessToken: "wa" + "-token",
      phoneNumberId: "1",
      apiVersion: "v25.0",
      fetch: fetcher,
    });
    await adapter.send(input("whatsapp", { to: "15550103" }));
    expect(calls[0]!.url).toBe("https://graph.facebook.com/v25.0/1/messages");
  });

  it("discards a closed window and retries a 500", async () => {
    const refused = createWhatsAppNotificationAdapter({
      accessToken: "t",
      phoneNumberId: "1",
      fetch: async () =>
        response(400, {
          error: { message: "Message failed to send", code: 131047 },
        }),
    });
    expect(
      await refused.send(input("whatsapp", { to: "15550103" }))
    ).toMatchObject({ status: "discard" });
    const unavailable = createWhatsAppNotificationAdapter({
      accessToken: "t",
      phoneNumberId: "1",
      fetch: async () => response(500, { error: { message: "boom" } }),
    });
    expect(
      await unavailable.send(input("whatsapp", { to: "15550103" }))
    ).toMatchObject({ status: "retry" });
  });
});

describe("LINE request contract", () => {
  it("POSTs push text with a deterministic retry key", async () => {
    const { fetcher, calls } = capture(response(200, {}));
    const adapter = createLineNotificationAdapter({
      channelAccessToken: "line-token",
      fetch: fetcher,
    });
    await adapter.send(input("line", { to: "U1234567890abcdef" }));
    expect(calls[0]!.url).toBe("https://api.line.me/v2/bot/message/push");
    expect(headers(calls[0]!).authorization).toBe("Bearer line-token");
    expect(headers(calls[0]!)["x-line-retry-key"]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/
    );
    expect(body(calls[0]!)).toEqual({
      to: "U1234567890abcdef",
      messages: [{ type: "text", text: RENDERED }],
    });
  });

  it("treats a repeated retry key as sent, a 429 as retry, and a 400 as terminal", async () => {
    const accepted = createLineNotificationAdapter({
      channelAccessToken: "t",
      fetch: async () =>
        response(409, { message: "retry key already accepted" }),
    });
    expect(await accepted.send(input("line", { to: "U1" }))).toEqual({
      status: "sent",
    });
    const busy = createLineNotificationAdapter({
      channelAccessToken: "t",
      fetch: async () => response(429, {}, { "retry-after": "7" }),
    });
    expect(await busy.send(input("line", { to: "U1" }))).toMatchObject({
      status: "retry",
      retryAfterMs: 7_000,
    });
    const refused = createLineNotificationAdapter({
      channelAccessToken: "t",
      fetch: async () => response(400, { message: "invalid to" }),
    });
    expect(await refused.send(input("line", { to: "U1" }))).toMatchObject({
      status: "discard",
    });
  });
});

describe("Zalo request contract", () => {
  it("POSTs to the official bot endpoint", async () => {
    const { fetcher, calls } = capture(response(200, { ok: true }));
    const adapter = createZaloNotificationAdapter({
      token: "bot-token",
      fetch: fetcher,
    });
    await adapter.send(input("zalo", { chatId: "chat-1" }));
    expect(calls[0]!.url).toBe(
      "https://bot-api.zaloplatforms.com/botbot-token/sendMessage"
    );
    expect(body(calls[0]!)).toEqual({ chat_id: "chat-1", text: RENDERED });
  });

  it("maps body-level retry and refusal codes", async () => {
    const busy = createZaloNotificationAdapter({
      token: "t",
      fetch: async () =>
        response(200, { ok: false, error_code: 429, description: "slow down" }),
    });
    expect(await busy.send(input("zalo", { chatId: "chat-1" }))).toMatchObject({
      status: "retry",
      retryAfterMs: 60_000,
    });
    const refused = createZaloNotificationAdapter({
      token: "t",
      fetch: async () =>
        response(200, { ok: false, error_code: 400, description: "bad chat" }),
    });
    expect(
      await refused.send(input("zalo", { chatId: "chat-1" }))
    ).toMatchObject({ status: "discard" });
  });
});

describe("Twilio request contract", () => {
  it("POSTs a form with Basic auth", async () => {
    const { fetcher, calls } = capture(response(201, { sid: "SM1" }));
    const adapter = createTwilioNotificationAdapter({
      accountSid: "AC123",
      authToken: "auth-token",
      from: "15550104",
      fetch: fetcher,
    });
    await adapter.send(input("twilio", { to: "+15550103" }));
    expect(calls[0]!.url).toBe(
      "https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json"
    );
    expect(headers(calls[0]!).authorization).toBe(
      `Basic ${Buffer.from("AC123:auth-token").toString("base64")}`
    );
    expect(Object.fromEntries(form(calls[0]!))).toEqual({
      To: "+15550103",
      From: "15550104",
      Body: RENDERED,
    });
  });

  it("discards a 400 and retries a 500", async () => {
    const refused = createTwilioNotificationAdapter({
      accountSid: "AC123",
      authToken: "t",
      from: "1",
      fetch: async () => response(400, { message: "invalid To" }),
    });
    expect(
      await refused.send(input("twilio", { to: "+15550103" }))
    ).toMatchObject({ status: "discard" });
    const unavailable = createTwilioNotificationAdapter({
      accountSid: "AC123",
      authToken: "t",
      from: "1",
      fetch: async () => response(500, "boom"),
    });
    expect(
      await unavailable.send(input("twilio", { to: "+15550103" }))
    ).toMatchObject({ status: "retry" });
  });
});

describe("BlueBubbles request contract", () => {
  it("POSTs text to the chat GUID with a stable temp GUID", async () => {
    const { fetcher, calls } = capture(
      response(200, { status: 200, data: { guid: "GUID" } })
    );
    const adapter = createBlueBubblesNotificationAdapter({
      url: "http://127.0.0.1:1234",
      password: "bb-pass",
      fetch: fetcher,
    });
    await adapter.send(
      input("bluebubbles", { chatGuid: "iMessage;-;+15550103" })
    );
    expect(calls[0]!.url).toBe(
      "http://127.0.0.1:1234/api/v1/message/text?password=bb-pass"
    );
    const sent = body(calls[0]!);
    expect(sent).toMatchObject({
      chatGuid: "iMessage;-;+15550103",
      message: RENDERED,
      method: "apple-script",
    });
    expect(sent.tempGuid).toMatch(/^[0-9a-f]{64}$/);
  });

  it("discards a platform-level error and retries a 500", async () => {
    const refused = createBlueBubblesNotificationAdapter({
      url: "http://127.0.0.1:1234",
      password: "p",
      fetch: async () => response(200, { status: 400, message: "no chat" }),
    });
    expect(
      await refused.send(input("bluebubbles", { chatGuid: "iMessage;-;1" }))
    ).toMatchObject({ status: "discard" });
    const unavailable = createBlueBubblesNotificationAdapter({
      url: "http://127.0.0.1:1234",
      password: "p",
      fetch: async () => response(500, "boom"),
    });
    expect(
      await unavailable.send(input("bluebubbles", { chatGuid: "iMessage;-;1" }))
    ).toMatchObject({ status: "retry" });
  });
});

describe("Synology Chat request contract", () => {
  it("POSTs a form field named payload containing JSON text", async () => {
    const { fetcher, calls } = capture(response(200, { success: true }));
    const adapter = createSynologyChatNotificationAdapter({ fetch: fetcher });
    await adapter.send(
      input("synology-chat", {
        url: "https://chat.example/webapi/entry.cgi?token=x",
      })
    );
    expect(headers(calls[0]!)["content-type"]).toBe(
      "application/x-www-form-urlencoded"
    );
    expect(Object.fromEntries(form(calls[0]!))).toEqual({
      payload: JSON.stringify({ text: RENDERED }),
    });
  });

  it("discards success:false and retries a 500", async () => {
    const refused = createSynologyChatNotificationAdapter({
      fetch: async () => response(200, { success: false }),
    });
    expect(
      await refused.send(
        input("synology-chat", { url: "https://chat.example/h" })
      )
    ).toMatchObject({ status: "discard" });
    const unavailable = createSynologyChatNotificationAdapter({
      fetch: async () => response(500, "boom"),
    });
    expect(
      await unavailable.send(
        input("synology-chat", { url: "https://chat.example/h" })
      )
    ).toMatchObject({ status: "retry" });
  });
});

describe("Twitch request contract", () => {
  it("POSTs a single-line message to Helix", async () => {
    const { fetcher, calls } = capture(
      response(200, { data: [{ message_id: "m1", is_sent: true }] })
    );
    const adapter = createTwitchNotificationAdapter({
      clientId: "client-id",
      userAccessToken: "user-token",
      senderId: "141981764",
      fetch: fetcher,
    });
    await adapter.send(input("twitch", { broadcasterId: "12826" }));
    expect(calls[0]!.url).toBe("https://api.twitch.tv/helix/chat/messages");
    expect(headers(calls[0]!).authorization).toBe("Bearer user-token");
    expect(headers(calls[0]!)["client-id"]).toBe("client-id");
    expect(body(calls[0]!)).toEqual({
      broadcaster_id: "12826",
      sender_id: "141981764",
      message: "Thebe Something needs you. thebe://goal/42",
    });
  });

  it("discards an unsent receipt and retries a 500", async () => {
    const refused = createTwitchNotificationAdapter({
      clientId: "c",
      userAccessToken: "t",
      senderId: "1",
      fetch: async () => response(200, { data: [{ is_sent: false }] }),
    });
    expect(
      await refused.send(input("twitch", { broadcasterId: "12826" }))
    ).toMatchObject({ status: "discard" });
    const unavailable = createTwitchNotificationAdapter({
      clientId: "c",
      userAccessToken: "t",
      senderId: "1",
      fetch: async () => response(500, "boom"),
    });
    expect(
      await unavailable.send(input("twitch", { broadcasterId: "12826" }))
    ).toMatchObject({ status: "retry" });
  });
});

describe("Apprise request contract", () => {
  it("POSTs the notice to a saved configuration key", async () => {
    const { fetcher, calls } = capture(response(200, { success: true }));
    const adapter = createAppriseNotificationAdapter({
      url: "https://apprise.example",
      fetch: fetcher,
    });
    await adapter.send(input("apprise", { token: "appriseTestKey" }));
    expect(calls[0]!.url).toBe("https://apprise.example/notify/appriseTestKey");
    expect(headers(calls[0]!).accept).toBe("application/json");
    expect(body(calls[0]!)).toEqual({
      title: "Thebe",
      body: RENDERED,
      type: "failure",
      format: "text",
    });
  });

  it("retries a 424 and discards a 400", async () => {
    const partial = createAppriseNotificationAdapter({
      url: "https://apprise.example",
      token: "k",
      fetch: async () => response(424, "one or more notifications failed"),
    });
    expect(await partial.send(input("apprise", {}))).toMatchObject({
      status: "retry",
    });
    const refused = createAppriseNotificationAdapter({
      url: "https://apprise.example",
      token: "k",
      fetch: async () => response(400, { error: "bad key" }),
    });
    expect(await refused.send(input("apprise", {}))).toMatchObject({
      status: "discard",
    });
  });
});

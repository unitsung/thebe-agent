import { createServer, type IncomingMessage, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createNotificationService } from "../../../../src/agent/communication/notifications/service.ts";
import { createNotificationSettingsStore } from "../../../../src/agent/communication/notifications/settings.ts";
import type {
  Notification,
  NotificationAdapter,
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
import { createMatrixNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/matrix.ts";
import { createMattermostNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/mattermost.ts";
import { createNextcloudTalkNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/nextcloud-talk.ts";
import { createNtfyNotificationAdapter } from "../../../../src/plugins/communication/notifications/push/ntfy.ts";
import { createSignalNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/signal.ts";
import { createSlackNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/slack.ts";
import { createTelegramNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/telegram.ts";
import { createSynologyChatNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/synology-chat.ts";
import { createTeamsNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/teams.ts";
import { createWebhookNotificationAdapter } from "../../../../src/plugins/communication/notifications/transport/webhook.ts";
import { createWecomNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/wecom.ts";
import { createZaloNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/zalo.ts";

type Received = {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
};

type Sink = {
  url: string;
  received: Received[];
  close: () => Promise<void>;
};

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        })
    )
  );
});

/** A real loopback HTTP server that records the request the outbox puts on the wire. */
async function sink(reply: {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
}): Promise<Sink> {
  const received: Received[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      received.push({
        method: request.method ?? "",
        url: request.url ?? "",
        headers: request.headers,
        body,
      });
      response.writeHead(reply.status ?? 200, {
        "content-type": "application/json",
        ...reply.headers,
      });
      response.end(reply.body ?? "");
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return {
    url: `http://127.0.0.1:${address.port}`,
    received,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

const notification: Notification = {
  id: "event-e2e",
  category: "attention",
  priority: "critical",
  title: "Thebe",
  body: "Something needs you.",
  deepLink: "thebe://goal/42",
  createdAt: "2026-11-14T10:00:00.000Z",
};

/** Sends through the real router and durable outbox, exactly as a production notice would. */
async function deliver(
  adapter: NotificationAdapter,
  source: string,
  address: Record<string, string>
): Promise<void> {
  const now = () => new Date("2026-11-14T10:00:00.000Z");
  const settings = createNotificationSettingsStore({ now });
  const target: NotificationTarget = {
    id: "target-e2e",
    channel: { source, thread: "target-e2e", address },
    categories: "all",
    enabled: true,
  };
  await settings.set({
    version: 1,
    targets: [target],
    criticalBypassesQuietHours: true,
    rateLimitPerHour: 0,
    updatedAt: now().toISOString(),
  });
  const service = createNotificationService({
    adapters: [adapter],
    settings,
    now,
    retryBaseMs: 1,
    pollIntervalMs: 1,
  });
  const result = await service.notify(notification);
  expect(result.targets).toEqual(["target-e2e"]);
  await service.flush();
}

function json(received: Received): Record<string, unknown> {
  return JSON.parse(received.body) as Record<string, unknown>;
}

function form(received: Received): URLSearchParams {
  return new URLSearchParams(received.body);
}

describe("mock-server end-to-end delivery", () => {
  it("webhook", async () => {
    const server = await sink({ status: 204 });
    await deliver(createWebhookNotificationAdapter(), "webhook", {
      url: `${server.url}/hook`,
    });
    expect(server.received).toHaveLength(1);
    expect(server.received[0]!.method).toBe("POST");
    expect(server.received[0]!.url).toBe("/hook");
    expect(json(server.received[0]!)).toMatchObject({
      version: 1,
      id: "event-e2e",
      deepLink: "thebe://goal/42",
    });
  });

  it("slack", async () => {
    const server = await sink({ body: "ok" });
    await deliver(createSlackNotificationAdapter(), "slack", {
      url: `${server.url}/slack`,
    });
    expect(server.received[0]!.url).toBe("/slack");
    expect(json(server.received[0]!)).toMatchObject({
      mrkdwn: true,
      unfurl_links: false,
    });
  });

  it("discord", async () => {
    const server = await sink({ body: '{"id":"123456789"}' });
    await deliver(createDiscordNotificationAdapter(), "discord", {
      url: `${server.url}/discord?thread_id=7&wait=false`,
    });
    expect(server.received[0]!.url).toBe("/discord?thread_id=7&wait=true");
    expect(json(server.received[0]!)).toMatchObject({
      allowed_mentions: { parse: [] },
    });
  });

  it("sends a Telegram notification through a host-configured local Bot API", async () => {
    const server = await sink({
      body: '{"ok":true,"result":{"message_id":123}}',
    });
    await deliver(
      createTelegramNotificationAdapter({
        botToken: "test-token",
        apiBase: server.url,
      }),
      "telegram",
      { chatId: "-100123", threadId: "7" }
    );
    expect(server.received[0]!.url).toBe("/bottest-token/sendMessage");
    expect(json(server.received[0]!)).toMatchObject({
      chat_id: "-100123",
      message_thread_id: 7,
      text: expect.stringContaining("thebe://goal/42"),
    });
  });

  it("teams", async () => {
    const server = await sink({ body: "1" });
    await deliver(createTeamsNotificationAdapter(), "teams", {
      url: `${server.url}/teams`,
    });
    expect(server.received[0]!.url).toBe("/teams");
    expect(json(server.received[0]!)).toMatchObject({
      "@type": "MessageCard",
      summary: "Thebe",
    });
  });

  it("googlechat", async () => {
    const server = await sink({ body: "{}" });
    await deliver(createGoogleChatNotificationAdapter(), "googlechat", {
      url: `${server.url}/googlechat`,
    });
    expect(server.received[0]!.url).toBe("/googlechat");
    expect(json(server.received[0]!)).toEqual({
      text: "Thebe\nSomething needs you.\nthebe://goal/42",
    });
  });

  it("mattermost", async () => {
    const server = await sink({ body: "ok" });
    await deliver(createMattermostNotificationAdapter(), "mattermost", {
      url: `${server.url}/mattermost`,
      channel: "town-square",
    });
    expect(server.received[0]!.url).toBe("/mattermost");
    expect(json(server.received[0]!)).toMatchObject({
      channel: "town-square",
      props: { disable_mentions: true },
    });
  });

  it("ntfy", async () => {
    const server = await sink({ body: '{"id":"m"}' });
    await deliver(createNtfyNotificationAdapter(), "ntfy", {
      url: server.url,
      topic: "ops",
      token: "tk_123",
    });
    expect(server.received[0]!.url).toBe("/");
    expect(server.received[0]!.headers.authorization).toBe("Bearer tk_123");
    expect(json(server.received[0]!)).toMatchObject({ topic: "ops" });
  });

  it("bark", async () => {
    const server = await sink({ body: '{"code":200}' });
    await deliver(createBarkNotificationAdapter(), "bark", {
      server: server.url,
      deviceKey: "unitTestBarkKey",
    });
    expect(server.received[0]!.url).toBe("/unitTestBarkKey");
    expect(json(server.received[0]!)).toMatchObject({
      level: "timeSensitive",
      url: "thebe://goal/42",
    });
  });

  it("feishu-webhook", async () => {
    const server = await sink({ body: '{"code":0}' });
    await deliver(
      createFeishuWebhookNotificationAdapter({ secret: "signing" + "-secret" }),
      "feishu-webhook",
      { url: `${server.url}/feishu` }
    );
    expect(server.received[0]!.url).toBe("/feishu");
    expect(json(server.received[0]!)).toMatchObject({ msg_type: "text" });
    expect(typeof json(server.received[0]!).sign).toBe("string");
  });

  it("dingtalk", async () => {
    const server = await sink({ body: '{"errcode":0}' });
    await deliver(createDingtalkNotificationAdapter(), "dingtalk", {
      url: `${server.url}/robot/send?access_token=abc`,
      secret: "SECxyz",
    });
    const url = new URL(server.received[0]!.url, "http://localhost");
    expect(url.pathname).toBe("/robot/send");
    expect(url.searchParams.get("access_token")).toBe("abc");
    expect(url.searchParams.get("sign")).toBeTruthy();
    expect(json(server.received[0]!)).toMatchObject({ msgtype: "markdown" });
  });

  it("wecom", async () => {
    const server = await sink({ body: '{"errcode":0}' });
    await deliver(createWecomNotificationAdapter(), "wecom", {
      url: `${server.url}/cgi-bin/webhook/send?key=x`,
    });
    expect(server.received[0]!.url).toBe("/cgi-bin/webhook/send?key=x");
    expect(json(server.received[0]!)).toMatchObject({ msgtype: "markdown" });
  });

  it("synology-chat", async () => {
    const server = await sink({ body: '{"success":true}' });
    await deliver(createSynologyChatNotificationAdapter(), "synology-chat", {
      url: `${server.url}/webapi/entry.cgi?token=x`,
    });
    expect(server.received[0]!.url).toBe("/webapi/entry.cgi?token=x");
    expect(
      JSON.parse(form(server.received[0]!).get("payload") ?? "{}")
    ).toEqual({ text: "Thebe\n\nSomething needs you.\n\nthebe://goal/42" });
  });

  it("gotify", async () => {
    const server = await sink({ body: '{"id":1}' });
    await deliver(
      createGotifyNotificationAdapter({ url: server.url }),
      "gotify",
      { token: "unitTestGotifyToken" }
    );
    expect(server.received[0]!.url).toBe("/message");
    expect(server.received[0]!.headers["x-gotify-key"]).toBe(
      "unitTestGotifyToken"
    );
  });

  it("apprise", async () => {
    const server = await sink({ body: '{"success":true}' });
    await deliver(
      createAppriseNotificationAdapter({ url: server.url }),
      "apprise",
      { token: "appriseTestKey" }
    );
    expect(server.received[0]!.url).toBe("/notify/appriseTestKey");
    expect(json(server.received[0]!)).toMatchObject({
      title: "Thebe",
      type: "failure",
    });
  });

  it("matrix", async () => {
    const server = await sink({ body: '{"event_id":"$e"}' });
    await deliver(
      createMatrixNotificationAdapter({
        homeserverUrl: server.url,
        accessToken: "matrix" + "-token",
      }),
      "matrix",
      { roomId: "!ops:matrix.example" }
    );
    expect(server.received[0]!.method).toBe("PUT");
    expect(server.received[0]!.url).toMatch(
      /^\/_matrix\/client\/v3\/rooms\/!ops%3Amatrix\.example\/send\/m\.room\.message\/[0-9a-f]{64}$/
    );
    expect(server.received[0]!.headers.authorization).toBe(
      "Bearer matrix-token"
    );
  });

  it("nextcloud-talk", async () => {
    const server = await sink({
      body: '{"ocs":{"meta":{"statuscode":200}}}',
    });
    await deliver(
      createNextcloudTalkNotificationAdapter({
        url: server.url,
        botSecret: "bot-secret",
      }),
      "nextcloud-talk",
      { roomToken: "room-1" }
    );
    expect(server.received[0]!.url).toBe(
      "/ocs/v2.php/apps/spreed/api/v1/bot/room-1/message"
    );
    expect(server.received[0]!.headers["ocs-apirequest"]).toBe("true");
    expect(
      server.received[0]!.headers["x-nextcloud-talk-bot-signature"]
    ).toBeTruthy();
  });

  it("signal", async () => {
    const server = await sink({ status: 201, body: '{"timestamp":1}' });
    await deliver(
      createSignalNotificationAdapter({
        url: server.url,
        number: "15550104",
      }),
      "signal",
      { recipients: "15550103,15550102" }
    );
    expect(server.received[0]!.url).toBe("/v2/send");
    expect(json(server.received[0]!)).toMatchObject({
      number: "15550104",
      recipients: ["15550103", "15550102"],
    });
  });

  it("zalo", async () => {
    const server = await sink({ body: '{"ok":true}' });
    await deliver(
      createZaloNotificationAdapter({
        token: "bot-token",
        apiBaseUrl: server.url,
      }),
      "zalo",
      { chatId: "chat-1" }
    );
    expect(server.received[0]!.url).toBe("/botbot-token/sendMessage");
    expect(json(server.received[0]!)).toMatchObject({ chat_id: "chat-1" });
  });

  it("bluebubbles", async () => {
    const server = await sink({ body: '{"status":200}' });
    await deliver(
      createBlueBubblesNotificationAdapter({
        url: server.url,
        password: "bb-pass",
      }),
      "bluebubbles",
      { chatGuid: "iMessage;-;+15550103" }
    );
    expect(server.received[0]!.url).toBe(
      "/api/v1/message/text?password=bb-pass"
    );
    expect(json(server.received[0]!)).toMatchObject({
      chatGuid: "iMessage;-;+15550103",
      method: "apple-script",
    });
  });
});

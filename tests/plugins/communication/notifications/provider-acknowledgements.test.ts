import { describe, expect, it, vi } from "vitest";
import type { NotificationSendInput } from "../../../../src/agent/communication/notifications/types.ts";
import { createDiscordNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/discord.ts";
import { createTelegramNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/telegram.ts";
import { createWhatsAppNotificationAdapter } from "../../../../src/plugins/communication/notifications/messaging/whatsapp.ts";
import { createNtfyNotificationAdapter } from "../../../../src/plugins/communication/notifications/push/ntfy.ts";
import { createPushoverNotificationAdapter } from "../../../../src/plugins/communication/notifications/push/pushover.ts";
import { createSlackNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/slack.ts";

function input(
  source: string,
  address: Record<string, string>
): NotificationSendInput {
  return {
    idempotencyKey: "test-id",
    notification: {
      id: "event-1",
      category: "attention",
      priority: "critical",
      title: "提醒",
      body: "告警🚨".repeat(2500),
      createdAt: "2026-11-14T10:00:00.000Z",
    },
    target: {
      id: "test",
      channel: { source, thread: "test", address },
      categories: "all",
      enabled: true,
    },
  };
}

describe("provider acknowledgements", () => {
  const url = "https://provider.example/notify";
  const invalid = { status: "unknown", reason: "provider_response_invalid" };

  it.each([
    [200, { status: "unknown" }],
    [403, { status: "discard" }],
    [429, { status: "retry", retryAfterMs: 11000 }],
    [503, { status: "retry", retryAfterMs: 11000 }],
  ] as const)(
    "keeps the HTTP %i outcome when reading a receipt fails",
    async (status, expected) => {
      const fetch = async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError("terminated"));
            },
          }),
          { status, headers: { "retry-after": "11" } }
        );
      for (const adapter of [
        createSlackNotificationAdapter({ fetch }),
        createPushoverNotificationAdapter({ token: "fixture", fetch }),
      ]) {
        expect(
          await adapter.send(input(adapter.id, { url, user: "a".repeat(30) })),
          adapter.id
        ).toMatchObject(expected);
      }
    }
  );

  it.each([
    { ok: true },
    { ok: true, result: { message_id: "invalid" } },
    { ok: true, error_code: 429, result: { message_id: 1 } },
  ])("requires a consistent Telegram receipt for %j", async (body) => {
    const adapter = createTelegramNotificationAdapter({
      botToken: "fixture",
      fetch: async () => Response.json(body),
    });
    expect(await adapter.send(input(adapter.id, { chatId: "123" }))).toEqual(
      invalid
    );
  });

  it.each([
    { messages: [] },
    { messages: [{ id: " " }] },
    { messages: [{ id: "wamid" }], error: { code: 131047 } },
  ])("requires a consistent WhatsApp receipt for %j", async (body) => {
    const adapter = createWhatsAppNotificationAdapter({
      accessToken: "fixture",
      phoneNumberId: "123456789",
      fetch: async () => Response.json(body),
    });
    expect(await adapter.send(input(adapter.id, { to: "15550103" }))).toEqual(
      invalid
    );
  });

  it("does not count a proxy sign-in page as acceptance", async () => {
    const fetch = async () => new Response("<html>sign in</html>");
    for (const adapter of [
      createTelegramNotificationAdapter({ botToken: "fixture", fetch }),
      createWhatsAppNotificationAdapter({
        accessToken: "fixture",
        phoneNumberId: "123456789",
        fetch,
      }),
      createNtfyNotificationAdapter({ fetch }),
      createSlackNotificationAdapter({ fetch }),
      createDiscordNotificationAdapter({ fetch }),
    ]) {
      expect(
        await adapter.send(
          input(adapter.id, { url, chatId: "123", to: "15550103" })
        ),
        adapter.id
      ).toEqual(invalid);
    }
  });

  it("requires Discord to return a message after requesting confirmation", async () => {
    const adapter = createDiscordNotificationAdapter({
      fetch: async () => new Response(null, { status: 204 }),
    });
    expect(await adapter.send(input(adapter.id, { url }))).toEqual(invalid);
  });

  it("keeps a whole deep link when shortening long Discord and Telegram messages", async () => {
    const link = "thebe://goal/42";
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ ok: true, result: { message_id: 123 }, id: "123" })
    );
    for (const adapter of [
      createDiscordNotificationAdapter({ fetch }),
      createTelegramNotificationAdapter({ fetch, botToken: "fixture" }),
    ]) {
      const notice = input(adapter.id, { url, chatId: "123" });
      const limit = adapter.id === "discord" ? 2000 : 4096;
      for (const deepLink of [link, link.repeat(500)]) {
        notice.notification.deepLink = deepLink;
        await adapter.send(notice);
        const body = JSON.parse(String(fetch.mock.calls.at(-1)![1]?.body));
        const content = body.content ?? body.text;
        expect(content.length).toBeLessThanOrEqual(limit);
        expect(content).toBe(Buffer.from(content).toString());
        if (deepLink === link) expect(content.endsWith(link)).toBe(true);
        else expect(content).not.toContain("thebe://");
      }
    }
  });

  it("preserves ntfy proxy paths and limits the message by UTF-8 bytes", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ id: "m1", topic: "ops" })
    );
    const adapter = createNtfyNotificationAdapter({ fetch });
    expect(
      await adapter.send(input(adapter.id, { url: url + "/ops" }))
    ).toEqual({ status: "sent" });
    const [server, request] = fetch.mock.calls[0]!;
    expect(server).toBe(url);
    const { message, topic } = JSON.parse(String(request?.body));
    expect(topic).toBe("ops");
    expect(message).toMatch(/^提醒\n\n告警🚨.*…$/u);
    expect(Buffer.byteLength(message)).toBeLessThanOrEqual(4096);
    expect(message).toBe(Buffer.from(message).toString());
  });

  it("counts JSON escapes toward the ntfy request limit", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ id: "m1", topic: "ops" })
    );
    const adapter = createNtfyNotificationAdapter({ fetch });
    const notice = input(adapter.id, { topic: "ops" });
    notice.notification.body = '"'.repeat(4096);
    await adapter.send(notice);
    const body = String(fetch.mock.calls[0]![1]?.body);
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(8192);
    expect(JSON.parse(body).message).toMatch(/^提醒\n\n"+…$/u);

    notice.notification.title = "A";
    notice.notification.body = '"'.repeat(4016) + "a".repeat(76) + "\0";
    await adapter.send(notice);
    const escaped = String(fetch.mock.calls[1]![1]?.body);
    expect(Buffer.byteLength(escaped)).toBeLessThanOrEqual(8192);
    expect(Buffer.byteLength(JSON.parse(escaped).message)).toBeLessThanOrEqual(
      4096
    );
  });

  it("does not accept an ntfy receipt for a different destination", async () => {
    const adapter = createNtfyNotificationAdapter({
      fetch: async () => Response.json({ id: "m1", topic: "wrong" }),
    });
    expect(await adapter.send(input(adapter.id, { topic: "ops" }))).toEqual(
      invalid
    );
  });
});

describe("Telegram Bot API", () => {
  const notice = input("telegram", {
    chatId: "-100123",
    threadId: "7",
    apiBase: "https://ignored.example",
  });

  it("uses only the host's API endpoint and keeps the topic id", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ ok: true, result: { message_id: 1 } })
    );
    const adapter = createTelegramNotificationAdapter({
      apiBase: "http://127.0.0.1:8081/proxy/",
      botToken: "123:token",
      fetch,
    });
    expect(await adapter.send(notice)).toEqual({ status: "sent" });
    const [url, request] = fetch.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:8081/proxy/bot123:token/sendMessage");
    expect(JSON.parse(String(request?.body))).toMatchObject({
      chat_id: "-100123",
      message_thread_id: 7,
    });
  });

  it.each([
    "http://bot.example",
    "https://bot.example/?query=x",
    "https://bot.example/#anchor",
    "https://user@host.example",
    "file:///tmp",
  ])("rejects invalid base %s before sending", async (apiBase) => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const adapter = createTelegramNotificationAdapter({
      apiBase,
      botToken: "fixture",
      fetch,
    });
    expect(await adapter.send(notice)).toMatchObject({ status: "discard" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses an invalid topic instead of posting to the main chat", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const adapter = createTelegramNotificationAdapter({
      botToken: "fixture",
      fetch,
    });
    const invalid = input("telegram", { chatId: "-100123", threadId: "topic" });
    expect(adapter.accepts(invalid.target.channel)).toBe(false);
    expect(await adapter.send(invalid)).toMatchObject({ status: "discard" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    [503, 503, "retry"],
    [200, 502, "retry"],
    [200, 403, "discard"],
    [429, 429, "retry"],
  ] as const)(
    "classifies HTTP %i with Telegram code %i without disclosing the response",
    async (status, error_code, expected) => {
      const adapter = createTelegramNotificationAdapter({
        botToken: "fixture",
        fetch: async () =>
          Response.json(
            { ok: false, error_code, description: "sensitive details" },
            { status, headers: { "retry-after": "11" } }
          ),
      });
      const result = await adapter.send(notice);
      expect(result).toMatchObject({
        status: expected,
        reason: expect.stringContaining(String(error_code)),
      });
      expect(JSON.stringify(result)).not.toContain("sensitive");
      if (status === 429) expect(result).toMatchObject({ retryAfterMs: 11000 });
    }
  );
});

import { describe, expect, it } from "vitest";
import type { NotificationSendInput } from "../../../../src/agent/communication/notifications/types.ts";
import { createBarkNotificationAdapter } from "../../../../src/plugins/communication/notifications/push/bark.ts";
import { createDingtalkNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/dingtalk.ts";
import { createFeishuWebhookNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/feishu-webhook.ts";
import { createWecomNotificationAdapter } from "../../../../src/plugins/communication/notifications/workplace/wecom.ts";

function notice(
  source: string,
  address: Record<string, string>
): NotificationSendInput {
  return {
    notification: {
      id: "approval",
      category: "attention",
      priority: "critical",
      title: "审批请求",
      body: "请核对服务状态。",
      deepLink: "thebe://approval/1",
      createdAt: "2026-12-29T00:00:00Z",
    },
    target: {
      id: "test",
      channel: { source, thread: "test", address },
      categories: "all",
      enabled: true,
    },
    idempotencyKey: "approval-test",
  };
}

const url = "https://example.test/robot";
const channels = [
  {
    source: "dingtalk",
    create: createDingtalkNotificationAdapter,
    accepted: { errcode: "0" },
    refused: { errcode: "310000" },
    address: { url },
  },
  {
    source: "feishu-webhook",
    create: createFeishuWebhookNotificationAdapter,
    accepted: { StatusCode: 0 },
    refused: { code: 9499 },
    address: { url },
  },
  {
    source: "wecom",
    create: createWecomNotificationAdapter,
    accepted: { errcode: 0 },
    refused: { errcode: 81013 },
    address: { url },
  },
  {
    source: "bark",
    create: createBarkNotificationAdapter,
    accepted: { code: 200 },
    refused: { code: 400 },
    address: { deviceKey: "unitTestBarkKey" },
  },
] as const;

describe.each(channels)(
  "$source delivery receipt",
  ({ source, create, address, accepted, refused }) => {
    const input = notice(source, address);
    it("requires provider confirmation to consider a 2xx accepted", async () => {
      const valid = create({ fetch: async () => Response.json(accepted) });
      expect(await valid.send(input)).toEqual({ status: "sent" });
      for (const body of [
        "",
        "<html>proxy</html>",
        "{}",
        '{"errcode":false,"code":null}',
      ]) {
        const ambiguous = create({ fetch: async () => new Response(body) });
        expect(await ambiguous.send(input)).toMatchObject({
          status: "unknown",
        });
      }
    });

    it("honors HTTP throttling even if the body resembles a success", async () => {
      const adapter = create({
        fetch: async () =>
          Response.json(accepted, {
            status: 429,
            headers: { "retry-after": "17" },
          }),
      });
      expect(await adapter.send(input)).toMatchObject({
        status: "retry",
        retryAfterMs: 17_000,
      });
    });

    it("rejects a 200 business error without copying provider text", async () => {
      const privateText = "sensitive-webhook-url";
      const adapter = create({
        fetch: async () =>
          Response.json({
            ...refused,
            errmsg: privateText,
            message: privateText,
            msg: privateText,
          }),
      });
      const attempt = await adapter.send(input);
      expect(attempt.status).toBe("discard");
      expect(JSON.stringify(attempt)).not.toContain(privateText);
    });
  }
);

it("backs off when the HTTP response succeeds but the provider is busy", async () => {
  const [ding, feishu, wecom, bark] = channels;
  for (const [channel, receipt, delay] of [
    [ding, { errcode: "410100" }, 600_000],
    [ding, { errcode: -1 }, undefined],
    [feishu, { code: 11233 }, 60_000],
    [wecom, { errcode: 45033 }, 60_000],
    [wecom, { errcode: -1 }, undefined],
    [bark, { code: 503 }, undefined],
  ] as const) {
    const adapter = channel.create({
      fetch: async () => Response.json(receipt),
    });
    const result = await adapter.send(notice(channel.source, channel.address));
    expect(result).toMatchObject({
      status: "retry",
      ...(delay ? { retryAfterMs: delay } : {}),
    });
  }
});

const wecomApp = {
  corpId: "corp",
  corpSecret: "private",
  agentId: "1000002",
};

it.each([400, 429])(
  "honors the Feishu gateway reset header on HTTP %i",
  async (status) => {
    const adapter = createFeishuWebhookNotificationAdapter({
      fetch: async () =>
        Response.json(
          { code: 99991400 },
          {
            status,
            headers: { "x-ogw-ratelimit-reset": "52" },
          }
        ),
    });
    expect(await adapter.send(notice("feishu-webhook", { url }))).toMatchObject(
      {
        status: "retry",
        retryAfterMs: 52_000,
      }
    );
  }
);

it("retries a WeCom token timeout before any message could have been sent", async () => {
  const adapter = createWecomNotificationAdapter({
    ...wecomApp,
    fetch: async () => {
      throw new DOMException("private", "TimeoutError");
    },
  });
  const attempt = await adapter.send(notice("wecom", { toUser: "member" }));
  expect(attempt.status).toBe("retry");
  expect(JSON.stringify(attempt)).not.toContain("private");
});

it("does not use a token from an unsuccessful WeCom response", async () => {
  const requests: string[] = [];
  const adapter = createWecomNotificationAdapter({
    ...wecomApp,
    fetch: async (url) => {
      requests.push(new URL(String(url)).pathname);
      return Response.json({
        errcode: 40013,
        errmsg: "private",
        access_token: "invalid",
      });
    },
  });
  const attempt = await adapter.send(notice("wecom", { toUser: "member" }));
  expect(requests).toEqual(["/cgi-bin/gettoken"]);
  expect(attempt.status).toBe("discard");
  expect(JSON.stringify(attempt)).not.toContain("private");
});

it("refreshes an expired WeCom token and flags partially rejected recipients without replay", async () => {
  const tokens: string[] = [];
  const adapter = createWecomNotificationAdapter({
    ...wecomApp,
    fetch: async (request) => {
      const url = new URL(String(request));
      if (url.pathname === "/cgi-bin/gettoken") {
        return Response.json({
          errcode: 0,
          access_token: "token-" + tokens.length,
          expires_in: 7200,
        });
      }
      tokens.push(url.searchParams.get("access_token") ?? "");
      return Response.json(
        tokens.length === 1
          ? { errcode: 42001 }
          : { errcode: 0, unlicenseduser: "private" }
      );
    },
  });
  const input = notice("wecom", { toUser: "member|private" });
  expect(await adapter.send(input)).toMatchObject({ status: "retry" });
  const result = await adapter.send(input);
  expect(tokens).toEqual(["token-0", "token-1"]);
  expect(result.status).toBe("unknown");
  expect(JSON.stringify(result)).not.toContain("private");
});

it("never silently reroutes an invalid DingTalk URL to the host default", async () => {
  const adapter = createDingtalkNotificationAdapter({
    webhookUrl: "https://example.test/fallback",
    fetch: async () => Response.json({ errcode: 0 }),
  });
  const input = notice("dingtalk", { url: "not-a-url" });
  expect(adapter.accepts(input.target.channel)).toBe(false);
  expect(await adapter.send(input)).toMatchObject({ status: "discard" });
});

it.each(["robot", "app"])(
  "keeps WeCom %s content within its UTF-8 budget without cutting the link",
  async (mode) => {
    const input = notice(
      "wecom",
      mode === "app" ? { toUser: "member" } : { url }
    );
    input.notification.body = "部署完成🟢".repeat(600);
    let content = "";
    const adapter = createWecomNotificationAdapter({
      ...wecomApp,
      fetch: async (_, init) => {
        if (init?.method === "GET")
          return Response.json({
            errcode: 0,
            access_token: "app-token",
            expires_in: 7200,
          });
        const request = JSON.parse(String(init?.body));
        content = request[request.msgtype].content;
        return Response.json({ errcode: 0 });
      },
    });
    expect(await adapter.send(input)).toEqual({ status: "sent" });
    expect(content).toContain("部署完成🟢");
    expect(content).toContain("thebe://approval/1");
    expect(Buffer.byteLength(content)).toBeLessThanOrEqual(
      mode === "app" ? 2048 : 4096
    );
    expect(Buffer.from(content).toString()).toBe(content);
  }
);

it.each([
  { channel: channels[0], limit: 20_000 },
  { channel: channels[1], limit: 20_000 },
  { channel: channels[3], limit: 4096 },
])(
  "limits the encoded $channel.source request and preserves the link",
  async ({ channel, limit }) => {
    const input = notice(channel.source, channel.address);
    input.notification.body = '部署完成🟢"'.repeat(1500);
    let body = "";
    const adapter = channel.create({
      fetch: async (_, init) => {
        body = String(init?.body);
        return Response.json(channel.accepted);
      },
    });
    expect(await adapter.send(input)).toEqual({ status: "sent" });
    expect(body).toContain("部署完成🟢");
    expect(body).toContain("thebe://approval/1");
    expect(Buffer.byteLength(body)).toBeLessThanOrEqual(limit);
  }
);

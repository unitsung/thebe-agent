import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createImIntegration } from "../../../../src/app/channels/im.ts";
import { createWechatNotificationAdapter } from "../../../../src/plugins/communication/notifications/im.ts";
import type { NotificationSendInput } from "../../../../src/agent/communication/notifications/types.ts";

it("retries when the gateway cannot start and rejects an empty destination", async () => {
  const im = createImIntegration({
    agent: { askMainSession: async () => ({ text: "unused" }) },
  });
  const start = vi.spyOn(im, "start").mockRejectedValue(new Error("offline"));
  const adapter = createWechatNotificationAdapter(im);
  const channel = {
    source: "wechat",
    thread: "wx",
    address: { accountId: " " },
  };
  expect(adapter.accepts(channel)).toBe(false);
  channel.address.accountId = "im-wechat-1";
  expect(adapter.accepts(channel)).toBe(true);
  expect(
    await adapter.send({
      target: { id: "wx", enabled: true, categories: "all", channel },
      notification: {
        id: "n",
        category: "attention",
        priority: "normal",
        createdAt: new Date().toISOString(),
        title: "Thebe",
        body: "通知",
      },
      idempotencyKey: "n:wx",
    })
  ).toEqual({ status: "retry", reason: "im_unavailable" });
  expect(start).toHaveBeenCalledOnce();
});

it("routes notices only to the QR owner across restarts without granting session access", async () => {
  const dir = await mkdtemp(join(tmpdir(), "thebe-wechat-"));
  const askMainSession = vi.fn(async () => ({ text: "unused" }));
  const sent: unknown[] = [];
  let deliver = false;
  let polls = 0;
  let expired = false;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith("/get_bot_qrcode"))
      return Response.json({
        qrcode: "key",
        qrcode_img_content: "https://example.test/qr",
      });
    if (path.endsWith("/get_qrcode_status"))
      return Response.json({
        status: "confirmed",
        bot_token: "secret",
        ilink_user_id: "owner",
        ilink_bot_id: "bot",
      });
    if (path.endsWith("/sendmessage")) {
      sent.push(JSON.parse(String(init?.body)).msg);
      return Response.json(expired ? { ret: -14, errcode: -14 } : { ret: 0 });
    }
    polls++;
    if (deliver) {
      deliver = false;
      return Response.json({
        ret: 0,
        get_updates_buf: "next",
        msgs: ["owner", "owner", "other"].map((from, i) => ({
          message_id: String(i + 1),
          message_type: 1,
          from_user_id: from,
          context_token: "private-" + i,
          item_list: [{ type: 1, text_item: { text: "hello" } }],
        })),
      });
    }
    return new Promise((_, reject) =>
      init?.signal?.addEventListener("abort", () =>
        reject(new Error("stopped"))
      )
    );
  };
  const open = () =>
    createImIntegration({ dir, agent: { askMainSession }, fetch });
  let im = open();
  try {
    await im.start();
    const login = await im.beginLogin({ platform: "wechat" });
    const { accountId } = await im.pollLogin(login.id);
    expect(accountId).toBeTruthy();
    const input: NotificationSendInput = {
      target: {
        id: "wx",
        enabled: true,
        categories: "all",
        channel: {
          source: "wechat",
          thread: "wx",
          address: { accountId: accountId! },
        },
      },
      notification: {
        id: "n",
        category: "attention",
        priority: "normal",
        createdAt: new Date().toISOString(),
        title: "Thebe",
        body: "通知",
        deepLink: "thebe://ticket/1",
      },
      idempotencyKey: "n:wx",
    };
    const send = () => createWechatNotificationAdapter(im).send(input);
    expect(await send()).toEqual({
      status: "discard",
      reason: "no_owner_context",
    });
    await im.stop();
    deliver = true;
    polls = 0;
    im = open();
    await im.start();
    await vi.waitFor(() => expect(polls).toBeGreaterThan(1));
    await im.stop();
    im = open();
    expect(await send()).toEqual({ status: "sent" });
    expect(await send()).toEqual({ status: "sent" });
    expect(sent).toEqual([
      expect.objectContaining({
        to_user_id: "owner",
        context_token: "private-1",
        client_id: "n:wx",
        item_list: [
          { type: 1, text_item: { text: "Thebe\n\n通知\n\nthebe://ticket/1" } },
        ],
      }),
    ]);
    expect(askMainSession).not.toHaveBeenCalled();
    expect(JSON.stringify(await im.status())).not.toContain("private-");
    expired = true;
    input.idempotencyKey = "new:wx";
    expect(await send()).toEqual({
      status: "discard",
      reason: "session_expired",
    });
    await im.removeChannel(accountId!);
    expect(await send()).toEqual({
      status: "discard",
      reason: "unknown_im_account",
    });
    expect(sent).toHaveLength(2);
  } finally {
    await im.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

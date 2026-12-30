import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { afterEach, describe, expect, it } from "vitest";
import type { NotificationSendInput } from "../../../../../src/agent/communication/notifications/types.ts";
import { createSmtpNotificationAdapter } from "../../../../../src/plugins/communication/notifications/transport/smtp.ts";

const notice: NotificationSendInput = {
  idempotencyKey: "smtp-protocol-test",
  target: {
    id: "test",
    channel: {
      source: "smtp",
      thread: "ops",
      address: { to: "one@example.test, two@example.test" },
    },
    categories: "all",
    enabled: true,
  },
  notification: {
    id: "event",
    category: "attention",
    priority: "critical",
    title: "双语测试 🚨".repeat(20),
    body: "Please check your server.",
    createdAt: "2026-11-14T10:00:00.000Z",
  },
};

const servers: Array<ReturnType<typeof createServer>> = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.close();
    await once(server, "close");
  }
});

async function smtp(
  options: { reply?: string; loginOnly?: boolean; bare?: boolean } = {}
) {
  const message: string[] = [];
  const server = createServer((socket) => {
    const reader = createInterface({ input: socket, crlfDelay: Infinity });
    let data = false;
    socket.write("220 mail.test\r\n");
    reader.on("line", (line) => {
      if (data) {
        if (line !== ".") {
          message.push(line);
          return;
        }
        data = false;
        socket.end(options.reply ?? "250 accepted\r\n");
      } else if (line.startsWith("EHLO ")) {
        socket.write(
          options.loginOnly
            ? "250-mail.test\r\n250 AUTH LOGIN\r\n"
            : "250 mail.test\r\n"
        );
      } else if (line === "AUTH LOGIN") {
        socket.write("334 VXNlcm5hbWU6\r\n");
      } else if (line === Buffer.from("user").toString("base64")) {
        socket.write("334 UGFzc3dvcmQ6\r\n");
      } else if (line === Buffer.from("fixture").toString("base64")) {
        socket.write("235 authenticated\r\n");
      } else if (line.startsWith("MAIL FROM:") || line.startsWith("RCPT TO:")) {
        socket.write(options.bare ? "250\r\n" : "250 ok\r\n");
      } else if (line === "DATA") {
        data = true;
        socket.write("354 send message\r\n");
      } else if (line !== "QUIT") {
        socket.write("500 command not recognized\r\n");
      }
    });
  });
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  const credentials = options.loginOnly ? "user:fixture@" : "";
  const adapter = createSmtpNotificationAdapter({
    url: `smtp://${credentials}127.0.0.1:${address.port}?starttls=false`,
    from: "thebe@example.test",
    timeoutMs: 1500,
  });
  return { adapter, message };
}

describe("SMTP protocol", () => {
  it("does not accept an incomplete response after DATA", async () => {
    const { adapter } = await smtp({ reply: "250 queued" });
    expect(await adapter.send(notice)).toMatchObject({ status: "unknown" });
  });

  it("accepts a complete numeric reply without optional text", async () => {
    const { adapter } = await smtp({ bare: true, reply: "250\r\n" });
    expect(await adapter.send(notice)).toEqual({ status: "sent" });
  });

  it.each([
    [451, "retry"],
    [554, "discard"],
  ] as const)(
    "classifies SMTP %i without exposing recipient details",
    async (code, status) => {
      const { adapter } = await smtp({
        reply: `${code} server echoed one@example.test\r\n`,
      });
      const result = await adapter.send(notice);
      expect(result).toMatchObject({
        status,
        reason: expect.stringContaining(String(code)),
      });
      expect(JSON.stringify(result)).not.toContain("example.test");
    }
  );

  it("uses LOGIN directly when the server only advertises LOGIN", async () => {
    const { adapter } = await smtp({ loginOnly: true });
    expect(await adapter.send(notice)).toEqual({ status: "sent" });
  });

  it("folds long Unicode subjects into decodable MIME words", async () => {
    const { adapter, message } = await smtp();
    expect(await adapter.send(notice)).toEqual({ status: "sent" });
    const lines = message.filter((line) => line.includes("=?UTF-8?B?"));
    const decoded = lines.map((line) => {
      expect(line.length).toBeLessThanOrEqual(76);
      const encoded = line.match(/=\?UTF-8\?B\?(.+)\?=$/);
      return Buffer.from(encoded![1]!, "base64").toString("utf8");
    });
    expect(decoded.join("")).toBe(notice.notification.title);
  });

  it("reports malformed URL credentials as configuration errors", async () => {
    const adapter = createSmtpNotificationAdapter({
      url: "smtp://user:%xx@localhost:1",
      from: "thebe@example.test",
    });
    expect(await adapter.send(notice)).toMatchObject({ status: "discard" });
  });

  it("rejects the entire list if some recipients cannot be delivered", () => {
    const adapter = createSmtpNotificationAdapter({
      url: "smtp://localhost",
      from: "thebe@example.test",
    });
    for (const to of [
      "one@example.test, invalid",
      Array.from({ length: 21 }, (_, i) => `${i}@example.test`).join(","),
    ]) {
      expect(
        adapter.accepts({ ...notice.target.channel, address: { to } })
      ).toBe(false);
    }
  });
});

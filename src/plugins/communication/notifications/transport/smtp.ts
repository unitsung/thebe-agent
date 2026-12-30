import { createHash } from "node:crypto";
import { connect as netConnect, isIP, type Socket } from "node:net";
import { connect as tlsConnect, type TLSSocket } from "node:tls";
import type {
  NotificationAdapter,
  NotificationSendInput,
} from "../../../../agent/communication/notifications/types.ts";
import type { ChannelRef } from "../../../../agent/events/sources/types.ts";
import { addressValue, truncate } from "../shared.ts";

const MAX_BODY = 100_000;
const MAILBOX = /^[^@,\s<>]+@[^@,\s<>]+$/;

type SmtpResponse = { code: number; lines: string[] };

/**
 * Minimal SMTP delivery for people who already run a mail server. It supports implicit TLS (`smtps://`)
 * and STARTTLS (`smtp://`), AUTH PLAIN/LOGIN, and plain UTF-8 text. No dependency, no HTML templates, and
 * no credentials in the settings file: `THEBE_SMTP_URL` and `THEBE_SMTP_FROM` are host configuration.
 */
export function createSmtpNotificationAdapter(options: {
  url: string;
  from: string;
  timeoutMs?: number;
}): NotificationAdapter {
  const timeoutMs = options.timeoutMs ?? 15_000;
  return {
    id: "smtp",
    capabilities: { proactive: true, markdown: false, maxTextLength: MAX_BODY },
    accepts(channel: ChannelRef): boolean {
      return mailboxes(channel.address).length > 0;
    },
    async send(input: NotificationSendInput) {
      const to = mailboxes(input.target.channel.address);
      if (to.length === 0)
        return { status: "discard", reason: "mail_to_missing" };
      if (!MAILBOX.test(options.from.trim())) {
        return { status: "discard", reason: "smtp_from_invalid" };
      }
      try {
        await deliver(options.url, options.from.trim(), to, input, timeoutMs);
        return { status: "sent" };
      } catch (error) {
        if (error instanceof SmtpConfigError) {
          return { status: "discard", reason: error.message };
        }
        if (error instanceof SmtpRefusal) {
          return {
            status: error.code >= 500 ? "discard" : "retry",
            reason: error.message,
          };
        }
        if (error instanceof SmtpInterrupted) {
          return { status: "unknown", reason: error.message };
        }
        return { status: "retry", reason: "smtp_connection_failed" };
      }
    },
  };
}

async function deliver(
  rawUrl: string,
  from: string,
  to: string[],
  input: NotificationSendInput,
  timeoutMs: number
): Promise<void> {
  const config = parseSmtpUrl(rawUrl);
  let socket: Socket | TLSSocket;
  const secure = config.secure;
  const tlsHost = isIP(config.host)
    ? { host: config.host }
    : { host: config.host, servername: config.host };
  socket = secure
    ? tlsConnect({
        ...tlsHost,
        port: config.port,
      })
    : netConnect({ host: config.host, port: config.port });
  socket.setTimeout(timeoutMs);
  let connection = new SmtpConnection(socket);
  let dataStarted = false;
  try {
    expect(await connection.next(), 220);
    let hello = await connection.command("EHLO thebe.local", 250);
    if (!secure && config.starttls) {
      await connection.command("STARTTLS", 220);
      connection.detach();
      socket = tlsConnect({ socket, ...tlsHost });
      socket.setTimeout(timeoutMs);
      connection = new SmtpConnection(socket);
      hello = await connection.command("EHLO thebe.local", 250);
    }
    if (config.username) {
      await authenticate(
        connection,
        hello,
        config.username,
        config.password ?? ""
      );
    }
    await connection.command(`MAIL FROM:<${from}>`, 250);
    for (const recipient of to) {
      await connection.command(`RCPT TO:<${recipient}>`, 250, 251);
    }
    await connection.command("DATA", 354);
    dataStarted = true;
    await connection.write(message(from, to, input));
    expect(await connection.next(), 250);
    await connection.command("QUIT", 221).catch(() => undefined);
  } catch (error) {
    if (dataStarted && (!(error instanceof SmtpRefusal) || error.code < 400)) {
      throw new SmtpInterrupted("smtp_result_unknown");
    }
    throw error;
  } finally {
    socket.destroy();
  }
}

async function authenticate(
  connection: SmtpConnection,
  hello: SmtpResponse,
  username: string,
  password: string
): Promise<void> {
  const methods = hello.lines
    .find((line) => /^250[ -]AUTH[ =]/i.test(line))
    ?.slice(9)
    .toUpperCase()
    .split(/\s+/);
  if (!methods || methods.includes("PLAIN")) {
    const plain = Buffer.from(`\0${username}\0${password}`, "utf8").toString(
      "base64"
    );
    try {
      await connection.command(`AUTH PLAIN ${plain}`, 235);
      return;
    } catch (error) {
      if (!(error instanceof SmtpRefusal) || error.code !== 504) throw error;
    }
  }
  if (methods && !methods.includes("LOGIN"))
    throw new SmtpConfigError("smtp_auth_unsupported");
  await connection.command("AUTH LOGIN", 334);
  await connection.command(
    Buffer.from(username, "utf8").toString("base64"),
    334
  );
  await connection.command(
    Buffer.from(password, "utf8").toString("base64"),
    235
  );
}

function encodedSubject(title: string): string {
  // RFC 2047 limits each header line to 76 characters including the field name.
  const words: string[] = [];
  let word = "";
  for (const character of truncate(title, 200)) {
    if (Buffer.byteLength(word + character) > 39) {
      words.push(word);
      word = "";
    }
    word += character;
  }
  if (word) words.push(word);
  return words
    .map((value) => `=?UTF-8?B?${Buffer.from(value).toString("base64")}?=`)
    .join("\r\n ");
}

function message(
  from: string,
  to: string[],
  input: NotificationSendInput
): string {
  const body = Buffer.from(
    [
      truncate(input.notification.body, MAX_BODY),
      ...(input.notification.deepLink ? ["", input.notification.deepLink] : []),
    ].join("\n"),
    "utf8"
  )
    .toString("base64")
    .replace(/.{76}(?=.)/g, "$&\r\n");
  return [
    `From: ${from}`,
    `To: ${to.join(", ")}`,
    `Subject: ${encodedSubject(input.notification.title)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${createHash("sha256")
      .update(input.idempotencyKey)
      .digest("hex")
      .slice(0, 32)}@thebe.local>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    body,
    ".",
    "",
  ].join("\r\n");
}

class SmtpConnection {
  private buffer = "";
  private queued: SmtpResponse[] = [];
  private waiters: Array<{
    resolve: (value: SmtpResponse) => void;
    reject: (error: Error) => void;
  }> = [];
  private closed: Error | undefined;
  private readonly onData = (chunk: Buffer) => {
    this.buffer += chunk.toString("utf8");
    this.drain();
  };
  private readonly onError = (error: Error) => this.fail(error);
  private readonly onClose = () => this.fail(new Error("SmtpClosed"));
  private readonly onTimeout = () => {
    this.fail(
      Object.assign(new Error("smtp timeout"), { name: "TimeoutError" })
    );
    this.socket.destroy();
  };

  constructor(private readonly socket: Socket | TLSSocket) {
    socket.on("data", this.onData);
    socket.on("error", this.onError);
    socket.on("close", this.onClose);
    socket.on("timeout", this.onTimeout);
  }

  /** Stop listening before the socket is wrapped in TLS; the new connection reads the TLS stream. */
  detach(): void {
    this.socket.off("data", this.onData);
    this.socket.off("error", this.onError);
    this.socket.off("close", this.onClose);
    this.socket.off("timeout", this.onTimeout);
  }

  next(): Promise<SmtpResponse> {
    const ready = this.queued.shift();
    if (ready) return Promise.resolve(ready);
    if (this.closed) return Promise.reject(this.closed);
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
    });
  }

  async command(line: string, ...expected: number[]): Promise<SmtpResponse> {
    this.socket.write(`${line}\r\n`);
    return expect(await this.next(), ...expected);
  }

  write(text: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket.write(text.replace(/\r?\n/g, "\r\n"), (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }

  private drain(): void {
    while (true) {
      const end = responseEnd(this.buffer);
      if (end < 0) return;
      const raw = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end);
      const lines = raw.split(/\r?\n/).filter(Boolean);
      const code = Number(lines[0]?.slice(0, 3));
      const response = { code, lines };
      const waiter = this.waiters.shift();
      if (waiter) waiter.resolve(response);
      else this.queued.push(response);
    }
  }

  private fail(error: Error): void {
    if (this.closed) return;
    this.closed = error;
    for (const waiter of this.waiters.splice(0)) waiter.reject(error);
  }
}

class SmtpRefusal extends Error {
  constructor(readonly code: number) {
    super(`smtp ${code}`);
  }
}

class SmtpInterrupted extends Error {}
class SmtpConfigError extends Error {}

function expect(response: SmtpResponse, ...codes: number[]): SmtpResponse {
  if (!codes.includes(response.code)) {
    throw new SmtpRefusal(response.code);
  }
  return response;
}

function responseEnd(buffer: string): number {
  const reply = /^([2-5]\d\d)(?:-[^\r\n]*\r\n\1)*(?: [^\r\n]*)?\r\n/.exec(
    buffer
  );
  return reply ? reply[0].length : -1;
}

function parseSmtpUrl(raw: string): {
  host: string;
  port: number;
  secure: boolean;
  starttls: boolean;
  username?: string;
  password?: string;
} {
  let url: URL;
  let username: string;
  let password: string;
  try {
    url = new URL(raw);
    username = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
  } catch {
    throw new SmtpConfigError("smtp_url_invalid");
  }
  const secure = url.protocol === "smtps:";
  if (!url.hostname || (url.protocol !== "smtp:" && !secure)) {
    throw new SmtpConfigError("smtp_url_invalid");
  }
  const port = url.port ? Number(url.port) : secure ? 465 : 587;
  return {
    host: url.hostname.replace(/^\[|\]$/g, ""),
    port,
    secure,
    starttls: secure || url.searchParams.get("starttls") !== "false",
    ...(username ? { username, password } : {}),
  };
}

function mailboxes(address: Record<string, string> | undefined): string[] {
  const raw = addressValue(address, "to");
  if (!raw) return [];
  const recipients = raw.split(",").map((item) => item.trim());
  return recipients.length <= 20 &&
    recipients.every((item) => MAILBOX.test(item))
    ? recipients
    : [];
}

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import {
  coreEnv,
  findFreePort,
  makeTempDirs,
  startCore,
  stopCore,
} from "./smoke.mjs";

const dirs = makeTempDirs("thebe-inbox-");
const token = randomUUID();
const env = { PATH: process.env.PATH, HOME: dirs.home };
const cert = join(dirs.root, "cert.pem");
const key = join(dirs.root, "key.pem");
const children = [];
let core;

async function launch(name, args, health) {
  const child = spawn(name, args, { cwd: dirs.root, env, stdio: "ignore" });
  await once(child, "spawn");
  children.push(child);
  for (let i = 0; i < 100 && child.exitCode === null; i++) {
    const response = await fetch(health, {
      signal: AbortSignal.timeout(500),
    }).catch(() => null);
    if (response?.ok) return;
    await wait(100);
  }
  throw new Error(name + " did not start on loopback");
}

async function request(path, method = "GET", body) {
  const res = await fetch(core.baseUrl + "/v1/notifications/" + path, {
    method,
    headers: {
      "x-thebe-token": token,
      "content-type": "application/json",
      origin: core.baseUrl,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  assert(res.ok, path + " HTTP " + res.status);
  return res.json();
}

async function verifyReceipt(link, eventId) {
  assert(link, "missing tracked test link");
  const result = execFileSync(
    process.execPath,
    [join(import.meta.dirname, "record-notification-receipt.mjs")],
    {
      env: { ...env, THEBE_CORE_URL: core.baseUrl, THEBE_TOKEN: token },
      input: link,
      encoding: "utf8",
    }
  );
  assert.equal(result.trim(), "Test delivery recorded");
  const {
    items: [record],
  } = await request("history?eventId=" + eventId);
  assert.ok(Date.parse(record.receivedAt));
  assert.equal(record.clickedAt, undefined);
  assert.equal(record.confirmedAt, undefined);
}

const address = async () => "127.0.0.1:" + (await findFreePort());
try {
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" }
  );
  const host = await address();
  const url = "http://" + host;
  await launch(
    "ntfy",
    [
      "serve",
      "--config",
      "/dev/null",
      "--listen-http",
      host,
      "--base-url",
      url,
      "--web-root",
      "disable",
    ],
    url + "/v1/health"
  );
  core = await startCore({
    dist: resolve(import.meta.dirname, "../dist"),
    env: coreEnv({
      dirs,
      token,
      port: await findFreePort(),
      baseEnv: env,
      extra: { NODE_EXTRA_CA_CERTS: cert },
    }),
    timeoutMs: 30000,
  });
  const topic = "release";
  const to = "ops@example.test,owner@example.test";
  const targets = Object.entries({ ntfy: { topic, url }, smtp: { to } }).map(
    ([source, address]) => ({
      id: source,
      channel: { source, thread: source, address },
      categories: "all",
      enabled: true,
    })
  );
  const title = "Thebe 双语测试 🚨";
  const deepLink = "thebe://goal/42";
  for (const [index, secure] of [false, true].entries()) {
    const smtp = await address();
    const http = await address();
    const inbox = "http://" + http + "/api/v1";
    await launch(
      "mailpit",
      [
        "--disable-version-check",
        "--smtp-disable-rdns",
        "--smtp-strict-rfc-headers",
        "--smtp-auth-accept-any",
        "--smtp-tls-cert",
        cert,
        "--smtp-tls-key",
        key,
        secure ? "--smtp-require-tls" : "--smtp-require-starttls",
        "--smtp",
        smtp,
        "--listen",
        http,
      ],
      inbox + "/messages"
    );
    await request("config", "PUT", {
      smtp: {
        url: (secure ? "smtps" : "smtp") + "://user:local@" + smtp,
        from: "thebe@example.test",
      },
    });
    if (!index) await request("settings", "PUT", { targets });
    const id = "event-" + index;
    const body = index ? "告警 🌏".repeat(600) : "Service ready 运行完成 ✅";
    await request("send", "POST", {
      id,
      category: "attention",
      priority: "critical",
      title,
      body,
      deepLink,
    });
    for (let i = 0; i < 150; i++) {
      const { items } = await request("history?eventId=" + id);
      if (items.filter((r) => r.status === "accepted").length === 2) break;
      await wait(100);
    }
    const { items } = await request("history?eventId=" + id);
    assert.deepEqual(
      items.map((row) => row.status),
      ["accepted", "accepted"]
    );
    const { messages } = await (await fetch(inbox + "/messages")).json();
    assert.equal(messages.length, 1);
    assert.equal(messages[0].Subject, title);
    assert.deepEqual(
      messages[0].To.map((entry) => entry.Address).sort(),
      to.split(",").sort()
    );
    const mail = await (
      await fetch(inbox + "/message/" + messages[0].ID)
    ).json();
    assert(mail.Text.includes(body) && mail.Text.includes(deepLink));
    const smtpTest = await request("test", "POST", {
      targetId: "smtp",
      trackReceipt: true,
    });
    assert.equal(smtpTest.recorded, true);
    const afterTest = await (await fetch(inbox + "/messages")).json();
    assert.equal(afterTest.messages.length, 2);
    const testMail = afterTest.messages.find(
      (item) => item.ID !== messages[0].ID
    );
    const received = await (
      await fetch(inbox + "/message/" + testMail.ID)
    ).json();
    assert(received.Text.includes(smtpTest.eventId.slice(-8)));
    await verifyReceipt(
      received.Text.split(/\s+/).find((word) =>
        word.includes("#notification-test=")
      ),
      smtpTest.eventId
    );
    const confirmation = await request("test/confirm", "POST", {
      targetId: "smtp",
      eventId: smtpTest.eventId,
    });
    assert.ok(Date.parse(confirmation.confirmedAt));
    const records = (
      await (await fetch(url + "/" + topic + "/json?poll=1")).text()
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(records.length, index + 1);
    const notice = records.at(-1);
    assert.equal(notice.title, title);
    assert.equal(notice.click, deepLink);
    assert(!notice.attachment && !notice.message.includes("\uFFFD"));
    assert(
      index
        ? notice.message.includes("告警 🌏") && notice.message.endsWith("…")
        : notice.message.includes(body)
    );
    console.log(
      "Inbox checks passed",
      secure ? "SMTP implicit TLS" : "SMTP STARTTLS",
      "with an automatic receipt, confirmed reference and ntfy",
      Buffer.byteLength(notice.message),
      "bytes"
    );
  }
  const ntfyTest = await request("test", "POST", {
    targetId: "ntfy",
    trackReceipt: true,
  });
  assert.equal(ntfyTest.recorded, true);
  const feed = await (await fetch(url + "/" + topic + "/json?poll=1")).text();
  const message = feed
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .find((record) => record.message.includes(ntfyTest.eventId.slice(-8)));
  await verifyReceipt(message?.click, ntfyTest.eventId);
  const confirmation = await request("test/confirm", "POST", {
    targetId: "ntfy",
    eventId: ntfyTest.eventId,
  });
  assert.ok(Date.parse(confirmation.confirmedAt));
  console.log(
    "Recorded the ntfy receiver report and confirmed the test reference on loopback"
  );
} finally {
  if (core) await stopCore(core);
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      const done = once(child, "close");
      child.kill("SIGTERM");
      await done;
    }
  }
  rmSync(dirs.root, { recursive: true, force: true });
}

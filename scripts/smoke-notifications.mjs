import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { rmSync } from "node:fs";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import {
  coreEnv,
  findFreePort,
  makeTempDirs,
  startCore,
  stopCore,
} from "./smoke.mjs";

const calls = [];
const replies = {
  wecom: { errcode: 0 },
  dingtalk: { errcode: "0" },
  "feishu-webhook": { code: 0 },
  bark: { code: 200 },
  telegram: { ok: true, result: { message_id: 1 } },
  discord: { id: "123" },
  slack: "ok",
  ntfy: { id: "fixture", topic: "thebe" },
};
const receiver = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const route = url.pathname.split("/")[1];
  const source = route === "bot123:local" ? "telegram" : route;
  let body = "";
  for await (const part of req) body += part;
  calls.push({ source, body, key: req.headers["idempotency-key"] });
  const reply = replies[source];
  res.end(typeof reply === "string" ? reply : JSON.stringify(reply));
});
receiver.listen(0, "127.0.0.1");
await once(receiver, "listening");
const url = "http://127.0.0.1:" + receiver.address().port;
const dirs = makeTempDirs("thebe-notification-smoke-");
const token = randomUUID();
const env = coreEnv({
  dirs,
  token,
  port: await findFreePort(),
  baseEnv: { PATH: process.env.PATH },
  extra: { THEBE_TELEGRAM_API_BASE: url },
});
const start = () =>
  startCore({
    dist: resolve(import.meta.dirname, "../dist"),
    env,
    timeoutMs: 30000,
  });
let core;
async function request(path, method = "GET", body) {
  const response = await fetch(core.baseUrl + "/v1/notifications/" + path, {
    method,
    headers: {
      "x-thebe-token": token,
      "content-type": "application/json",
      origin: core.baseUrl,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  assert(response.ok, path + " HTTP " + response.status);
  return response.json();
}

try {
  core = await start();
  const addresses = {
    wecom: { url: url + "/wecom?key=private-credential" },
    dingtalk: {
      url: url + "/dingtalk?access_token=private-credential",
      secret: "local-secret",
    },
    "feishu-webhook": {
      url: url + "/feishu-webhook/private-credential",
      secret: "local-secret",
    },
    bark: { server: url + "/bark", deviceKey: "fixture-key" },
    telegram: { chatId: "-123456", threadId: "5" },
    discord: { url: url + "/discord/private-credential" },
    slack: { url: url + "/slack/private-credential" },
    ntfy: { url: url + "/ntfy", topic: "thebe" },
  };
  const targets = Object.entries(addresses).map(([id, address]) => ({
    id,
    channel: { source: id, thread: id, address },
    enabled: true,
    categories: "all",
  }));
  const config = await request("config", "PUT", {
    telegram: { botToken: "123:local" },
  });
  assert(!JSON.stringify(config).includes("123:local"));
  const saved = await request("settings", "PUT", { targets });
  assert.doesNotMatch(
    JSON.stringify(saved),
    /private-credential|local-secret|fixture-key/
  );
  await request("settings", "PUT", saved);
  const tests = new Map();
  const receipts = new Map();
  for (const { id } of targets) {
    const result = await request("test", "POST", {
      targetId: id,
      trackReceipt: true,
    });
    assert.equal(result.status, "sent", id + " " + result.status);
    assert.equal(result.recorded, true);
    const payload = calls.at(-1).body;
    assert(payload.includes(result.eventId.slice(-8)), id);
    const proof = /#notification-test=([a-f0-9]{64})/.exec(payload)?.[1];
    assert(
      proof &&
        payload.includes(core.baseUrl + "/web/#notification-test=" + proof),
      id
    );
    assert(!payload.includes(token), id);
    const { at } = await request("test/receipt", "POST", {
      kind: "received",
      proof,
    });
    assert.ok(Date.parse(at), id);
    receipts.set(id, at);
    tests.set(id, result.eventId);
  }
  assert.equal(calls.length, targets.length);
  const receipt = { targetId: "slack", eventId: tests.get("slack") };
  const confirmed = await request("test/confirm", "POST", receipt);
  assert.ok(Date.parse(confirmed.confirmedAt));
  replies.wecom = { errcode: 40013, errmsg: "private-credential" };
  const refused = await request("test", "POST", { targetId: "wecom" });
  assert.equal(refused.status, "discard");
  assert(!JSON.stringify(refused).includes("private-credential"));
  replies.wecom = { errcode: 0 };
  calls.length = 0;
  const notice = {
    id: "release-check",
    category: "attention",
    priority: "critical",
    title: "Thebe",
    body: "告警 🌏 Service unavailable",
    deepLink: "thebe://goal/42",
  };
  const sent = await request("send", "POST", notice);
  assert.equal(sent.targets.length, targets.length);
  const history = async () =>
    (await request("history?transport=channel&eventId=release-check")).items;
  for (let i = 0; i < 150; i++) {
    if (
      (await history()).filter((row) => row.status === "accepted").length ===
      targets.length
    )
      break;
    await wait(100);
  }
  assert.equal(
    (await history()).filter((row) => row.status === "accepted").length,
    targets.length
  );
  assert.deepEqual(
    calls.map((row) => row.source).sort(),
    Object.keys(addresses).sort()
  );
  for (const call of calls) {
    assert(
      call.body.includes("告警 🌏") && call.body.includes("thebe://goal/42"),
      call.source
    );
    assert(call.key, call.source);
  }
  await stopCore(core);
  core = undefined;
  core = await start();
  assert.deepEqual(await request("test/confirm", "POST", receipt), confirmed);
  const slack = (await request("status")).targets.find(
    (target) => target.targetId === "slack"
  );
  assert.equal(slack.latestTest.eventId, receipt.eventId);
  assert.equal(slack.latestTest.confirmedAt, confirmed.confirmedAt);
  assert.equal(slack.latestTest.receivedAt, receipts.get("slack"));
  assert.equal(slack.latestTest.clickedAt, undefined);
  assert.equal(slack.latestTest.status, "accepted");
  const report = await request("history-export?targetId=slack");
  assert.equal(report.items.length, 2);
  assert.equal(
    report.items.find((row) => row.kind === "test").confirmedAt,
    confirmed.confirmedAt
  );
  assert.doesNotMatch(
    JSON.stringify(report),
    /private-credential|notification-test-|release-check|Service unavailable/
  );
  await request("send", "POST", notice);
  assert.equal(
    (await history()).filter((row) => row.status === "accepted").length,
    targets.length
  );
  assert.equal((await request("status")).pending, 0);
  assert.equal(calls.length, targets.length);
  console.log(
    "Notification smoke passed with local HTTP receivers:",
    Object.keys(addresses).join(", ")
  );
  console.log(
    "Verified test links, receiver reports, manual receipts, redacted export, provider rejection, bilingual alerts and deduplication after restart."
  );
} finally {
  if (core) await stopCore(core);
  receiver.close();
  rmSync(dirs.root, { recursive: true, force: true });
}

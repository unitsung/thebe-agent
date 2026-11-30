// Run after npm run build: node --test scripts/push-recovery.acceptance.mjs
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { on, once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const start = Date.parse("2026-11-30T12:00:00Z");
const coreAddress = "http://127.0.0.1";
const relayPath = "/v1/events";
const token = "push-recovery-fixture";
const jsonHeaders = { "content-type": "application/json" };

async function coreProcess(dir, time, relayUrl, transport) {
  const { createThebeApp, createPiCodingAgentRuntime, listenThebeHttp } =
    await import("../dist/index.js");
  const restarted = new Set();
  const runtime = await createPiCodingAgentRuntime({
    cwd: dir,
    sessionDir: join(dir, "sessions"),
    agentDir: join(dir, "agent"),
  });
  const app = createThebeApp({
    runtime,
    provider: {
      async inspectContainer(id) {
        return {
          id,
          name: id,
          image: "fixture",
          state: restarted.has(id) ? "running" : "exited",
          config: {},
        };
      },
      async listContainers() {
        return [];
      },
      async getStatusSummary() {
        return {
          totalContainers: 1,
          runningContainers: restarted.size,
          pausedContainers: 0,
          exitedContainers: 1 - restarted.size,
          lastUpdated: Number(time),
        };
      },
      async getContainerLogs() {
        return "Service stopped";
      },
      async restartContainer(id) {
        restarted.add(id);
      },
    },
    token,
    agentStoreDir: dir,
    workspacePath: dir,
    pushRelayUrl: relayUrl,
    pushPairingRequired: true,
    now: () => new Date(Number(time)),
    ...(transport === "ipc"
      ? {
          pushFetch: async (url, init) => {
            const request = new Request(url, init);
            const { status, body } = await askParent({
              type: "relay",
              path: new URL(request.url).pathname,
              method: request.method,
              event: await request.json(),
            });
            if (!status) throw new Error("Relay connection lost");
            return new Response(JSON.stringify(body), {
              status,
              headers: jsonHeaders,
            });
          },
        }
      : {}),
  });
  if (transport === "ipc") {
    process.on("message", async (message) => {
      if (message.type !== "request") return;
      const response = await app.handler.handle(
        new Request(coreAddress + message.path, message.init)
      );
      process.send({
        type: "response",
        requestId: message.requestId,
        status: response.status,
        body: await response.json(),
      });
    });
    process.send({ type: "ready", url: coreAddress });
  } else {
    const { url } = await listenThebeHttp(app.handler, { port: 0 });
    process.send({ type: "ready", url });
  }
}

let nextId = 0;
function replyFrom(sender, message, responseType) {
  const requestId = ++nextId;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      sender.off("message", handle);
      reject(new Error(`Timed out waiting for ${responseType}`));
    }, 5_000);
    function handle(response) {
      if (response.type !== responseType || response.requestId !== requestId)
        return;
      clearTimeout(timeout);
      sender.off("message", handle);
      resolve(response);
    }
    sender.on("message", handle);
    sender.send({ ...message, requestId });
  });
}

function askParent(message) {
  return replyFrom(process, message, "relay-response");
}

async function waitFor(read, verify) {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const result = await read();
    try {
      verify(result);
      return result;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
    }
    await delay(25);
  }
}

async function fixture(context, transport) {
  const relay = {
    mode: "offline",
    attempts: [],
    accepted: new Map(),
    respond(event) {
      relay.attempts.push(event);
      if (relay.mode === "offline") return {};
      if (relay.mode === "transient")
        return { status: 502, body: { error: "fixture APNs unavailable" } };
      const key = `${event.relayDeviceId}:${event.id}`;
      if (!relay.accepted.has(key)) relay.accepted.set(key, event);
      if (relay.mode === "lost-response") return {};
      return { status: 200, body: { ok: true } };
    },
  };
  let relayUrl = "http://relay.invalid";
  if (transport === "tcp") {
    const server = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      assert.equal(request.url, relayPath);
      assert.equal(request.method, "POST");
      const { status, body } = relay.respond(
        JSON.parse(Buffer.concat(chunks).toString())
      );
      if (!status) {
        request.socket.destroy();
        return;
      }
      response.writeHead(status, jsonHeaders).end(JSON.stringify(body));
    });
    try {
      await once(server.listen(0, "127.0.0.1"), "listening");
    } catch (error) {
      if (!["EPERM", "EACCES"].includes(error.code)) throw error;
      context.skip(`loopback listen is unavailable (${error.code})`);
      return;
    }
    context.after(() => new Promise((resolve) => server.close(resolve)));
    relayUrl = `${coreAddress}:${server.address().port}`;
  }

  const dir = await mkdtemp(join(tmpdir(), "thebe-push-recovery-"));
  let child;
  let url;
  async function stop() {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
  }
  context.after(async () => {
    await stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function boot(offsetSeconds) {
    await stop();
    child = fork(
      fileURLToPath(import.meta.url),
      ["core", dir, String(start + offsetSeconds * 1_000), relayUrl, transport],
      { execArgv: [], cwd: dir }
    );
    const current = child;
    current.on("message", (message) => {
      if (message.type !== "relay") return;
      assert.equal(message.path, relayPath);
      assert.equal(message.method, "POST");
      current.send({
        type: "relay-response",
        requestId: message.requestId,
        ...relay.respond(message.event),
      });
    });
    for await (const [ready] of on(current, "message", {
      signal: AbortSignal.timeout(5_000),
    })) {
      if (ready.type !== "ready") continue;
      url = ready.url;
      return;
    }
  }

  async function request(path, body) {
    const init = {
      headers: { ...jsonHeaders, "x-thebe-token": token },
      ...(body === undefined
        ? {}
        : { method: "POST", body: JSON.stringify(body) }),
    };
    if (transport === "ipc")
      return replyFrom(child, { type: "request", path, init }, "response");
    const response = await fetch(url + path, {
      ...init,
      signal: AbortSignal.timeout(5_000),
    });
    return { status: response.status, body: await response.json() };
  }

  async function register() {
    const response = await request("/v1/devices", {
      token: "fixture-token",
      platform: "ios",
      relayDeviceId: "fixture-device",
      categories: ["thebe.permission"],
    });
    assert.equal(response.status, 200);
  }

  async function approval(id) {
    const resource = { id, name: id, provider: "docker" };
    const { status, body } = await request("/v1/diagnosis", { resource });
    assert.equal(status, 200);
    assert.ok(body.approvalId, JSON.stringify(body));
    return { approvalId: body.approvalId, runId: body.runId, resource };
  }

  async function health() {
    const { status, body } = await request("/v1/health");
    assert.equal(status, 200);
    return body.push;
  }

  return { approval, boot, health, register, relay, request };
}

if (process.argv[2] === "core") {
  await coreProcess(...process.argv.slice(3));
} else {
  for (const transport of ["ipc", "tcp"]) {
    test(`Core only delivers fresh pending approvals after a restart (${transport})`, async (context) => {
      const core = await fixture(context, transport);
      if (!core) return;
      await core.boot(0);
      await core.register();
      const expired = await core.approval("expired");
      await waitFor(core.health, (push) => {
        assert.equal(push.pending, 1);
        assert.equal(push.consecutiveFailures, 1);
      });
      assert.equal(core.relay.accepted.size, 0);

      await core.boot(600);
      const pending = await core.approval("pending");
      const denied = await core.approval("denied");
      const approved = await core.approval("approved");
      await waitFor(core.health, (push) => {
        assert.equal(push.pending, 4);
        assert.equal(push.consecutiveFailures, 5);
      });
      assert.equal(
        (await core.request(`/v1/activity/${denied.approvalId}/deny`, {}))
          .status,
        200
      );
      assert.equal(
        (
          await core.request("/v1/action", {
            resource: approved.resource,
            diagnosisRunId: approved.runId,
            approval: { approved: true },
            idempotencyKey: "process-approved",
          })
        ).status,
        200
      );

      core.relay.mode = "online";
      const offlineAttempts = core.relay.attempts.length;
      await core.boot(1_800);
      const push = await waitFor(core.health, (value) =>
        assert.equal(value.pending, 0)
      );
      assert.deepEqual(
        core.relay.attempts.slice(offlineAttempts).map(({ id }) => id),
        [`approval-${pending.approvalId}`]
      );
      assert.equal(core.relay.accepted.size, 1);
      assert.equal(
        [...core.relay.accepted.values()][0].createdAt,
        start / 1_000 + 600
      );
      assert.equal(push.dropped, 3);
      assert.equal(
        (await core.request(`/v1/activity/${denied.approvalId}`)).status,
        404
      );
      assert.equal(
        (await core.request(`/v1/activity/${approved.approvalId}`)).body.receipt
          ?.status,
        "succeeded"
      );
      for (const { approvalId } of [expired, pending]) {
        assert.equal(
          (await core.request(`/v1/activity/${approvalId}`)).body.approval
            ?.status,
          "pending"
        );
      }
    });

    test(`Core retries a lost response with the same approval event ID (${transport})`, async (context) => {
      const core = await fixture(context, transport);
      if (!core) return;
      core.relay.mode = "lost-response";
      await core.boot(0);
      await core.register();
      const { approvalId } = await core.approval("lost-response");
      const eventId = `approval-${approvalId}`;
      await waitFor(core.health, (push) => {
        assert.equal(push.pending, 1);
        assert.equal(push.consecutiveFailures, 1);
      });
      assert.deepEqual(
        [...core.relay.accepted.values()].map(({ id }) => id),
        [eventId]
      );

      core.relay.mode = "online";
      await core.boot(5);
      await waitFor(core.health, (push) => {
        assert.equal(push.pending, 0);
        assert.equal(push.consecutiveFailures, 0);
        assert.equal(push.dropped, 0);
      });
      assert.deepEqual(
        core.relay.attempts.map(({ id, seq, createdAt }) => [
          id,
          seq,
          createdAt,
        ]),
        [
          [eventId, 1, start / 1_000],
          [eventId, 1, start / 1_000],
        ]
      );
      assert.equal(core.relay.accepted.size, 1);
    });

    test(`Core keeps the retry exhaustion status across restarts (${transport})`, async (context) => {
      const core = await fixture(context, transport);
      if (!core) return;
      core.relay.mode = "transient";
      await core.boot(0);
      await core.register();
      const { approvalId } = await core.approval("retry-exhausted");
      const eventId = `approval-${approvalId}`;
      await waitFor(core.health, (push) =>
        assert.equal(push.consecutiveFailures, 1)
      );
      await core.boot(5);
      await waitFor(core.health, (push) =>
        assert.equal(push.consecutiveFailures, 2)
      );
      await core.boot(15);
      const exhausted = await waitFor(core.health, (push) => {
        assert.equal(push.pending, 0);
        assert.equal(push.consecutiveFailures, 3);
        assert.equal(push.dropped, 1);
        assert.equal(push.lastDrop.id, eventId);
        assert.match(push.lastDrop.reason, /3 transient failures.*502/);
      });
      assert.deepEqual(
        core.relay.attempts.map(({ id }) => id),
        [eventId, eventId, eventId]
      );

      core.relay.mode = "online";
      await core.boot(30);
      assert.deepEqual(await core.health(), exhausted);
      assert.equal(core.relay.attempts.length, 3);
      assert.equal(core.relay.accepted.size, 0);
      assert.equal(
        (await core.request(`/v1/activity/${approvalId}`)).body.approval
          ?.status,
        "pending"
      );
    });
  }
}

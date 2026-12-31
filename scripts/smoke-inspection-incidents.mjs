import assert from "node:assert/strict";
import { once } from "node:events";
import { rmSync } from "node:fs";
import { createServer } from "node:http";
import {
  coreEnv,
  findFreePort,
  makeTempDirs,
  startCore,
  stopCore,
} from "./smoke.mjs";

const resource = {
  id: "private-box",
  name: "private-service",
  provider: "docker",
};
const writes = [];
let running = false;
const docker = createServer((req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  const state = running ? "running" : "exited";
  const container = "/containers/" + resource.id;
  res.setHeader("content-type", "application/json");
  if (req.method !== "GET") writes.push([req.method, path]);
  if (path === "/containers/json")
    return res.end(
      JSON.stringify([
        {
          Id: resource.id,
          Names: ["/" + resource.name],
          Image: "private-image",
          State: state,
          Status: running ? "Up (healthy)" : "Exited (1)",
        },
      ])
    );
  if (path === container + "/json")
    return res.end(
      JSON.stringify({
        Id: resource.id,
        Name: "/" + resource.name,
        Config: { Image: "private-image" },
        State: {
          Status: state,
          Health: running ? { Status: "healthy" } : undefined,
        },
      })
    );
  if (path === container + "/logs") return res.end("private-log");
  if (path === container + "/restart" && req.method === "POST") {
    running = true;
    res.writeHead(204);
    return res.end();
  }
  res.writeHead(404);
  res.end();
});
docker.listen(0, "127.0.0.1");
await once(docker, "listening");
const dirs = makeTempDirs("thebe-inspection-");
const token = crypto.randomUUID();
let core;
async function request(path, body) {
  const response = await fetch(core.baseUrl + "/v1/" + path, {
    method: body ? "POST" : "GET",
    headers: { "x-thebe-token": token, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  assert(response.ok, path + " HTTP " + response.status);
  return response.json();
}
try {
  const env = coreEnv({
    dirs,
    token,
    port: await findFreePort(),
    baseEnv: { PATH: process.env.PATH },
    extra: {
      THEBE_DOCKER_PROXY_URL: "http://127.0.0.1:" + docker.address().port,
    },
  });
  const start = () => startCore({ dist: "dist", env, timeoutMs: 30000 });
  core = await start();
  const { instanceId, connectionRevision } = (
    await request("instances")
  ).instances.find((row) => row.serviceType === "docker_proxy");
  const { id } = await request("schedules", {
    kind: "recipe",
    title: "Container health",
    startAt: "2099-01-01T00:00:00.000Z",
    intervalMinutes: 5,
    recipe: {
      instanceId,
      connectionRevision,
      capability: "container_list",
      contract: "inspection.v1",
      assertion: "no_anomalies",
      minimumChecked: 1,
    },
  });
  const run = () => request("schedules/" + id + "/run", {});
  async function incident() {
    const { items } = await request("schedules/" + id + "/incidents");
    assert.equal(items.length, 1);
    assert.doesNotMatch(JSON.stringify(items), /private-/);
    return items[0];
  }
  await run();
  const initial = await incident();
  assert.equal(initial.state, "active");
  assert.equal(initial.diagnosis?.code, "container_exited");
  assert.equal(initial.diagnosis.restartSuggested, true);
  await stopCore(core);
  core = await start();
  await run();
  assert.deepEqual(await incident(), initial);
  const ask = () =>
    request(
      "schedules/" + id + "/incidents/" + initial.ticketId + "/request-restart",
      {}
    );
  const [first, second] = await Promise.all([ask(), ask()]);
  assert.deepEqual(first, second);
  assert.equal(first.status, "pending");
  const { approvalId } = first;
  await stopCore(core);
  core = await start();
  assert.deepEqual(await ask(), first);
  assert.deepEqual((await incident()).restart, first);
  const { items } = await request("activity?group=needs_approval");
  assert.equal(items.length, 1);
  assert.equal(items[0].id, approvalId);
  const runId = items[0].approval.diagnosisRunId;
  assert.ok(runId);
  assert.deepEqual(writes, []);
  const action = {
    resource,
    diagnosisRunId: runId,
    approval: { approved: true, client: "ios" },
    idempotencyKey: "approval-" + approvalId,
  };
  await Promise.all([
    request("action", action),
    request("action", { ...action, idempotencyKey: "retry" }),
  ]);
  assert.deepEqual(writes, [["POST", "/containers/private-box/restart"]]);
  const finished = { approvalId, status: "succeeded" };
  await request("action", action);
  assert.equal(writes.length, 1);
  const recovered = await incident();
  assert.equal(recovered.ticketId, initial.ticketId);
  assert.equal(recovered.state, "recovered");
  assert.deepEqual(recovered.restart, finished);
  assert.ok(recovered.recoveredAt);
  console.log(
    "PASS: simulated Docker incident, Core restart, approval, one restart and verified recovery"
  );
} finally {
  docker.close();
  if (core) await stopCore(core);
  rmSync(dirs.root, { recursive: true, force: true });
}

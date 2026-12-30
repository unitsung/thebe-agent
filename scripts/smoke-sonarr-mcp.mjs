#!/usr/bin/env node

// Run the installed provider against a synthetic Sonarr queue. See docs/PROVIDER-MCP.md.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import {
  coreEnv,
  findFreePort,
  makeTempDirs,
  request,
  startCore,
  stopCore,
} from "./smoke.mjs";

const provider = process.argv[2];
assert(provider, "Pass the path to the installed mcp-arr-server package");
const pkg = JSON.parse(readFileSync(join(provider, "package.json"), "utf8"));
assert.equal(pkg.name, "mcp-arr-server");
assert.equal(pkg.version, "1.9.0");
const dist = resolve(import.meta.dirname, "../dist");
const queue = "mcp:sonarr/sonarr_get_queue";
const servers = "/v1/extensions/mcp/servers";
const sonarr = servers + "/sonarr";
const apiKey = randomBytes(16).toString("hex");
const token = randomBytes(32).toString("hex");
let mode = "online";
let reads = 0;
let unexpected = 0;
const fixture = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (req.method !== "GET" || url.pathname !== "/api/v3/queue") {
    unexpected++;
    return res.writeHead(403).end();
  }
  reads++;
  if (req.headers["x-api-key"] !== apiKey || mode === "expired")
    return res.writeHead(401).end(`Invalid key ${apiKey}`);
  if (mode === "upgrade") return res.writeHead(404).end("API v3 retired");
  if (mode === "stall") return res.setTimeout(30_000, () => res.destroy());
  const records =
    mode === "empty"
      ? []
      : [
          {
            id: 7,
            title: "Sample S01E02",
            status: "downloading",
            size: 100,
            sizeleft: 25,
          },
        ];
  res
    .writeHead(200, { "Content-Type": "application/json" })
    .end(JSON.stringify({ totalRecords: records.length, records }));
});

const dirs = makeTempDirs("thebe-sonarr-");
let core;
try {
  const env = coreEnv({
    dirs,
    token,
    port: await findFreePort(),
    baseEnv: { PATH: process.env.PATH },
  });
  const reader = execFileSync(
    process.execPath,
    [
      join(dist, "token.js"),
      "create",
      "queue-reader",
      "--scope",
      `mcp:tool:${queue}:read`,
    ],
    { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  ).trim();
  core = await startCore({ dist, env, timeoutMs: 30_000 });
  const secrets = [apiKey, token, reader];
  function checkRedaction(text) {
    assert(
      !secrets.some((value) => text.includes(value)),
      "Credential exposed"
    );
  }
  async function api(method, path, body, auth = token) {
    const response = await request(core.baseUrl, {
      method,
      path,
      body,
      token: auth,
    });
    checkRedaction(response.text);
    assert.equal(
      response.status,
      method === "POST" && path === servers ? 201 : 200,
      path
    );
    return response.json;
  }
  async function rpc(method, params, auth = reader) {
    const reply = await api(
      "POST",
      "/mcp",
      { jsonrpc: "2.0", id: 1, method, params },
      auth
    );
    assert(reply.result, `No MCP result for ${method}`);
    return reply.result;
  }
  const read = () =>
    rpc("tools/call", { name: queue, arguments: { limit: 1, offset: 0 } });
  const enabled = (value) => api("PATCH", sonarr, { enabled: value });
  const health = await api("GET", "/v1/health");
  console.log(`Core ${health.version} with ${pkg.name}@${pkg.version}`);
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const port = fixture.address().port;
  const register = (name) =>
    api("POST", servers, {
      name,
      command: process.execPath,
      args: [resolve(provider, "dist/index.js")],
      exposure: "hidden",
      env: {
        ARR_READ_ONLY: "true",
        SONARR_URL: `http://127.0.0.1:${port}`,
        SONARR_API_KEY: apiKey,
      },
      readTools: ["sonarr_get_queue"],
    });
  // Keep a second binding to the same fixture so removal must preserve a working MCP config.
  const existing = () =>
    rpc(
      "tools/call",
      { name: "mcp:existing/sonarr_get_queue", arguments: { limit: 1 } },
      token
    );
  await register("existing");
  await api("PATCH", servers + "/existing", { enabled: true });
  const baseline = await existing();
  assert.equal(baseline.structuredContent.total, 1);
  assert.equal((await register("sonarr")).disabled, true);
  assert.equal((await read()).isError, true);
  await enabled(true);
  const inventory = (await api("GET", "/v1/extensions/mcp/tools")).tools;
  assert(!inventory.some((tool) => tool.originalName === "sonarr_add_series"));
  assert(inventory.some((tool) => tool.originalName === "sonarr_get_series"));
  const tools = (await rpc("tools/list", {})).tools.filter((tool) =>
    tool.name.startsWith("mcp:")
  );
  assert.deepEqual(
    tools.map((tool) => tool.name),
    [queue]
  );
  assert.equal(tools[0].annotations.readOnlyHint, true);
  const denied = await rpc("tools/call", {
    name: "mcp:sonarr/sonarr_get_series",
    arguments: {},
  });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /scope/);
  assert.equal(reads, 1);
  assert.equal(unexpected, 0);
  console.log("PASS disabled registration, discovery and queue-only scope");

  const sample = (await read()).structuredContent;
  assert.equal(sample.items[0].progress, "75.0%");
  assert.equal(sample.items[0].status, "downloading");
  mode = "empty";
  assert.equal((await read()).structuredContent.total, 0);
  console.log("PASS active download and empty queue");

  for (const [scenario, pattern] of [
    ["expired", /401/],
    ["upgrade", /404/],
    ["stall", /timed out|timeout/i],
    ["offline", /fetch failed|refused/i],
  ]) {
    mode = scenario;
    if (mode === "offline") {
      fixture.close();
      fixture.closeAllConnections();
      await once(fixture, "close");
    }
    const before = reads;
    const result = await read();
    assert.equal(result.isError, true, scenario);
    assert.match(result.content[0].text, pattern);
    assert.equal(reads - before, mode === "offline" ? 0 : 1);
    console.log(`PASS ${scenario} returned an error without replay`);
  }
  mode = "online";
  fixture.listen(port, "127.0.0.1");
  await once(fixture, "listening");
  await enabled(false);
  await enabled(true);
  assert.deepEqual((await read()).structuredContent, sample);
  const before = reads;
  await api("DELETE", sonarr);
  assert.equal((await read()).isError, true);
  assert.deepEqual(
    (await api("GET", servers)).servers.map((server) => server.name),
    ["existing"]
  );
  assert.equal(reads, before);
  assert.deepEqual(await existing(), baseline);
  assert.equal(reads, before + 1);
  assert.equal(unexpected, 0);
  checkRedaction(core.output.stdout + core.output.stderr);
  console.log(
    "PASS reconnect, removal, existing provider and credential checks"
  );
} finally {
  fixture.close();
  fixture.closeAllConnections();
  try {
    if (core) await stopCore(core);
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
}

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const image = process.argv[2];
if (!image) throw new Error("Pass the local Core image ID");
const name = "thebe-network-" + randomUUID().slice(0, 10);
const allowed = name + "-allowed";
const outside = name + "-outside";
const networks = [];
const containers = [];
const docker = (...args) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    timeout: 45000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
function run(network, ...args) {
  const id = docker(
    "run",
    "--pull=never",
    "--network",
    network,
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "-d",
    ...args
  );
  containers.push(id);
  return id;
}
function fixture() {
  const http = require("node:http");
  let alerts = 0;
  http
    .createServer((req, res) => {
      req.resume();
      if (req.url === "/notify") {
        alerts++;
        return res.end("ok");
      }
      if (req.url === "/count") return res.end(String(alerts));
      if (req.url === "/v1/chat/completions" && req.method === "POST") {
        if (req.headers.authorization !== "Bearer fixture") {
          res.writeHead(401);
          return res.end();
        }
        return res.end(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: "ok" } }],
          })
        );
      }
      if (req.url.startsWith("/containers/json")) return res.end("[]");
      res.writeHead(404);
      res.end();
    })
    .listen(8080, "0.0.0.0");
}
async function probe(phase, remote) {
  const assert = require("node:assert/strict");
  const model = (host, key) =>
    fetch("http://" + host + ":8080/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({
        model: "fixture",
        messages: [{ role: "user", content: "test" }],
      }),
      headers: {
        authorization: "Bearer " + key,
        "content-type": "application/json",
      },
      signal: AbortSignal.timeout(3000),
    });
  const api = async (path, method = "GET", body) => {
    const response = await fetch("http://127.0.0.1:8787/v1/" + path, {
      headers: {
        "X-Thebe-Token": process.env.THEBE_TOKEN,
        "content-type": "application/json",
      },
      method,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
    assert(response.ok, path + " HTTP " + response.status);
    return response.json();
  };
  for (let n = 0; n < 60; n++) {
    try {
      await api("health");
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  assert.equal(
    (await (await model("permitted", "fixture")).json()).choices[0].message
      .content,
    "ok"
  );
  assert.equal((await model("permitted", "bad")).status, 401);
  const listing = await api("homelab/containers?view=inspection");
  assert.equal(listing.inspection, true);
  const count = async () =>
    Number(await (await fetch("http://permitted:8080/count")).text());
  const before = await count();
  if (phase === "baseline")
    await api("notifications/settings", "PUT", {
      targets: [
        {
          id: "test",
          channel: {
            source: "slack",
            thread: "test",
            address: { url: "http://permitted:8080/notify" },
          },
          enabled: false,
          categories: "all",
        },
      ],
    });
  assert.equal(
    (await api("notifications/test", "POST", { targetId: "test" })).status,
    "sent"
  );
  assert.equal(await count(), before + 1);
  if (phase === "restricted") {
    await assert.rejects(
      () => model(remote, "fixture"),
      (e) =>
        e.name === "TimeoutError" ||
        ["EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT", "EACCES"].includes(
          e.cause?.code
        )
    );
  } else assert.equal((await model(remote, "fixture")).status, 200);
  console.log(
    phase,
    "allowed model 200, auth 401, Core container read and Slack receipt verified, other network",
    phase === "restricted" ? "blocked" : "reachable"
  );
}
try {
  for (const network of [allowed, outside]) {
    docker("network", "create", "--internal", network);
    networks.push(network);
  }
  run(
    allowed,
    "--network-alias",
    "permitted",
    "--entrypoint",
    "node",
    image,
    "-e",
    "(" + fixture + ")()"
  );
  const other = run(
    outside,
    "--entrypoint",
    "node",
    image,
    "-e",
    "(" + fixture + ")()"
  );
  const remote = Object.values(
    JSON.parse(
      docker("inspect", "--format", "{{json .NetworkSettings.Networks}}", other)
    )
  )[0].IPAddress;
  assert(remote);
  const core = run(
    allowed,
    "-e",
    "THEBE_TOKEN=" + randomUUID(),
    "-e",
    "THEBE_HOST=127.0.0.1",
    "-e",
    "THEBE_DOCKER_PROXY_URL=http://permitted:8080",
    image
  );
  for (const phase of ["baseline", "restricted", "restored"]) {
    docker(
      "network",
      phase === "restricted" ? "disconnect" : "connect",
      outside,
      core
    );
    const code =
      "(" +
      probe +
      ")(" +
      JSON.stringify(phase) +
      "," +
      JSON.stringify(remote) +
      ").catch(e=>{console.error(e.message);process.exitCode=1})";
    try {
      console.log(docker("exec", core, "node", "-e", code));
    } catch (error) {
      throw new Error(phase + " " + error.stderr?.slice(0, 256));
    }
  }
} finally {
  for (const id of containers.reverse())
    try {
      docker("rm", "-f", id);
    } catch {
      console.warn("Check test container", id);
    }
  for (const network of networks.reverse())
    try {
      docker("network", "rm", network);
    } catch {
      console.warn("Check test network", network);
    }
}

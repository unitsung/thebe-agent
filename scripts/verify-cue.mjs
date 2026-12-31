// Run against a trusted Cue origin. Never inherit the downloader ID.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkMedia } from "../src/agent/orchestration/media-check.ts";

const query = process.argv[2];
const { CUE_URL, CUE_TOKEN, NODE_EXTRA_CA_CERTS } = process.env;
assert(CUE_URL && query, "Set CUE_URL and pass an authorized search term");
const requests = [
  [
    "initialize",
    {
      protocolVersion: "2025-06-18",
      clientInfo: { name: "thebe-acceptance", version: "1" },
      capabilities: {},
    },
  ],
  ["tools/list", {}],
  ["tools/call", { name: "search", arguments: { query } }],
  ["tools/call", { name: "status", arguments: {} }],
];
const bridge = spawnSync(
  process.execPath,
  [fileURLToPath(new URL("./cue-mcp.mjs", import.meta.url))],
  {
    env: { CUE_URL, CUE_TOKEN, NODE_EXTRA_CA_CERTS },
    encoding: "utf8",
    timeout: 35000,
    input:
      requests
        .map(([method, params], id) =>
          JSON.stringify({ jsonrpc: "2.0", id, method, params })
        )
        .join("\n") + "\n",
  }
);
assert.equal(bridge.status, 0, "Read-only Cue bridge failed");
assert(
  !CUE_TOKEN || !bridge.stdout.includes(CUE_TOKEN),
  "Credential in result"
);
const replies = bridge.stdout
  .trim()
  .split("\n")
  .map((line, id) => {
    const response = JSON.parse(line);
    assert.equal(response.id, id);
    assert(response.result && !response.result.isError, "Cue read failed");
    return response.result;
  });
assert.equal(replies.length, requests.length);
const [, listing, result, recent] = replies;
const names = listing.tools.map((tool) => "mcp__cue__" + tool.name).sort();
assert.deepEqual(names, ["mcp__cue__search", "mcp__cue__status"]);
const raw = result.structuredContent;
assert.equal(raw.readOnly, true);
assert(raw.items.every((item) => !("choice" in item)));
const report = await checkMedia(
  { intent: "sources", provider: "cue", query },
  new Set(names),
  async (name) => {
    assert.equal(name, "mcp__cue__search");
    return raw;
  }
);
assert.equal(
  report.status,
  raw.failedSources || raw.omitted
    ? "partial"
    : raw.items.length
      ? "found"
      : "empty"
);
assert.equal(report.results.cue.readOnly, true);
assert(report.results.cue.items.every((item) => !("choice" in item)));
const { tasks, omitted } = recent.structuredContent;
assert(Array.isArray(tasks) && Number.isSafeInteger(omitted));
console.log({
  status: report.status,
  candidates: raw.items.length,
  omitted: raw.omitted,
  failedSources: raw.failedSources,
  tasks: tasks.length + omitted,
});

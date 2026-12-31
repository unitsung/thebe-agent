// Opt-in, read-only acceptance on an installed host. No fixture responses.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
const config = JSON.parse(readFileSync(resolve(".thebe/mcp.json"), "utf8"))
  .mcpServers.mediary;
const [query, media] = process.argv.slice(2);
assert(
  query && media,
  "Supply a real subtitle title and an authorized media search term"
);
assert.equal(config.disabled, false);
const proc = spawn(config.command, config.args, {
  env: { PATH: process.env.PATH, ...config.env },
  stdio: ["pipe", "pipe", "inherit"],
});
const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
const timeout = setTimeout(() => proc.kill(), 120000);
let id = 0;
async function rpc(method, params) {
  proc.stdin.write(
    JSON.stringify({ jsonrpc: "2.0", method, params, id: ++id }) + "\n"
  );
  const msg = JSON.parse((await lines.next()).value);
  assert.equal(msg.id, id);
  assert(msg.result);
  return msg.result;
}
async function call(name, args = {}, expectedError) {
  const r = await rpc("tools/call", { name, arguments: args });
  const d = r.structuredContent;
  for (const [key, v] of Object.entries(config.env)) {
    if (/KEY|TOKEN/.test(key) && v)
      assert(!JSON.stringify(r).includes(v), "Secret in tool result");
  }
  assert.equal(d.error, expectedError, name);
  return d;
}
try {
  await rpc("initialize", {
    protocolVersion: "2025-06-18",
    clientInfo: { name: "thebe-acceptance", version: "1" },
    capabilities: {},
  });
  const { tools } = await rpc("tools/list", {});
  const enabled = new Set(tools.map((t) => t.name));
  for (const w of [
    "organize_apply",
    "acquire",
    "index_title",
    "patrol",
    "preferences",
    "source_enabled",
    "recheck",
    "install_source",
  ]) {
    assert(!config.readTools.includes(w));
  }
  assert.notEqual(config.permission, "read");
  const sources = await call("sources");
  assert(sources.sources.some((s) => s.enabled && s.subtitles === "text-v1"));
  assert((await call("cinema")).reachable);
  const lookup = await call("identify", { query });
  const match = lookup.items.find((t) => t.title === query);
  assert(match);
  const identity = { tmdbId: match.tmdbId, type: match.type };
  const meta = await call("metadata", identity);
  assert(meta.virtualEmby && meta.subtitleSource === "ready");
  const subs = await call("subtitle_search", { ...identity, query });
  assert(subs.count > 0);
  const results = await call("search", { query: media });
  assert(
    results.status === "found" && results.total > 0 && !results.gaps.length
  );
  await call(
    "inspect_sources",
    { query: media, episode: 1 },
    "invalid_arguments"
  );
  if (enabled.has("organize_preview")) {
    await call(
      "organize_preview",
      { source: config.env.MEDIARY_OPENLIST_ROOT + "/../" },
      "invalid_source_or_identity"
    );
  }
  console.log({
    tools: tools.length,
    sources: sources.sources.length,
    subtitles: subs.count,
    mediaHits: results.total,
    virtualEmby: meta.virtualEmby,
  });
} finally {
  clearTimeout(timeout);
  proc.stdin.end();
}

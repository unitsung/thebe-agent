import { randomUUID } from "node:crypto";
import { readFileSync, constants } from "node:fs";
import { opendir, open, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, join, relative, sep } from "node:path";

const root = await realpath(process.env.SUBTITLE_ROOT || "/library");
const token = readFileSync(
  process.env.SUBTITLE_KEY_FILE || "/run/subtitle-key",
  "utf8"
).trim();
if (token.length < 32 || root === sep)
  throw Error("Configure a dedicated subtitle library and key");
const manifest = {
  protocol: "mediary-connector",
  protocolVersion: 1,
  id: "thebe_subtitles",
  name: "Thebe 本地字幕",
  version: "1.0.0",
  capabilities: {
    media: [],
    subtitles: "text-v1",
    subtitleQuery: { episode: true },
  },
};
const refs = new Map();
const normalize = (s) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
const timestamp = /^.*?\d{1,2}:\d\d[.,]\d+\s*-->\s*(?:\d+:)?\d\d:\d\d[.,]\d+/m;
const formats = /\.(srt|ass|ssa|vtt)$/i;
let catalog;
let scanning = false;
async function scan() {
  if (scanning) return;
  scanning = true;
  const entries = [];
  try {
    async function walk(dir, depth) {
      if (depth > 16 || (await realpath(dir)) !== dir) return;
      for await (const entry of await opendir(dir)) {
        if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
        const file = join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(file, depth + 1);
          continue;
        }
        if (
          !entry.isFile() ||
          !formats.test(entry.name) ||
          entry.name.length > 255 ||
          /[\\\p{Cc}\p{Bidi_Control}]/u.test(entry.name)
        )
          continue;
        const path = relative(root, file);
        const episode = entry.name.match(/s(\d{1,3})[ ._-]*e(\d{1,4})(?!\d)/i);
        entries.push({
          file,
          key: normalize(
            path
              .split(sep)
              .slice(path.includes(sep) ? 1 : 0)
              .join(" ")
          ),
          season: Number(episode?.[1]),
          episode: Number(episode?.[2]),
          tmdbId: Number(path.match(/(?:tmdb(?:id)?)[ .=_-]*(\d+)/i)?.[1]),
        });
        if (entries.length > 250000) throw Error("Index limit");
      }
    }
    await walk(root, 0);
    catalog = entries;
    console.log("Subtitle index ready", catalog.length);
  } catch (e) {
    console.error("Index refresh failed", e.code || e.name);
  } finally {
    scanning = false;
  }
}
void scan();
setInterval(scan, 3600000).unref();
async function load(file) {
  if (!file.startsWith(root + sep) || (await realpath(file)) !== file) return;
  const f = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const st = await f.stat();
    if (!st.isFile() || st.size > 4 * 1024 * 1024 || !st.size) return;
    const buf = Buffer.alloc(st.size);
    if ((await f.read(buf)).bytesRead !== st.size) return;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
    if (text.includes("\0") || /^\s*<(?:html|!doctype)/i.test(text)) return;
    if (
      /\.(ass|ssa)$/i.test(file)
        ? !/^Dialogue:.*\d+:\d\d:\d\d\.\d+/im.test(text)
        : !timestamp.test(text)
    )
      return;
    return { filename: basename(file), text };
  } finally {
    await f.close();
  }
}
function language(name) {
  const lang = name
    .match(
      /[._-](zh(?:-[a-z]+)?|chi|chs|cht|zho|eng?|ja|jpn|ko|kor|fr|de|es)(?=[._-])/i
    )?.[1]
    ?.toLowerCase();
  if (lang) return lang;
  return /中字|简体|繁体|中文|双语/.test(name) ? "zh" : "und";
}
async function search({ keyword, mediaContext, episode }) {
  if (
    typeof keyword !== "string" ||
    keyword.length > 256 ||
    !normalize(keyword)
  )
    return { status: "fault", reason: "unsupported_context", results: [] };
  const key = normalize(keyword);
  const results = [];
  let reason;
  let tried = 0;
  const until = Date.now() + 9000;
  for (const row of catalog) {
    if (!row.key.includes(key)) continue;
    if (
      mediaContext?.tmdbId &&
      row.tmdbId &&
      row.tmdbId !== mediaContext.tmdbId
    )
      continue;
    if (mediaContext?.mediaType === "movie" && row.episode) continue;
    if (episode && row.episode !== episode) continue;
    if (mediaContext?.season != null && row.season !== mediaContext.season)
      continue;
    if (results.length === 30 || ++tried > 60 || Date.now() > until) {
      reason = "truncated";
      break;
    }
    const item = await load(row.file).catch(() => null);
    if (!item) {
      reason = "protocol";
      continue;
    }
    if (refs.size >= 2048) refs.delete(refs.keys().next().value);
    const ref = randomUUID();
    refs.set(ref, { file: row.file, expires: Date.now() + 1800000 });
    results.push({ ref, title: item.filename, lang: language(item.filename) });
  }
  return {
    status: reason ? (results.length ? "degraded" : "fault") : "ok",
    reason,
    results,
  };
}
createServer(async (req, res) => {
  function send(code, data = {}) {
    res
      .writeHead(code, {
        "content-type": "application/json",
        "cache-control": "no-store",
      })
      .end(JSON.stringify(data));
  }
  if (req.headers.authorization !== "Bearer " + token) return send(401);
  if (req.method === "GET" && req.url === "/manifest.json")
    return send(200, manifest);
  if (
    req.method !== "POST" ||
    !["/subtitles/search", "/subtitles/fetch"].includes(req.url)
  )
    return send(404);
  if (!catalog) return send(503);
  try {
    let body = "";
    req.setEncoding("utf8");
    for await (const part of req) {
      body += part;
      if (body.length > 4096) return send(413);
    }
    const input = JSON.parse(body);
    if (req.url === "/subtitles/search") return send(200, await search(input));
    const row = refs.get(input.ref);
    if (!row || row.expires <= Date.now()) return send(404);
    const data = await load(row.file);
    return data ? send(200, data) : send(404);
  } catch {
    return send(400);
  }
}).listen(9080);

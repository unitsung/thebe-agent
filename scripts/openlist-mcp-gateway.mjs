// Run on the private Docker network. Only this process sees the OpenList key.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
const upstream = new URL(process.env.OPENLIST_ORIGIN);
if (
  !["https:", "http:"].includes(upstream.protocol) ||
  upstream.username ||
  upstream.password ||
  upstream.href !== upstream.origin + "/"
)
  throw Error("Expected OpenList origin");
const { token, key } = JSON.parse(
  readFileSync("/run/openlist-mcp.json", "utf8")
);
if (!token || typeof key !== "string" || key.length < 32 || key === token)
  throw Error("Configure independent credentials");
const names = new Map([
  ["fs_list", "openlist.fs.list"],
  ["fs_get", "openlist.fs.get"],
  ["fs_link", "openlist.fs.link"],
]);
const labels = new Map([
  [
    "fs_list",
    "List one OpenList directory page. Use for mounted folders, not movie metadata. Maximum 100 entries.",
  ],
  [
    "fs_get",
    "Read one OpenList path's name, type and size without obtaining a URL.",
  ],
  [
    "fs_link",
    "Check whether OpenList can issue a link. Returns availability only. This does not verify playback.",
  ],
]);
const text = (s) =>
  typeof s === "string" &&
  !/https?:|magnet:|[\p{Cc}\p{Bidi_Control}]/iu.test(s) &&
  !s.includes(key) &&
  !s.includes(token)
    ? s.slice(0, 256)
    : "";
const number = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null);
function item(s) {
  return {
    name: text(s.name),
    size: number(s.size),
    is_dir: typeof s.is_dir === "boolean" ? s.is_dir : null,
    modified: text(s.modified),
  };
}
function project(name, d, limit) {
  if (name === "fs_list") {
    if (
      number(d.total) === null ||
      (!Array.isArray(d.content) && d.total !== 0)
    )
      throw Error("Invalid directory");
    return {
      total: d.total,
      content: (d.content ?? []).slice(0, limit).map(item),
    };
  }
  if (typeof d.is_dir !== "boolean" || typeof d.name !== "string")
    throw Error("Invalid entry");
  const data = item(d);
  if (name === "fs_link")
    data.linkAvailable = [d.url, d.proxy_url, d.download_url].some(
      (v) => typeof v === "string" && /^https?:\/\//i.test(v)
    );
  return data;
}
function callResult(value, isError = false) {
  return {
    isError,
    structuredContent: value,
    content: [{ type: "text", text: JSON.stringify(value) }],
  };
}
function query(args, page) {
  if (
    !args ||
    typeof args.path !== "string" ||
    !args.path.startsWith("/") ||
    args.path.length > 1024 ||
    /[\p{Cc}\p{Bidi_Control}\\]/u.test(args.path) ||
    args.path.split("/").some((s) => s === "." || s === "..")
  )
    return;
  if (
    Object.keys(args).some(
      (k) => k !== "path" && !(page && ["page", "per_page"].includes(k))
    )
  )
    return;
  if (!page) return { path: args.path };
  const { per_page = 50 } = args,
    n = args.page ?? 1;
  if (!number(n) || !number(per_page) || per_page > 100 || n > 100000) return;
  return { path: args.path, page: n, per_page, refresh: false };
}
async function bounded(stream, limit) {
  let size = 0;
  const parts = [];
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw Error("Message too large");
    parts.push(chunk);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8"));
}
createServer(async (req, res) => {
  const send = (status, body) =>
    res
      .writeHead(status, {
        "content-type": "application/json",
        "cache-control": "no-store",
      })
      .end(body ? JSON.stringify(body) : undefined);
  if (req.url !== "/mcp") return send(404);
  if (req.headers.authorization !== "Bearer " + key) return send(401);
  if (!["POST", "DELETE"].includes(req.method)) return send(405);
  const sid = req.headers["mcp-session-id"];
  const headers = {
    Authorization: token,
    "Content-Type": "application/json",
    accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-06-18",
  };
  if (sid) headers["Mcp-Session-Id"] = sid;
  const opts = {
    method: req.method,
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(25000),
  };
  const url = new URL("/mcp", upstream);
  let id = null;
  try {
    if (req.method === "DELETE") {
      if (!sid) return send(400);
      const r = await fetch(url, opts);
      await r.body?.cancel();
      return send(r.status);
    }
    const msg = await bounded(req, 32768);
    if (msg.jsonrpc !== "2.0" || Array.isArray(msg)) return send(400);
    const { method, params } = msg;
    id = msg.id ?? null;
    const reply = (result) => send(200, { jsonrpc: "2.0", id, result });
    const error = (code) =>
      send(200, {
        jsonrpc: "2.0",
        id,
        error: { code, message: "OpenList MCP request unavailable" },
      });
    if (method === "ping") return reply({});
    if (
      ![
        "initialize",
        "notifications/initialized",
        "tools/list",
        "tools/call",
      ].includes(method)
    )
      return id === null ? send(202) : error(-32601);
    let body = { method, jsonrpc: "2.0", id, params: {} };
    if (method === "initialize")
      body.params = {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "Thebe", version: "1" },
      };
    if (method === "notifications/initialized") delete body.id;
    if (method === "tools/call") {
      const name = names.get(params?.name),
        args = query(params?.arguments, params?.name === "fs_list");
      if (!name || !args)
        return reply(callResult({ error: "invalid_openlist_request" }, true));
      body.params = { name, arguments: args };
    }
    const r = await fetch(url, { ...opts, body: JSON.stringify(body) });
    if (!r.ok) {
      await r.body?.cancel();
      return error(-32000);
    }
    const session = r.headers.get("Mcp-Session-Id");
    if (session) res.setHeader("Mcp-Session-Id", session);
    if (r.status === 202) return send(202);
    const { result } = await bounded(r.body, 4194304);
    if (!result) return error(-32000);
    if (method === "initialize")
      return reply({
        protocolVersion: result.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "openlist", version: "1" },
      });
    if (method === "tools/list") {
      const tools = [];
      for (const [name, remote] of names) {
        if (!result.tools.some((t) => t.name === remote)) continue;
        const properties = { path: { type: "string", maxLength: 1024 } };
        if (name === "fs_list")
          Object.assign(properties, {
            page: { type: "integer", minimum: 1 },
            per_page: { type: "integer", minimum: 1, maximum: 100 },
          });
        tools.push({
          name,
          description: labels.get(name),
          inputSchema: {
            type: "object",
            properties,
            required: ["path"],
            additionalProperties: false,
          },
        });
      }
      return reply({ tools });
    }
    if (result.isError || !result.structuredContent)
      return reply(callResult({ error: "openlist_request_failed" }, true));
    return reply(
      callResult(
        project(
          params.name,
          result.structuredContent,
          body.params.arguments.per_page
        )
      )
    );
  } catch {
    return send(502);
  }
}).listen(9081);

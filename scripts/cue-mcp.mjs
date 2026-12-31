import { createHash, randomUUID } from "node:crypto";
import { createInterface } from "node:readline";

const base = new URL(process.env.CUE_URL);
const drive = process.env.CUE_DOWNLOADER_ID?.trim();
const token = process.env.CUE_TOKEN?.trim();
if (
  !["http:", "https:"].includes(base.protocol) ||
  base.username ||
  base.password ||
  base.search ||
  base.hash ||
  base.pathname !== "/"
) {
  throw new Error("CUE_URL must be an HTTP(S) origin");
}
if (
  token &&
  base.protocol !== "https:" &&
  !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)
) {
  throw new Error("Use HTTPS or loopback with CUE_TOKEN");
}

const choices = new Map();
const tools = [
  tool(
    "search",
    "Search Cue for authorized media. Show choices and ask the user to select a version before queuing.",
    "query"
  ),
  tool(
    "status",
    "Read recent Cue tasks on the configured drive, or check one task by ref. Only verified media counts as complete.",
    "ref",
    false
  ),
  ...(drive
    ? [
        tool(
          "enqueue",
          "Submit a selected Cue resource to the configured 115 drive once. Requires approval. Check status before reporting success.",
          "choice"
        ),
      ]
    : []),
];

function tool(name, description, key, required = true) {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { [key]: { type: "string", minLength: 1, maxLength: 100 } },
      required: required ? [key] : [],
    },
  };
}

async function cue(path, body) {
  const response = await fetch(new URL(path, base), {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error("Cue unavailable");
  return response.json();
}

function title(item) {
  if (
    typeof item.title !== "string" ||
    !item.title.trim() ||
    /(?:magnet:|https?:|[\u0000-\u001f])/i.test(item.title)
  )
    return undefined;
  return item.title.slice(0, 120);
}

function task(item) {
  if (
    !item?.id ||
    typeof item.id !== "string" ||
    (drive && item.downloader_id !== drive)
  )
    throw new Error("Invalid Cue task");
  const ref =
    "task_" +
    createHash("sha256")
      .update(base.origin + "/" + item.id)
      .digest("hex")
      .slice(0, 16);
  const states = [
    "queued",
    "submitting",
    "submitted",
    "downloading",
    "downloaded",
    "completed",
    "needs_review",
    "failed",
    "cancelled",
  ];
  const status = states.includes(item.status) ? item.status : "unknown";
  const files = Array.isArray(item.files) ? item.files.length : 0;
  return {
    ref,
    title: title(item),
    status,
    files,
    verified: status === "completed" && files > 0,
  };
}

async function run(name, args) {
  if (name === "search") {
    const query = typeof args.query === "string" && args.query.trim();
    if (!query || query.length > 100) return { error: "invalid_query" };
    const data = await cue("/api/search?q=" + encodeURIComponent(query));
    if (!Array.isArray(data.items) || !Array.isArray(data.errors))
      throw new Error("Invalid search");
    const items = [];
    for (const item of data.items.slice(0, 10)) {
      if (
        !item ||
        !title(item) ||
        typeof item.id !== "string" ||
        !/^[a-f0-9]{24}$/.test(item.id)
      )
        continue;
      const choice = randomUUID();
      if (choices.size >= 100) choices.delete(choices.keys().next().value);
      choices.set(choice, { id: item.id, expires: Date.now() + 600000 });
      const row = { choice, title: title(item) };
      for (const key of ["year", "resolution", "size"])
        if (Number.isSafeInteger(item[key]) && item[key] > 0)
          row[key] = item[key];
      items.push(row);
    }
    return {
      items,
      omitted: data.items.length - items.length,
      failedSources: data.errors.length,
    };
  }
  if (name === "enqueue" && drive) {
    const selected = choices.get(args.choice);
    // Consume before dispatch. A timeout cannot tell us whether Cue received the write.
    choices.delete(args.choice);
    if (!selected || selected.expires <= Date.now())
      return { error: "expired_or_used_choice" };
    return task(
      await cue("/api/tasks", {
        resource_id: selected.id,
        downloader_id: drive,
      })
    );
  }
  if (name === "status") {
    const data = await cue("/api/tasks");
    if (!Array.isArray(data)) throw new Error("Invalid tasks");
    const rows = data
      .filter((row) => !drive || row?.downloader_id === drive)
      .map(task);
    if (args.ref !== undefined)
      return (
        rows.find((row) => row.ref === args.ref) ?? { error: "unknown_task" }
      );
    return { tasks: rows.slice(0, 10), omitted: Math.max(0, rows.length - 10) };
  }
  return { error: "unsupported_tool" };
}

async function handle(message) {
  switch (message.method) {
    case "initialize":
      return {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "cue", version: "1" },
      };
    case "ping":
      return {};
    case "tools/list":
      return { tools };
    case "tools/call": {
      const name = message.params?.name;
      const result = await run(name, message.params?.arguments ?? {}).catch(
        () => ({
          error:
            name === "enqueue"
              ? "submission_unknown_check_status_do_not_retry"
              : "cue_unavailable",
        })
      );
      return {
        isError: Boolean(result.error),
        structuredContent: result,
        content: [{ type: "text", text: JSON.stringify(result) }],
      };
    }
    default:
      return undefined;
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    console.log(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      })
    );
    continue;
  }
  if (message?.id === undefined) continue;
  const result = await handle(message);
  console.log(
    JSON.stringify({
      jsonrpc: "2.0",
      id: message.id,
      ...(result
        ? { result }
        : { error: { code: -32601, message: "Method not found" } }),
    })
  );
}

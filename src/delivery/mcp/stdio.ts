import type { Readable, Writable } from "node:stream";
import type { ThebeAgent } from "../../agent/interface.ts";
import { createThebeHttpContext } from "../http/context.ts";
import { handleMcp } from "../http/routes/extensions/mcp.ts";

export const STDIO_CALLER_FINGERPRINT = "stdio:local";
const MAX_STDIO_MESSAGE_BYTES = 10 * 1024 * 1024;
const MODERN_PROTOCOL_VERSION = "2026-07-28";
const PROTOCOL_VERSION_META = "io.modelcontextprotocol/protocolVersion";
const NAMED_METHODS = new Set(["tools/call", "resources/read", "prompts/get"]);
const OVERSIZED_LINE = Symbol("oversized_line");

export type McpStdioServer = {
  /** Handles one newline-delimited JSON-RPC message and returns one output line, if a response is due. */
  handleLine(line: string): Promise<string | undefined>;
};

/**
 * The local MCP transport. It uses the same route as `/mcp`, so tools/list, approvals, irreversible
 * checks, quiesce behavior and audit are shared. A spawned stdio process is an explicit local caller
 * with the same authority as the owner's shared token, never an unauthenticated bypass.
 */
export function createMcpStdioServer(options: {
  agent: ThebeAgent;
  version: string;
  callerName?: string;
}): McpStdioServer {
  const caller = {
    name: options.callerName ?? "stdio",
    fingerprint: STDIO_CALLER_FINGERPRINT,
    writes: true,
    irreversible: true,
  };

  return {
    async handleLine(line) {
      if (Buffer.byteLength(line) > MAX_STDIO_MESSAGE_BYTES) {
        return JSON.stringify(
          rpcError(null, -32600, "Request exceeds the 10MB stdio limit")
        );
      }
      let body: unknown;
      try {
        body = JSON.parse(line);
      } catch {
        return JSON.stringify(rpcError(null, -32700, "Parse error"));
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return JSON.stringify(
          rpcError(null, -32600, "Expected one JSON-RPC object")
        );
      }
      const request = requestFor(body as Record<string, unknown>);
      const response = await handleMcp(
        createThebeHttpContext(request, {
          version: options.version,
          agent: options.agent,
          caller,
          path: "/mcp",
        })
      );
      if (response.status === 202 || response.status === 204) return undefined;
      return (await response.text()) || undefined;
    },
  };
}

/** Runs the newline-delimited protocol loop. stdout is reserved for these returned messages. */
export async function serveMcpStdio(options: {
  server: McpStdioServer;
  input: Readable;
  output: Writable;
  signal?: AbortSignal;
  maxLineBytes?: number;
}): Promise<void> {
  const maxBytes = options.maxLineBytes ?? MAX_STDIO_MESSAGE_BYTES;
  const lineError = JSON.stringify(
    rpcError(null, -32600, "Request exceeds the stdio limit")
  );
  const queue: Array<string | typeof OVERSIZED_LINE> = [];
  let chunks: Buffer[] = [];
  let bufferedBytes = 0;
  let dropping = false;
  let ended = false;
  let streamError: unknown;
  let wake: (() => void) | undefined;
  const notify = () => {
    const resolve = wake;
    wake = undefined;
    resolve?.();
  };

  const onData = (raw: Buffer | string) => {
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    let offset = 0;
    while (offset < buf.length) {
      const nl = buf.indexOf(0x0a, offset);
      const end = nl === -1 ? buf.length : nl;
      const slice = buf.subarray(offset, end);
      if (!dropping) {
        if (bufferedBytes + slice.length > maxBytes) {
          chunks = [];
          bufferedBytes = 0;
          dropping = true;
        } else if (slice.length > 0) {
          chunks.push(Buffer.from(slice));
          bufferedBytes += slice.length;
        }
      }
      if (nl !== -1) {
        if (dropping) {
          dropping = false;
          queue.push(OVERSIZED_LINE);
        } else {
          const lineBuf =
            chunks.length === 1
              ? chunks[0]!
              : Buffer.concat(chunks, bufferedBytes);
          chunks = [];
          bufferedBytes = 0;
          const line = lineBuf.toString("utf8").replace(/\r$/, "").trim();
          if (line) queue.push(line);
        }
        offset = nl + 1;
      } else {
        break;
      }
    }
    notify();
  };

  const onEnd = () => {
    if (ended) return;
    ended = true;
    if (dropping) {
      dropping = false;
      queue.push(OVERSIZED_LINE);
    } else if (bufferedBytes > 0) {
      const lineBuf =
        chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, bufferedBytes);
      chunks = [];
      bufferedBytes = 0;
      const line = lineBuf.toString("utf8").replace(/\r$/, "").trim();
      if (line) queue.push(line);
    }
    notify();
  };

  const onError = (error: unknown) => {
    streamError = error;
    onEnd();
  };

  const onAbort = () => notify();

  options.input.on("data", onData);
  options.input.once("end", onEnd);
  options.input.once("close", onEnd);
  options.input.once("error", onError);
  options.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    for (;;) {
      while (queue.length > 0) {
        if (options.signal?.aborted) break;
        const item = queue.shift()!;
        const response =
          item === OVERSIZED_LINE
            ? lineError
            : await options.server.handleLine(item);
        if (!response) continue;
        await writeLine(options.output, response);
        if (options.signal?.aborted) break;
      }
      if (options.signal?.aborted) break;
      if (streamError !== undefined) throw streamError;
      if (ended) break;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  } finally {
    options.input.off("data", onData);
    options.input.off("end", onEnd);
    options.input.off("close", onEnd);
    options.input.off("error", onError);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

function requestFor(body: Record<string, unknown>): Request {
  const method = typeof body.method === "string" ? body.method : "";
  const params =
    body.params &&
    typeof body.params === "object" &&
    !Array.isArray(body.params)
      ? (body.params as Record<string, unknown>)
      : {};
  const meta =
    params._meta &&
    typeof params._meta === "object" &&
    !Array.isArray(params._meta)
      ? (params._meta as Record<string, unknown>)
      : {};
  const protocolVersion =
    typeof meta[PROTOCOL_VERSION_META] === "string"
      ? meta[PROTOCOL_VERSION_META]
      : undefined;
  const headers = new Headers({ "content-type": "application/json" });
  if (
    method !== "initialize" &&
    (protocolVersion !== undefined || method === "server/discover")
  ) {
    headers.set(
      "mcp-protocol-version",
      protocolVersion || MODERN_PROTOCOL_VERSION
    );
    headers.set("mcp-method", method);
    if (NAMED_METHODS.has(method)) {
      const value =
        method === "resources/read"
          ? params.uri
          : typeof params.name === "string"
            ? params.name
            : "";
      if (typeof value === "string")
        headers.set("mcp-name", headerValue(value));
    }
  }
  return new Request("http://127.0.0.1/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function headerValue(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?base64?${Buffer.from(value).toString("base64")}?=`;
}

function rpcError(
  id: unknown,
  code: number,
  message: string
): Record<string, unknown> {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function writeLine(output: Writable, line: string): Promise<void> {
  return new Promise((resolve, reject) => {
    output.write(`${line}\n`, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

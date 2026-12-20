import { createServer, type IncomingMessage, type Server } from "node:http";
import type { createThebeHttpHandler } from "../handler.ts";

export const MAX_HTTP_BODY_BYTES = 10 * 1024 * 1024;
export const DEFAULT_HTTP_DRAIN_TIMEOUT_MS = 15_000;

export type ThebeNodeMiddleware = (
  request: IncomingMessage,
  response: import("node:http").ServerResponse
) => boolean | Promise<boolean>;

export type ThebeListenOptions = {
  host?: string;
  port?: number;
  /** Maximum time to wait for a backpressured response socket to drain before dropping it. */
  drainTimeoutMs?: number;
  /** Handles protocol-specific Node requests before conversion to the fetch API. */
  nodeMiddleware?: ThebeNodeMiddleware;
};

export async function listenThebeHttp(
  app: ReturnType<typeof createThebeHttpHandler>,
  options: ThebeListenOptions = {}
): Promise<{ server: Server; url: string; bind: string }> {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 8787;
  const drainTimeoutMs =
    options.drainTimeoutMs ?? DEFAULT_HTTP_DRAIN_TIMEOUT_MS;
  const server = createServer((req, res) => {
    void handleNode(app, req, res, options.nodeMiddleware, drainTimeoutMs);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });
  const address = server.address();
  const bound = address && typeof address === "object" ? address.port : port;
  const wildcard = host === "0.0.0.0" || host === "::";
  const urlHost = wildcard ? "127.0.0.1" : host;
  const bind = `${host}:${bound}`;
  return { server, url: `http://${urlHost}:${bound}`, bind };
}

async function handleNode(
  app: ReturnType<typeof createThebeHttpHandler>,
  req: IncomingMessage,
  res: import("node:http").ServerResponse,
  nodeMiddleware?: ThebeNodeMiddleware,
  drainTimeoutMs: number = DEFAULT_HTTP_DRAIN_TIMEOUT_MS
): Promise<void> {
  try {
    if (await nodeMiddleware?.(req, res)) return;
    const abort = new AbortController();
    const onReqClose = () => {
      if (!req.complete && !abort.signal.aborted) {
        abort.abort();
      }
    };
    const onReqAborted = () => {
      if (!abort.signal.aborted) {
        abort.abort();
      }
    };
    const onResAbortCheck = () => {
      if (!res.writableFinished && !abort.signal.aborted) {
        abort.abort();
      }
    };
    req.on("close", onReqClose);
    req.on("aborted", onReqAborted);
    res.on("close", onResAbortCheck);
    let request: Request;
    try {
      request = await toRequest(req, abort.signal);
    } catch (error) {
      req.off("close", onReqClose);
      req.off("aborted", onReqAborted);
      res.off("close", onResAbortCheck);
      throw error;
    }
    const response = await app.handle(request);
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key] = value;
    });
    res.writeHead(response.status, headers);
    if (!response.body) {
      req.off("close", onReqClose);
      req.off("aborted", onReqAborted);
      res.off("close", onResAbortCheck);
      res.end();
      return;
    }
    const reader = response.body.getReader();
    let clientClosed = false;
    const cancelStream = () => {
      if (clientClosed) return;
      clientClosed = true;
      void reader.cancel();
    };
    const onResponseClose = () => {
      if (!res.writableFinished) cancelStream();
    };
    res.on("close", onResponseClose);
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || clientClosed || res.destroyed || res.writableEnded) {
          break;
        }
        if (value && !res.write(value)) {
          const drained = await waitForResponseDrain(res, drainTimeoutMs);
          if (!drained) {
            cancelStream();
            res.destroy();
            break;
          }
        }
      }
    } finally {
      req.off("close", onReqClose);
      req.off("aborted", onReqAborted);
      res.off("close", onResAbortCheck);
      res.off("close", onResponseClose);
    }
    if (!res.destroyed && !res.writableEnded) {
      res.end();
    }
  } catch (error) {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const statusHint =
      error && typeof error === "object" && "status" in error
        ? Number((error as { status: unknown }).status)
        : 500;
    const status =
      Number.isInteger(statusHint) && statusHint >= 400 && statusHint < 600
        ? statusHint
        : 500;
    res.writeHead(status, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })
    );
    req.destroy();
  }
}

function waitForResponseDrain(
  res: import("node:http").ServerResponse,
  timeoutMs: number
): Promise<boolean> {
  if (res.destroyed || res.writableEnded) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (drained: boolean) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      res.off("drain", onDrain);
      res.off("close", onStop);
      res.off("error", onStop);
      resolve(drained);
    };
    const onDrain = () => finish(true);
    const onStop = () => finish(false);
    res.on("drain", onDrain);
    res.on("close", onStop);
    res.on("error", onStop);
    if (timeoutMs > 0) {
      timer = setTimeout(() => finish(false), timeoutMs);
    }
  });
}

async function toRequest(
  req: IncomingMessage,
  signal: AbortSignal
): Promise<Request> {
  const host = req.headers.host ?? "127.0.0.1";
  const url = `http://${host}${req.url ?? "/"}`;
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") {
      headers.set(key, value);
    } else if (Array.isArray(value)) {
      headers.set(key, value.join(", "));
    }
  }
  const method = req.method ?? "GET";
  if (method === "GET" || method === "HEAD") {
    return new Request(url, { method, headers, signal });
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > MAX_HTTP_BODY_BYTES) {
      const error = new Error("Payload Too Large") as Error & {
        status: number;
      };
      error.status = 413;
      throw error;
    }
    chunks.push(buf);
  }
  return new Request(url, {
    method,
    headers,
    body: Buffer.concat(chunks),
    signal,
  });
}

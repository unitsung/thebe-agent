import type { Json } from "./types.ts";

export class AdminApiError extends Error {
  readonly name = "AdminApiError";
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string
  ) {
    super(message);
  }
  get maintenance() {
    return (
      this.status === 503 &&
      (this.code === "quiesced" || /quiesced|maintenance/i.test(this.message))
    );
  }
}

export function apiOrigin(): string {
  if (typeof document === "undefined") return "";
  const url = new URL(location.origin);
  const port = document.querySelector<HTMLMetaElement>(
    'meta[name="thebe-api-port"]'
  );
  if (port) url.port = port.content;
  return url.origin;
}

export async function request(
  token: string,
  path: string,
  method = "GET",
  body?: unknown
): Promise<Json> {
  const response = await fetch(apiOrigin() + path, {
    method,
    cache: "no-store",
    redirect: "error",
    // Indexer and cloud drive searches answer far slower than other reads.
    ...(method === "GET" || path === "/v1/system/restart"
      ? {
          signal: AbortSignal.timeout(
            /^\/v1\/(resources\/search|personal\/(cloudsaver|mediary)\/)/.test(
              path
            )
              ? 65000
              : 20000
          ),
        }
      : {}),
    headers: {
      "X-Thebe-Token": token,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error =
      data &&
      typeof data === "object" &&
      "error" in data &&
      typeof data.error === "string"
        ? data.error
        : `Request failed (${response.status})`;
    const code =
      data &&
      typeof data === "object" &&
      "code" in data &&
      typeof data.code === "string"
        ? data.code
        : undefined;
    throw new AdminApiError(response.status, error, code);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("The server returned an invalid response");
  }
  return data as Json;
}

/** Images need the token header, which an <img> element cannot send. */
export async function requestImage(token: string, path: string): Promise<Blob> {
  const response = await fetch(apiOrigin() + path, {
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    headers: { "X-Thebe-Token": token },
  });
  if (!response.ok) {
    throw new AdminApiError(response.status, "Image unavailable");
  }
  return response.blob();
}

export function errorMessage(value: unknown): string {
  return value instanceof Error ? value.message : "Request failed";
}

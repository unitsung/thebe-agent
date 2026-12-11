import type { Json } from "./types.ts";

export async function request(
  token: string,
  path: string,
  method = "GET",
  body?: unknown
): Promise<Json> {
  const response = await fetch(path, {
    method,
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
    throw new Error(error);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Core returned an invalid response");
  }
  return data as Json;
}

export function errorMessage(value: unknown): string {
  return value instanceof Error ? value.message : "Request failed";
}

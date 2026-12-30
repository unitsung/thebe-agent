import type {
  NotificationDeliveryAttempt,
  NotificationSendInput,
} from "../../../agent/communication/notifications/types.ts";

export type HttpResult =
  | { kind: "response"; response: Response; body: unknown; text: string }
  | { kind: "unreadable" }
  | { kind: "error"; error: unknown };

async function readHttpResult(response: Response): Promise<HttpResult> {
  let text: string;
  try {
    text = await response.text();
  } catch {
    if (response.ok) return { kind: "unreadable" };
    return { kind: "response", response, body: undefined, text: "" };
  }
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  return { kind: "response", response, body, text };
}

export async function postJson(
  fetchImpl: typeof fetch,
  url: string,
  body: unknown,
  options: {
    headers?: Record<string, string>;
    timeoutMs?: number;
    method?: string;
  } = {}
): Promise<HttpResult> {
  try {
    const response = await fetchImpl(url, {
      method: options.method ?? "POST",
      headers: {
        "content-type": "application/json",
        ...options.headers,
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
    return readHttpResult(response);
  } catch (error) {
    return { kind: "error", error };
  }
}

export function classifyHttp(
  result: HttpResult,
  options: {
    detail?: string;
    /** Statuses that mean "try later" rather than "never". */
    retryStatuses?: readonly number[];
  } = {}
): NotificationDeliveryAttempt {
  if (result.kind === "error") {
    return networkFailure(result.error);
  }
  if (result.kind === "unreadable")
    return { status: "unknown", reason: "provider_response_invalid" };
  const status = result.response.status;
  if (status >= 200 && status < 300) return { status: "sent" };
  const detail = options.detail;
  const suffix = detail ? `: ${detail}` : "";
  if (status === 408 || status === 425 || status === 429) {
    return {
      status: "retry",
      reason: `provider_busy (${status})${suffix}`,
      ...retryAfter(result.response),
    };
  }
  if ((options.retryStatuses ?? []).includes(status) || status >= 500) {
    return {
      status: "retry",
      reason: `provider_unavailable (${status})${suffix}`,
      ...retryAfter(result.response),
    };
  }
  if (status >= 400) {
    return {
      status: "discard",
      reason: `provider_refused (${status})${suffix}`,
    };
  }
  return {
    status: "discard",
    reason: `unexpected_status (${status})${suffix}`,
  };
}

/** A request already on the wire that timed out may have reached the platform. */
export function networkFailure(error: unknown): NotificationDeliveryAttempt {
  const name =
    error && typeof error === "object" && "name" in error
      ? String((error as { name?: unknown }).name)
      : "";
  if (name === "TimeoutError" || name === "AbortError") {
    return { status: "unknown", reason: "request timed out" };
  }
  return { status: "retry", reason: "network error" };
}

export function retryAfter(response: Response): { retryAfterMs?: number } {
  const raw = response.headers.get("retry-after")?.trim();
  if (!raw) return {};
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return { retryAfterMs: Math.min(seconds * 1_000, 5 * 60_000) };
  }
  const at = Date.parse(raw);
  if (Number.isFinite(at)) {
    return {
      retryAfterMs: Math.min(Math.max(0, at - Date.now()), 5 * 60_000),
    };
  }
  return {};
}

export function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  if (limit < 1) return "";
  const end = limit - 1;
  const splitPair =
    text.charCodeAt(end) >= 0xdc00 && text.charCodeAt(end) <= 0xdfff;
  return text.slice(0, splitPair ? end - 1 : end) + "…";
}

export function truncateWithLink(
  text: string,
  link: string | undefined,
  limit: number
): string {
  const suffix = link && link.length + 2 < limit ? `\n\n${link}` : "";
  return truncate(text, limit - suffix.length) + suffix;
}

export function truncateUtf8(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text) <= maxBytes) return text;
  const remaining = maxBytes - Buffer.byteLength("…");
  if (remaining < 0) return "";
  const bytes = new Uint8Array(remaining);
  const { read } = new TextEncoder().encodeInto(text, bytes);
  return text.slice(0, read) + "…";
}

export function addressValue(
  address: Record<string, string> | undefined,
  key: string
): string | undefined {
  const value = address?.[key]?.trim();
  return value || undefined;
}

/** The one text every channel sends: title, body, then the deep link when there is one. */
export function renderNotice(
  input: NotificationSendInput,
  options: { separator?: string; link?: boolean } = {}
): string {
  return [
    input.notification.title,
    input.notification.body,
    ...(options.link === false || !input.notification.deepLink
      ? []
      : [input.notification.deepLink]),
  ].join(options.separator ?? "\n\n");
}

/** An address may name a server; only an absolute HTTP(S) URL with no embedded credentials is one. */
export function httpUrl(
  value: string | undefined,
  options: { allowHttp?: boolean } = {}
): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    const allowsPlain = options.allowHttp !== false && url.protocol === "http:";
    if (url.protocol !== "https:" && !allowsPlain) return undefined;
    if (url.username || url.password) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

export async function postForm(
  fetchImpl: typeof fetch,
  url: string,
  body: URLSearchParams,
  options: {
    headers?: Record<string, string>;
    timeoutMs?: number;
    method?: string;
  } = {}
): Promise<HttpResult> {
  try {
    const response = await fetchImpl(url, {
      method: options.method ?? "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...options.headers,
      },
      body: body.toString(),
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    });
    return readHttpResult(response);
  } catch (error) {
    return { kind: "error", error };
  }
}

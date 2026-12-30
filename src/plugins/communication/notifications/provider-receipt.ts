import type { NotificationDeliveryAttempt } from "../../../agent/communication/notifications/types.ts";
import { classifyHttp, type HttpResult } from "./shared.ts";

type Provider = "bark" | "dingtalk" | "feishu" | "wecom";

function responseCode(
  provider: Provider,
  body: Record<string, unknown>
): unknown {
  switch (provider) {
    case "bark":
      return body.code;
    case "feishu":
      return "code" in body ? body.code : body.StatusCode;
    case "wecom":
      return body.errcode;
    case "dingtalk":
      // DingTalk documents a number but also returns decimal strings.
      return typeof body.errcode === "string" &&
        /^(?:-1|0|[1-9]\d*)$/.test(body.errcode)
        ? Number(body.errcode)
        : body.errcode;
  }
}

export function providerReceipt(
  result: HttpResult,
  provider: Provider
):
  | Exclude<NotificationDeliveryAttempt, { status: "sent" }>
  | { status: "received"; code: number; body: Record<string, unknown> } {
  const http = classifyHttp(result);
  if (http.status !== "sent") return http;
  if (result.kind === "response" && isObject(result.body)) {
    const code = responseCode(provider, result.body);
    if (typeof code === "number" && Number.isSafeInteger(code)) {
      return { status: "received", code, body: result.body };
    }
  }
  return { status: "unknown", reason: "provider_response_invalid" };
}

function isObject(body: unknown): body is Record<string, unknown> {
  return body !== null && typeof body === "object" && !Array.isArray(body);
}

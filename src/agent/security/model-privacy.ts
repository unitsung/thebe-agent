import { REDACTED, redactStructured, redactToolOutput } from "./redaction.ts";

function maskText(text: string): string {
  return redactToolOutput(text)
    .replace(
      /-----BEGIN (?:[\w ]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[\w ]+ )?PRIVATE KEY-----|$)/g,
      REDACTED
    )
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi, "$1 " + REDACTED)
    .replace(/(\b[a-z][\w+.-]{0,20}:\/\/)[^/\s@]+@/gi, "$1" + REDACTED + "@")
    .replace(
      /(密码|口令|验证码|密钥|令牌)[ \t]*(?:是|为|[:：=])[ \t]*[^\s，。；、]+/gu,
      "$1=" + REDACTED
    )
    .replace(/[\w.+%-]{1,64}@[\w.-]{1,253}\.[a-z]{2,}\b/gi, "[EMAIL]")
    .replace(
      /(?<![\w-])(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?![\w-])/g,
      "[PHONE]"
    )
    .replace(
      /(?<![\w-])\d{6}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?![\w-])/g,
      "[ID_NUMBER]"
    )
    .replace(
      /(?<![\d.])(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}(?![\d.])/g,
      "[LAN_IP]"
    );
}

// Keep request routing, tool schemas, call IDs, signatures and binary blocks intact.
const textFields = new Set([
  "messages",
  "contents",
  "content",
  "parts",
  "text",
  "prompt",
  "system",
  "instructions",
  "systemInstruction",
  "input",
  "output",
  "arguments",
  "reasoning_content",
  "thinking",
  "description",
]);

function maskValue(value: unknown, field: string): unknown {
  if (typeof value === "string")
    return textFields.has(field) ? maskText(value) : value;
  if (Array.isArray(value)) return value.map((item) => maskValue(item, field));
  if (!value || typeof value !== "object") return value;
  if (
    field === "arguments" ||
    field === "args" ||
    field === "response" ||
    field === "toolInput"
  ) {
    return maskArgument(redactStructured(value));
  }
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return value;
  const toolUse =
    "type" in value &&
    (value.type === "tool_use" || value.type === "server_tool_use");
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === "parameters" || key === "input_schema" || key === "inputSchema"
        ? item
        : maskValue(item, toolUse && key === "input" ? "toolInput" : key),
    ])
  );
}

function maskArgument(value: unknown): unknown {
  if (typeof value === "string") return maskText(value);
  if (Array.isArray(value)) return value.map(maskArgument);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, maskArgument(v)])
    );
  return value;
}

export function maskModelPayload(payload: unknown): unknown {
  // Pi continues with the original payload if a hook throws. An invalid request
  // must instead reach the provider without the unfiltered transcript.
  try {
    return maskValue(payload, "prompt");
  } catch {
    return {};
  }
}

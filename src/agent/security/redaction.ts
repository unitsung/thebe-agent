export const REDACTED = "***REDACTED***";
export const DEFAULT_LOG_TAIL = 200;
export const TRUNCATION_MARKER = "[... truncated ...]";
const HIGH_RISK_TOOL_NAMES = new Set([
  "bash",
  "service_write",
  "navidrome_playlist_delete",
]);

const CREDENTIAL_WORD =
  /^(password|passwd|pass|passphrase|tokens?|secrets?|credentials?|private|authorization|cookies?|apikey|accesstoken|refreshtoken|clientsecret|privatekey|mfacode|otp)$/;

function isCredentialKey(
  key: string,
  source: "field" | "env" = "field"
): boolean {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const last = words.at(-1);
  if (last === "code" && words.at(-2) === "mfa") return true;
  if (source === "env") {
    return words.some(
      (word) =>
        word === "key" ||
        CREDENTIAL_WORD.test(word) ||
        /(?:password|passwd|passphrase|tokens?|secrets?|credentials?|cookies?|apikey|privatekey)$/.test(
          word
        )
    );
  }
  if (last === "key") {
    return (
      words.length === 1 ||
      /^(api|access|app|application|auth|client|device|private|secret|service|signing|encryption|ssh|webhook)$/.test(
        words.at(-2)!
      )
    );
  }
  return CREDENTIAL_WORD.test(last ?? "");
}

export function redactEnv(entries: string[]): string[] {
  return entries.map(redactEnvLine);
}

function redactEnvLine(line: string): string {
  const eq = line.indexOf("=");
  if (eq <= 0) {
    return line;
  }
  const key = line.slice(0, eq);
  if (isCredentialKey(key, "env")) {
    return `${key}=${REDACTED}`;
  }
  return redactToolOutput(line);
}

export function redactLogs(text: string, tail = DEFAULT_LOG_TAIL): string {
  const safeTail = Number.isFinite(tail)
    ? Math.min(DEFAULT_LOG_TAIL, Math.max(1, Math.trunc(tail)))
    : DEFAULT_LOG_TAIL;
  return truncateLogLines(redactToolOutput(text), safeTail);
}

export function redactToolOutput(text: string): string {
  // Runtime events can carry JSON that Core has already wrapped as untrusted.
  const fence = /^<tool_output tool="[A-Za-z0-9_.:/@-]+">\n/.exec(text);
  const end = "\n</tool_output>";
  if (fence && text.endsWith(end))
    return (
      redactFreeText(fence[0]) +
      redactPayload(text.slice(fence[0].length, -end.length)) +
      end
    );
  return redactPayload(text);
}

function redactPayload(text: string): string {
  if (/^\s*(?:\[|\{|")/.test(text)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Logs and errors can start with a bracket without being a JSON document.
    }
    if (parsed !== undefined) {
      // The original text can contain duplicate fields hidden by JSON.parse.
      return JSON.stringify(redactStructured(parsed));
    }
  }
  return redactFreeText(text);
}

function redactFreeText(text: string): string {
  return redactAssignments(text)
    .replace(/\b[0-9a-f]{40}\b/gi, REDACTED)
    .replace(/\bsk-[A-Za-z0-9_-]+\b/g, REDACTED);
}

// Memory keeps the original text. Check the raw copy too, since JSON parsing
// can discard duplicate fields and serialization can change harmless whitespace.
export function containsCredential(text: string): boolean {
  return (
    redactFreeText(text) !== text || redactToolOutput(text).includes(REDACTED)
  );
}

export function redactErrorMessage(error: unknown): string {
  return redactToolOutput(
    error instanceof Error ? error.message : String(error)
  );
}

export function redactStructured(value: unknown): unknown {
  if (typeof value === "string") return redactToolOutput(value);
  if (Array.isArray(value)) return value.map(redactStructured);
  if (value && typeof value === "object") {
    return redactRecord(value);
  }
  return value;
}

export function redactRecord(value: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      redactFreeText(key),
      isCredentialKey(key) ? REDACTED : redactStructured(item),
    ])
  );
}

/** Static risk hint for the approval UI. */
export function permissionRisk(toolName: string): "high" | "standard" {
  return HIGH_RISK_TOOL_NAMES.has(toolName) ? "high" : "standard";
}

/** Redacted, truncated rendering of a tool input for approval display. */
export function summarizeArgs(args: unknown, maxChars = 500): string {
  let redacted: string;
  if (typeof args === "string") {
    redacted = redactToolOutput(args);
  } else {
    try {
      redacted = JSON.stringify(redactStructured(args)) ?? "";
    } catch {
      return "";
    }
  }
  return redacted.length > maxChars
    ? `${redacted.slice(0, maxChars)}${TRUNCATION_MARKER}`
    : redacted;
}

// Errors and log lines can contain fragments of JSON or shell assignments.
// A space or comma alone is not a reliable end of a password.
function redactAssignments(text: string): string {
  // Header credentials may include base64 padding or multiple cookie assignments.
  const assignment =
    /(?<![\w-])(?:(?<header>(?:proxy-)?authorization|(?:set-)?cookie)[ \t]*[:=][ \t]*|(?<key>[\w-]+)["']?\s*[:=]\s*)/gi;
  let output = "";
  let offset = 0;
  let match: RegExpExecArray | null;
  while ((match = assignment.exec(text))) {
    const { header, key } = match.groups!;
    if (!header && !isCredentialKey(key!)) continue;
    const start = assignment.lastIndex;
    const marker = match[0].includes('"') ? JSON.stringify(REDACTED) : REDACTED;
    output += text.slice(offset, start) + marker;
    if (header) {
      const lineEnd = /[\r\n]/g;
      lineEnd.lastIndex = start;
      offset = lineEnd.exec(text)?.index ?? text.length;
    } else {
      offset = credentialEnd(text, start, key!);
    }
    assignment.lastIndex = offset;
  }
  return output + text.slice(offset);
}

function credentialEnd(text: string, start: number, key: string): number {
  // Token formats with a known boundary can be followed by a diagnostic on the same line.
  if (/token$/i.test(key)) {
    const token = /(?:sk-[\w-]+|[a-f0-9]{40}|\*{3}REDACTED\*{3})(?=\s|$)/iy;
    token.lastIndex = start;
    if (token.test(text)) return token.lastIndex;
  }
  if (!['"', "'", "{", "["].includes(text[start] ?? "")) {
    const next = /[\r\n]|[ \t](?=[\w-]+=)/g;
    next.lastIndex = start;
    return next.exec(text)?.index ?? text.length;
  }
  let depth = 0;
  let quote: string | undefined;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === "\\") i++;
      else if (char === quote) quote = undefined;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "{" || char === "[") depth++;
    else if (char === "}" || char === "]") depth--;
    if (!quote && depth === 0) return i + 1;
  }
  return text.length;
}

function truncateLogLines(text: string, tail: number): string {
  const lines = text.split("\n");
  if (lines.length <= tail) {
    return text;
  }
  const kept = lines.slice(-tail);
  return `${TRUNCATION_MARKER}\n${kept.join("\n")}`;
}

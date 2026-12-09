const SUGGEST_MARKER = "```thebe:suggest";
const MAX_ITEMS = 3;
const MAX_LENGTH = 60;

export interface FollowUpSplit {
  visible: string;
  items: string[];
}

function parseSuggestPayload(payload: string): string[] {
  const trimmed = payload.trim();
  if (!trimmed) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }

  let raw: unknown[];
  if (Array.isArray(parsed)) {
    raw = parsed;
  } else if (
    parsed &&
    typeof parsed === "object" &&
    Array.isArray((parsed as { items?: unknown }).items)
  ) {
    raw = (parsed as { items: unknown[] }).items;
  } else {
    return [];
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const text = entry.trim();
    if (!text || text.length > MAX_LENGTH) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(text);
    if (result.length >= MAX_ITEMS) break;
  }
  return result;
}

function stripTrailingPartialMarker(text: string): string {
  const lastNewline = text.lastIndexOf("\n");
  const lineStart = lastNewline === -1 ? 0 : lastNewline + 1;
  const lastLine = text.slice(lineStart).trim();
  if (
    lastLine.length > 0 &&
    lastLine.startsWith("`") &&
    SUGGEST_MARKER.startsWith(lastLine)
  ) {
    return text.slice(0, lineStart);
  }
  return text;
}

/**
 * Strips ```thebe:suggest fenced blocks from assistant replies and extracts up to 3
 * follow-up suggestions. Unclosed blocks are stripped while streaming so raw JSON never flashes.
 */
export function splitFollowUps(
  content: string,
  options?: { streaming?: boolean }
): FollowUpSplit {
  let visible = content;
  let items: string[] = [];

  while (true) {
    const start = visible.indexOf(SUGGEST_MARKER);
    if (start === -1) break;
    const afterMarkerStart = start + SUGGEST_MARKER.length;
    const close = visible.indexOf("```", afterMarkerStart);
    if (close !== -1) {
      const payload = visible.slice(afterMarkerStart, close);
      items = parseSuggestPayload(payload);
      visible = visible.slice(0, start) + visible.slice(close + 3);
    } else {
      items = [];
      visible = visible.slice(0, start);
    }
  }

  if (options?.streaming) {
    visible = stripTrailingPartialMarker(visible);
  }

  return {
    visible: visible.trim(),
    items,
  };
}

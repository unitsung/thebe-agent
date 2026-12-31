const marker = "```thebe:suggest";
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function choices(payload: string): string[] {
  if (payload.length > 8192) return [];
  try {
    const parsed = JSON.parse(payload);
    const items = Array.isArray(parsed) ? parsed : parsed?.items;
    if (!Array.isArray(items)) return [];
    const valid = new Map<string, string>();
    for (const item of items) {
      if (typeof item !== "string") continue;
      const text = item.trim();
      // The composer expands slash-prefixed skill names on submit.
      if (
        !text ||
        /^\/|[\p{Cc}\p{Bidi_Control}]/u.test(text) ||
        Array.from(graphemes.segment(text)).length > 60
      )
        continue;
      const key = text.normalize("NFC").toLowerCase();
      if (!valid.has(key)) valid.set(key, text);
      if (valid.size === 3) break;
    }
    return [...valid.values()];
  } catch {
    return [];
  }
}

export function splitSuggestions(message: string) {
  const visible: string[] = [];
  let items: string[] = [];
  let payload: string[] | undefined;
  for (const line of message.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (payload) {
      if (trimmed === "```") {
        items = choices(payload.join("\n"));
        payload = undefined;
      } else payload.push(line);
    } else if (trimmed === marker) {
      items = [];
      payload = [];
    } else visible.push(line);
  }
  const last = visible.at(-1)?.trim();
  if (last && last.startsWith("```t") && marker.startsWith(last)) visible.pop();
  return { visible: visible.join("\n").trimEnd(), items };
}

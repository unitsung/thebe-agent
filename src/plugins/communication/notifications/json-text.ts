import { truncate } from "./shared.ts";

export function fitJsonText(
  text: string,
  options: { envelope: object; maxBytes: number; suffix?: string }
): string {
  const budget =
    options.maxBytes - Buffer.byteLength(JSON.stringify(options.envelope));
  const suffix = options.suffix ?? "";
  const tail =
    encodedBytes(suffix) + Math.min(3, encodedBytes(text)) <= budget
      ? suffix
      : "";
  const available = budget - encodedBytes(tail);
  if (encodedBytes(text) <= available) return text + tail;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (encodedBytes(truncate(text, mid)) <= available) low = mid;
    else high = mid - 1;
  }
  return truncate(text, low) + tail;
}

function encodedBytes(text: string): number {
  return Buffer.byteLength(JSON.stringify(text)) - 2;
}

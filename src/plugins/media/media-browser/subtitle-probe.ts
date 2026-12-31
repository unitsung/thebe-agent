import { createHash } from "node:crypto";
import type { SubtitleInspection } from "../../../agent/capabilities/media.ts";

const limit = 4_000_000;
const timing =
  /^(\d{1,2}:[0-5]\d:[0-5]\d[,.]\d{3})[ \t]+-->[ \t]+(\d{1,2}:[0-5]\d:[0-5]\d[,.]\d{3})$/;

function milliseconds(time: string) {
  const [hours, minutes, seconds, ms] = time.split(/[:,.]/).map(Number);
  return ((hours! * 60 + minutes!) * 60 + seconds!) * 1000 + ms!;
}

// Emby converts supported text formats to SRT. Compare those exports, not
// the original ASS styling or the language tags supplied by the library.
export function summarizeSrt(bytes: Buffer, durationMs?: number) {
  const text = new TextDecoder("utf-8", { fatal: true })
    .decode(bytes)
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!text || text.includes("\0")) return;
  let cues = 0,
    untimedBlocks = 0,
    hanCues = 0,
    firstMs = Infinity,
    lastMs = 0;
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split("\n");
    const start = /^\d+$/.test(lines[0]!) ? 1 : 0;
    const match = timing.exec(lines[start]?.trim() ?? "");
    if (!match) {
      // An ASS line break can leave a separate text block in the SRT export.
      if (!cues || start || block.includes("-->") || /\d+:\d\d:/.test(block))
        return;
      untimedBlocks++;
      continue;
    }
    const from = milliseconds(match[1]!);
    const to = milliseconds(match[2]!);
    const payload = lines
      .slice(start + 1)
      .join(" ")
      .trim();
    if (from >= to || !payload) return;
    firstMs = Math.min(firstMs, from);
    lastMs = Math.max(lastMs, to);
    cues++;
    if (/\p{Script=Han}/u.test(payload)) hanCues++;
  }
  const durationCheck: SubtitleInspection["groups"][number]["durationCheck"] =
    !durationMs ? "unknown" : lastMs > durationMs ? "overrun" : "within";
  return { cues, untimedBlocks, hanCues, firstMs, lastMs, durationCheck };
}

async function readTrack(
  url: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
  signal: AbortSignal
) {
  const response = await fetchImpl(url, { headers, signal, redirect: "error" });
  const reader = response.body?.getReader();
  if (!reader) return;
  try {
    if (
      response.status !== 200 ||
      Number(response.headers.get("content-length")) > limit
    )
      return;
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.length;
      if (size > limit) return;
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export async function inspectSidecars(options: {
  fetchImpl: typeof fetch;
  headers: Record<string, string>;
  url: string;
  sourceId: string;
  durationTicks: unknown;
  tracks: { index?: number; external?: boolean; format?: string }[];
  signal: AbortSignal;
}): Promise<SubtitleInspection> {
  const { fetchImpl, headers, url, sourceId, durationTicks, tracks, signal } =
    options;
  const duration =
    typeof durationTicks === "number" &&
    Number.isSafeInteger(durationTicks) &&
    durationTicks > 0
      ? Math.round(durationTicks / 10000)
      : undefined;
  const external = tracks.filter((track) => track.external);
  const groups = new Map<string, SubtitleInspection["groups"][number]>();
  let unchecked = external.length;
  for (const { index, format } of external.slice(0, 12)) {
    if (signal.aborted) break;
    if (
      index === undefined ||
      !Number.isSafeInteger(index) ||
      index < 0 ||
      !/^(?:srt|subrip|ass|ssa|webvtt|vtt)$/i.test(format ?? "") ||
      tracks.filter((s) => s.index === index).length !== 1
    )
      continue;
    try {
      const bytes = await readTrack(
        url + "/" + index + "/Stream.srt",
        headers,
        fetchImpl,
        signal
      );
      if (!bytes) continue;
      const digest = createHash("sha256").update(bytes).digest("hex");
      const previous = groups.get(digest);
      if (previous) previous.indexes.push(index);
      else {
        const stats = summarizeSrt(bytes, duration);
        if (!stats) continue;
        groups.set(digest, { indexes: [index], ...stats });
      }
      unchecked--;
    } catch {
      // An unavailable or malformed track is not evidence of a missing subtitle.
    }
  }
  return {
    sourceId,
    externalTracks: external.length,
    unchecked,
    groups: [...groups.values()],
  };
}

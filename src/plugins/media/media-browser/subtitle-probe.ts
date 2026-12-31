import { createHash } from "node:crypto";
import {
  embeddedReference,
  readableSubtitle,
  type SubtitleInspection,
} from "../../../agent/capabilities/media.ts";

const limit = 4_000_000;
const timing =
  /^(\d{1,2}:[0-5]\d:[0-5]\d[,.]\d{3})[ \t]+-->[ \t]+(\d{1,2}:[0-5]\d:[0-5]\d[,.]\d{3})$/;

function milliseconds(time: string) {
  const [hours, minutes, seconds, ms] = time.split(/[:,.]/).map(Number);
  return ((hours! * 60 + minutes!) * 60 + seconds!) * 1000 + ms!;
}

// Emby converts supported text formats to SRT. Compare those exports, not
// the original ASS styling or the language tags supplied by the library.
function parseSrt(bytes: Buffer, durationMs?: number, collectTiming = false) {
  const text = new TextDecoder("utf-8", { fatal: true })
    .decode(bytes)
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!text || text.includes("\0")) return;
  const boundaries: number[] = [];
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
    if (
      collectTiming &&
      cues < 20000 &&
      !payload.includes("-->") &&
      from >= (boundaries.at(-2) ?? 0)
    )
      boundaries.push(from, to);
    firstMs = Math.min(firstMs, from);
    lastMs = Math.max(lastMs, to);
    cues++;
    if (/\p{Script=Han}/u.test(payload)) hanCues++;
  }
  const durationCheck: SubtitleInspection["groups"][number]["durationCheck"] =
    !durationMs ? "unknown" : lastMs > durationMs ? "overrun" : "within";
  return {
    stats: { cues, untimedBlocks, hanCues, firstMs, lastMs, durationCheck },
    boundaries:
      !untimedBlocks && boundaries.length === 2 * cues ? boundaries : undefined,
  };
}

function compareBoundaries(
  sidecar: number[],
  embedded: number[],
  index: number
) {
  if (!embedded.length || embedded.length !== sidecar.length) return;
  let maxStartDeltaMs = 0,
    maxEndDeltaMs = 0;
  for (let i = 0; i < embedded.length; i += 2) {
    maxStartDeltaMs = Math.max(
      maxStartDeltaMs,
      Math.abs(sidecar[i]! - embedded[i]!)
    );
    maxEndDeltaMs = Math.max(
      maxEndDeltaMs,
      Math.abs(sidecar[i + 1]! - embedded[i + 1]!)
    );
  }
  return {
    index,
    comparedCues: embedded.length / 2,
    maxStartDeltaMs,
    maxEndDeltaMs,
  };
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
  compareTiming?: boolean;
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
  const timings = new Map<string, number[]>();
  let unchecked = external.length;
  for (const track of external.slice(0, 12)) {
    if (signal.aborted) break;
    const { index } = track;
    if (index === undefined || !readableSubtitle(track, tracks)) continue;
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
        const parsed = parseSrt(bytes, duration, options.compareTiming);
        if (!parsed) continue;
        groups.set(digest, { indexes: [index], ...parsed.stats });
        if (parsed.boundaries) timings.set(digest, parsed.boundaries);
      }
      unchecked--;
    } catch {
      // An unavailable or malformed track is not evidence of a missing subtitle.
    }
  }
  if (timings.size && !signal.aborted) {
    const index = embeddedReference(tracks);
    if (index !== undefined) {
      try {
        const bytes = await readTrack(
          url + "/" + index + "/Stream.srt",
          headers,
          fetchImpl,
          signal
        );
        const embedded = bytes && parseSrt(bytes, duration, true)?.boundaries;
        if (embedded) {
          for (const [digest, timeline] of timings) {
            const comparison = compareBoundaries(timeline, embedded, index);
            if (comparison) groups.get(digest)!.embeddedTiming = comparison;
          }
        }
      } catch {
        // A failed reference export does not invalidate an independently verified sidecar.
      }
    }
  }
  return {
    sourceId,
    externalTracks: external.length,
    unchecked,
    groups: [...groups.values()],
  };
}

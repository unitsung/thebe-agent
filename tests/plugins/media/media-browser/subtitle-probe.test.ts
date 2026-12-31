import { expect, it } from "vitest";
import { inspectSidecars } from "../../../../src/plugins/media/media-browser/subtitle-probe.ts";

// A reduced pair of observed Emby timelines with all caption text removed.
const intervals = [
  ["00:00:11,660 --> 00:00:12,400", "00:00:11,663 --> 00:00:12,403"],
  ["00:01:19,070 --> 00:01:20,600", "00:01:19,079 --> 00:01:20,602"],
  ["00:01:28,650 --> 00:01:30,820", "00:01:28,653 --> 00:01:30,829"],
  ["00:40:31,900 --> 00:40:33,250", "00:40:31,907 --> 00:40:33,256"],
];
const srt = (times: string[]) =>
  times.map((time, i) => [i + 1, time, "private"].join("\n")).join("\n\n");
const reference = intervals.map((row) => row[1]!);
const sidecar = intervals.map((row) => row[0]!);
const tracks = [
  { index: 2, external: false, format: "subrip" },
  { index: 3, external: false, format: "subrip" },
  { index: 4, external: true, format: "srt" },
];

async function inspect(
  embedded: string[] | Error,
  compareTiming = true,
  streams = tracks
) {
  const seen: string[] = [];
  const result = await inspectSidecars({
    sourceId: "selected",
    tracks: streams,
    url: "/selected/Subtitles",
    headers: {},
    durationTicks: 24643840000,
    compareTiming,
    signal: new AbortController().signal,
    fetchImpl: async (url) => {
      seen.push(String(url));
      if (String(url).endsWith("/4/Stream.srt"))
        return new Response(srt(sidecar));
      if (embedded instanceof Error) throw embedded;
      return new Response(srt(embedded));
    },
  });
  return { seen, result };
}

it("compares interior boundaries as well as endpoints and returns only aggregate evidence", async () => {
  const { seen, result } = await inspect(reference);
  expect(seen).toEqual([
    "/selected/Subtitles/4/Stream.srt",
    "/selected/Subtitles/2/Stream.srt",
  ]);
  expect(result.groups[0]?.embeddedTiming).toEqual({
    index: 2,
    comparedCues: 4,
    maxStartDeltaMs: 9,
    maxEndDeltaMs: 9,
  });
  expect(JSON.stringify(result)).not.toMatch(/private|00:01:|boundaries/);
});

it("skips extraction for ordinary reads or ambiguous track indexes", async () => {
  for (const reply of [
    await inspect(reference, false),
    await inspect(reference, true, [tracks[0]!, tracks[0]!, tracks[2]!]),
  ]) {
    expect(reply.seen).toEqual(["/selected/Subtitles/4/Stream.srt"]);
    expect(reply.result.groups[0]).not.toHaveProperty("embeddedTiming");
  }
});

it("preserves the sidecar without inferring a match on failed or non-comparable exports", async () => {
  for (const input of [
    new Error("timeout"),
    reference.slice(1),
    reference.toReversed(),
    [...reference, "invalid"],
  ]) {
    const { result } = await inspect(input);
    expect(result.groups[0]).toMatchObject({ indexes: [4], cues: 4 });
    expect(result.groups[0]).not.toHaveProperty("embeddedTiming");
    expect(result.unchecked).toBe(0);
  }
});

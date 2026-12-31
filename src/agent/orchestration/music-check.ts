import { z } from "zod";
import type {
  NavidromeLyrics,
  NavidromeProvider,
} from "../capabilities/navidrome.ts";
import type { CustomToolDefinition } from "../runtime/interface.ts";
import type { createPolicyEngine } from "../security/policy-engine.ts";

const field = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .refine((s) => !/(?:https?:|magnet:|\p{Cc})/iu.test(s));
const input = z.strictObject({
  title: field,
  artist: field.optional(),
  album: field.optional(),
  songId: field.optional(),
});
const normalize = (text: string) => text.normalize("NFKC").trim().toLowerCase();

export function lyricTiming(
  lyrics: NavidromeLyrics | undefined,
  seconds?: number
) {
  if (!lyrics?.lines.length) return { status: "missing" };
  if (!lyrics.synced) return { status: "plain", lines: lyrics.lines.length };
  const times = lyrics.lines.map((line) => line.startMilliseconds);
  const end = times.at(-1);
  const ordered = times.every(
    (t, i) =>
      typeof t === "number" &&
      Number.isFinite(t) &&
      t >= 0 &&
      (!i || t >= times[i - 1]!)
  );
  const durationKnown = seconds !== undefined && seconds > 0;
  return {
    status:
      !ordered ||
      end === undefined ||
      (durationKnown && end > seconds * 1000 + 2000)
        ? "check_timing"
        : durationKnown
          ? "timed"
          : "unknown_duration",
    lines: times.length,
    lastMilliseconds: end,
    translation: "unverified",
  };
}

export function musicCheckTool(
  provider: NavidromeProvider,
  policy: ReturnType<typeof createPolicyEngine>,
  caller: string
): CustomToolDefinition {
  return {
    name: "music_check",
    label: "Check music and lyrics",
    description:
      "Check a song in Navidrome before acquisition or after import. Pass the actual title, with artist and album separately. A unique match supplies libraryCard for Thebe. Returns versions, tags, artwork presence and lyric timing, never lyric text or URLs. Never downloads.",
    parameters: z.toJSONSchema(input, { io: "input" }),
    async execute(_call, params, signal) {
      const q = input.parse(params);
      const permit = (name: string) => {
        signal?.throwIfAborted();
        const d = policy.allow(name, caller);
        if (!d.ok) throw new Error(d.reason);
      };
      permit("navidrome_search");
      const { songs } = await provider.search(q.title, 20);
      const versions = songs.map(
        ({
          id,
          title,
          artist,
          album,
          duration,
          year,
          suffix,
          bitRate,
          coverArt,
        }) => ({
          id,
          title,
          artist,
          album,
          duration,
          year,
          suffix,
          bitRate,
          artwork: !!coverArt,
        })
      );
      const exact = versions.filter(
        (s) =>
          normalize(s.title) === normalize(q.title) &&
          (!q.artist ||
            (s.artist ?? "")
              .split(/[、,，;&]/u)
              .some((a) => normalize(a) === normalize(q.artist!)) ||
            normalize(s.artist ?? "") === normalize(q.artist)) &&
          (!q.album || normalize(s.album ?? "") === normalize(q.album)) &&
          (!q.songId || q.songId === s.id)
      );
      const partial = songs.length >= 20;
      const track =
        exact.length === 1 && (!partial || q.songId) ? exact[0] : undefined;
      const result: Record<string, unknown> = {
        status: track
          ? "matched"
          : partial
            ? "partial"
            : versions.length
              ? "review_versions"
              : "not_found",
        versions,
        partial,
      };
      if (track) {
        permit("navidrome_lyrics");
        result.songId = track.id;
        if (/^[\w.:-]{1,256}$/.test(track.id)) {
          result.libraryCard = {
            provider: "navidrome",
            kind: "song",
            item_id: track.id,
            song: {
              title: track.title,
              artist: track.artist,
              album: track.album,
            },
          };
        }
        try {
          result.lyrics = lyricTiming(
            await provider.getLyrics(track.id),
            track.duration
          );
        } catch {
          result.lyrics = { status: "unavailable" };
        }
      }
      signal?.throwIfAborted();
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        details: {},
      };
    },
  };
}

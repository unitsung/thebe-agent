import { expect, it } from "vitest";
import { checkMedia } from "../../../src/agent/orchestration/media-check.ts";

// Reduced Emby observations from S01E06. Keep media identifiers and dialogue private.
const query = {
  intent: "library",
  query: "电锯人",
  season: 1,
  episode: 6,
  requireExternalSubtitles: true,
};
const target = {
  sourceId: "paired",
  itemId: "episode",
  stream: "header_verified",
  width: 1920,
  subtitles: [{ index: 2, external: true, format: "srt" }],
};
const other = {
  ...target,
  sourceId: "alternate",
  width: undefined,
  subtitles: [0, 1, 2, 3, 4].map((index) => ({
    index,
    external: true,
    format: "ass",
  })),
};
const available = new Set(["emby_search", "emby_item"]);

function choose(
  options = {},
  change?: "stale" | "denied" | "timeout" | "overrun"
) {
  return checkMedia({ ...query, ...options }, available, async (name, args) => {
    if (name === "emby_search")
      return { items: [{ id: "series", type: "Series", title: query.query }] };
    if (name !== "emby_item") throw Error(name);
    const versions = [other, target];
    const episode = {
      season: 1,
      episode: 6,
      listed: true,
      partial: false,
      numberingGaps: [],
      playback: "unverified",
      versionCount: versions.length,
      versions,
    };
    if (!args.verifySubtitles) return episode;
    if (change === "denied" || change === "timeout") throw Error(change);
    const selected = versions.find((v) => v.sourceId === args.sourceId)!;
    return {
      ...episode,
      versions:
        change === "stale"
          ? versions.map((v) => ({ ...v, itemId: "changed" }))
          : versions.reverse(),
      sidecars: {
        sourceId: selected.sourceId,
        externalTracks: selected.subtitles.length,
        unchecked: 0,
        groups: [
          {
            indexes: selected.subtitles.map((t) => t.index),
            cues: 383,
            hanCues: 383,
            firstMs: 60,
            lastMs: 1413090,
            untimedBlocks: 0,
            durationCheck:
              selected === other
                ? "unknown"
                : change === "overrun"
                  ? "overrun"
                  : "within",
          },
        ],
      },
    };
  });
}

it("pins the first verified export to the same readable source across reordering", async () => {
  const result = await choose();
  expect(result).toMatchObject({
    status: "episode_found",
    checked: ["emby_search", "emby_item", "emby_item", "emby_item"],
    results: {
      libraryCard: { item_id: target.itemId, source_id: target.sourceId },
      selectedSubtitles: {
        sourceId: target.sourceId,
        verifiedExternal: { indexes: [2], cues: 383, lastTime: "00:23:33.090" },
        sync: "unverified",
        translation: "unverified",
      },
    },
  });
});

it("does not loosen an exclusion, pinned version or width to find a subtitle", async () => {
  for (const options of [
    { switchFrom: target.sourceId },
    { sourceId: other.sourceId },
  ]) {
    const result = await choose(options);
    expect(result).toMatchObject({
      status: "subtitle_unconfirmed",
      results: { subtitleSelectionIssues: ["unknown_duration"] },
    });
    expect(result).not.toHaveProperty("results.libraryCard");
  }
  const overrun = await choose({ videoWidth: 1920 }, "overrun");
  expect(overrun).toMatchObject({
    status: "subtitle_unconfirmed",
    results: { subtitleSelectionIssues: ["overrun"] },
  });
  expect(overrun).not.toHaveProperty("results.libraryCard");
});

it("stops on a stale item, denial or timeout and never widens to another source", async () => {
  for (const failure of ["stale", "denied", "timeout"] as const) {
    const result = await choose({}, failure);
    expect(result).toMatchObject({
      status: failure === "stale" ? "review_existing" : "incomplete",
      checked: ["emby_search", "emby_item", "emby_item"],
    });
    expect(result).not.toHaveProperty("results.libraryCard");
  }
});

it("rejects the filter outside episode playback before consulting a service", async () => {
  for (const options of [
    { intent: "repair" },
    { episode: undefined },
    { intent: "subtitles" },
  ])
    expect(await choose(options)).toEqual({ status: "invalid_request" });
});

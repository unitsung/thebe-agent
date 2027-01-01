import { expect, it } from "vitest";
import {
  checkMedia,
  mediaReads,
} from "../../../src/agent/orchestration/media-check.ts";

const request = { intent: "library", query: "电锯人", season: 1, episode: 10 };
const available = new Set(mediaReads);
const playable = {
  itemId: "10",
  width: 1920,
  sourceId: "new",
  stream: "header_verified",
  subtitles: [],
};
const failed = { ...playable, sourceId: "old", stream: "unknown_header" };

function choose(options: object, versions = [failed, playable]) {
  return checkMedia({ ...request, ...options }, available, async (tool) => {
    if (tool === "emby_search")
      return {
        items: [{ title: request.query, id: "series", type: "Series" }],
      };
    if (tool !== "emby_item") throw Error(tool);
    return {
      season: 1,
      episode: 10,
      partial: false,
      numberingGaps: [],
      listed: versions.length > 0,
      versions,
      versionCount: versions.length,
      playback: "unverified",
    };
  });
}

it("keeps the exact series across fresh episode lookups even if a probe times out", async () => {
  for (const episode of [1, 3]) {
    const result = await checkMedia(
      { ...request, query: "龙珠", episode },
      available,
      async (tool, args) => {
        if (tool === "emby_search")
          return {
            items: [
              { id: "gt", title: "龙珠GT", type: "Series" },
              { id: "original", title: "龙珠", type: "Series" },
            ],
          };
        expect(args).toMatchObject({ id: "original", season: 1, episode });
        return {
          season: 1,
          episode,
          listed: true,
          partial: false,
          numberingGaps: [],
          versionCount: 1,
          versions: [
            { ...playable, itemId: String(episode), stream: "timeout" },
          ],
          playback: "unverified",
        };
      }
    );
    expect(result).toMatchObject({
      status: "episode_indexed",
      results: {
        libraryCard: {
          item_id: String(episode),
          episode: { series: "龙珠", season: 1, number: episode },
        },
      },
    });
    expect(result).not.toHaveProperty("results.libraryCard.source_id");
  }
});

it("pins the verified version and its own subtitles across reordering", async () => {
  for (const options of [
    { sourceId: "new" },
    { switchFrom: "old" },
    { anyVerified: true },
  ]) {
    for (const versions of [
      [failed, playable],
      [playable, failed],
    ]) {
      const reply = await choose(options, versions);
      if (options.anyVerified) {
        expect(reply).toHaveProperty("results.episode.versionCount", 2);
        expect(reply).not.toHaveProperty("results.episode.versions");
      } else {
        expect(reply).toHaveProperty("results.episode.versions");
      }
      expect(reply).toMatchObject({
        status: "episode_found",
        checked: ["emby_search", "emby_item"],
        results: {
          libraryCard: { item_id: "10", source_id: "new" },
          selectedSubtitles: { sourceId: "new", listedTracks: 0 },
        },
      });
      expect(reply).not.toHaveProperty("results.versionCards");
    }
  }
});

it("never replaces an explicit choice or returns the version just excluded", async () => {
  for (const [options, status] of [
    [{ sourceId: "old" }, "stream_unconfirmed"],
    [{ switchFrom: "new" }, "no_other_verified_version"],
  ] as const) {
    const reply = await choose(options);
    expect(reply.status).toBe(status);
    expect(reply).not.toHaveProperty("results.libraryCard");
    expect(reply).not.toHaveProperty("results.versionCards");
    expect(reply).not.toHaveProperty("results.selectedSubtitles");
  }
});

it("stops on stale or ambiguous identities without checking another publication", async () => {
  for (const versions of [[], [playable], [failed, failed]]) {
    for (const options of [{ sourceId: "old" }, { switchFrom: "old" }]) {
      const reply = await choose(options, versions);
      expect(reply).toMatchObject({
        status: "review_existing",
        checked: ["emby_search", "emby_item"],
      });
      expect(reply).not.toHaveProperty("results.libraryCard");
    }
  }
});

it("withholds a default card for multiple readable versions and checks width before stream availability", async () => {
  const other = { ...playable, sourceId: "other", width: 3840 };
  const versions = [other, playable];
  const catalog = await choose({}, versions);
  expect(catalog.status).toBe("alternate_versions");
  expect(catalog).not.toHaveProperty("results.libraryCard");
  expect(catalog).toHaveProperty("results.versionCards.length", 2);
  expect(await choose({ videoWidth: 1920 }, versions)).toHaveProperty(
    "results.libraryCard.source_id",
    "new"
  );
  for (const videoWidth of [1280, 1920]) {
    const ambiguous = await choose({ videoWidth });
    expect(ambiguous.status).toBe("review_existing");
    expect(ambiguous).not.toHaveProperty("results.libraryCard");
  }
});

it("rejects mixed selectors or non-episode selections before any read", async () => {
  for (const options of [
    { videoWidth: 1920, sourceId: "new" },
    { sourceId: "old", anyVerified: true },
    { sourceId: "old", switchFrom: "new" },
    { switchFrom: "old", anyVerified: true },
    { intent: "subtitles", switchFrom: "old" },
    { intent: "repair", anyVerified: true },
    { episode: undefined, anyVerified: true },
  ])
    expect(await choose(options)).toEqual({ status: "invalid_request" });
});

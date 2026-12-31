import { expect, it } from "vitest";
import { summarizeSeason } from "../../../src/agent/capabilities/media.ts";
import {
  checkMedia,
  mediaReads,
} from "../../../src/agent/orchestration/media-check.ts";

const request = { intent: "library", query: "万神殿", season: 1, episode: 1 };
const tools = new Set(mediaReads);
const series = { id: "series", title: request.query, type: "Series" };
const catalog = { items: [series] };
const items = [1, 2, 3, 4, 5, 6, 8].map((IndexNumber) => ({
  Id: String(IndexNumber),
  ParentIndexNumber: 1,
  IndexNumber,
  MediaSources: [{ Container: "mkv" }],
}));
const season = { Items: items, TotalRecordCount: items.length };
const first = summarizeSeason(season, 1, 1);

it("keeps subtitle searches episode-specific and respects Emby-only requests", async () => {
  for (const args of [
    { ...request, searchSubtitles: true },
    { ...request, compareTiming: true },
    {
      ...request,
      intent: "subtitles",
      prepareSubtitle: true,
      compareTiming: true,
    },
    { ...request, intent: "subtitles", episode: undefined },
    {
      ...request,
      intent: "subtitles",
      provider: "emby",
      searchSubtitles: true,
    },
    { ...request, intent: "subtitles", sourceId: "../" },
    { ...request, intent: "repair", sourceId: "mediasource_369046" },
  ]) {
    const visited: string[] = [];
    const result = await checkMedia(args, tools, async (tool) =>
      visited.push(tool)
    );
    expect(result.status).toBe("invalid_request");
    expect(visited).toEqual([]);
  }
});

it("does not switch to a subtitle provider when the library lookup is denied", async () => {
  const result = await checkMedia(
    { ...request, intent: "subtitles", searchSubtitles: true },
    tools,
    async () => {
      throw Error("denied");
    }
  );
  expect(result).toMatchObject({
    status: "incomplete",
    checked: ["emby_search"],
  });
  expect(result).not.toHaveProperty("results.libraryCard");
});

it("accepts timing evidence only from the requested video and its unique embedded reference", async () => {
  const timing = {
    index: 2,
    comparedCues: 711,
    maxStartDeltaMs: 9,
    maxEndDeltaMs: 9,
  };
  const inspect = (change: object) =>
    checkMedia(
      { ...request, episode: 7, intent: "subtitles", compareTiming: true },
      tools,
      async (name, args) => {
        if (name === "emby_search") return catalog;
        expect(args).toMatchObject({
          verifySubtitles: true,
          compareTiming: true,
          episode: 7,
        });
        return {
          ...first,
          episode: 7,
          listed: true,
          versionCount: 1,
          numberingGaps: [],
          versions: [
            {
              itemId: "7",
              sourceId: "selected",
              stream: "header_verified",
              subtitles: [
                { index: 2, format: "subrip", external: false },
                { index: 4, format: "srt", external: true },
              ],
            },
          ],
          sidecars: {
            sourceId: "selected",
            externalTracks: 1,
            unchecked: 0,
            groups: [
              {
                indexes: [4],
                cues: 711,
                untimedBlocks: 0,
                hanCues: 0,
                firstMs: 11660,
                lastMs: 2433250,
                durationCheck: "within",
                embeddedTiming: { ...timing, ...change },
              },
            ],
          },
        };
      }
    );
  expect(await inspect({})).toMatchObject({
    status: "episode_found",
    results: {
      selectedSubtitles: {
        timingComparison: "embedded_by_position",
        sync: "unverified",
        translation: "unverified",
        groups: [{ embeddedTiming: timing }],
      },
    },
  });
  for (const change of [{ index: 4 }, { index: 3 }, { comparedCues: 710 }]) {
    const result = await inspect(change);
    expect(result.status).toBe("incomplete");
    expect(result).not.toHaveProperty("results.selectedSubtitles");
  }
});

it("does not assume all Chinese subtitles share a script", async () => {
  const subtitles = ["zh-CN", "zh"].map((language, index) => ({
    language,
    index,
    format: "ass",
  }));
  const result = await checkMedia(request, tools, async (name) =>
    name === "emby_search"
      ? catalog
      : { ...first, versions: [{ itemId: "1", subtitles }] }
  );
  expect(result).toHaveProperty("results.episode.versions.0.subtitles", [
    subtitles[0],
    { ...subtitles[1], chineseScript: "unspecified" },
  ]);
});

it("keeps catalog evidence but withholds playback when the adapter cannot verify a source", async () => {
  const result = await checkMedia(request, tools, async (name, args) => {
    if (name === "emby_search") return catalog;
    expect(args).toEqual({
      id: series.id,
      season: 1,
      episode: 1,
      verifyStream: true,
    });
    return first;
  });
  expect(result).toMatchObject({
    status: "review_existing",
    checked: ["emby_search", "emby_item"],
    results: {
      episode: { playback: "unverified", numberingGaps: [7] },
    },
  });
  expect(result).not.toHaveProperty("results.libraryCard");
  expect(result).not.toHaveProperty("results.versionCards");
});

it("does not substitute the show, another episode or an acquisition for a gap", async () => {
  const result = await checkMedia(
    { ...request, episode: 7, provider: "emby" },
    tools,
    async (name) =>
      name === "emby_search" ? catalog : summarizeSeason(season, 1, 7)
  );
  expect(result).toMatchObject({
    status: "episode_not_listed",
    checked: ["emby_search", "emby_item"],
  });
  expect(result).not.toHaveProperty("results.libraryCard");
});

it("withholds cards for ambiguous, truncated, unavailable or inconsistent entries", async () => {
  for (const data of [
    { ...first, partial: true },
    { ...first, episode: 2 },
    { ...first, versions: [], versionCount: 0 },
    {
      ...first,
      versions: [
        { itemId: "1", subtitles: [] },
        { itemId: "2", subtitles: [] },
      ],
      versionCount: 2,
    },
  ]) {
    const result = await checkMedia(request, tools, async (name) =>
      name === "emby_search" ? catalog : data
    );
    expect(result).not.toHaveProperty("results.libraryCard");
    expect(result).not.toHaveProperty("results.versionCards");
  }
  for (const page of [
    { items: [series, series] },
    { ...catalog, total: 2 },
    { items: [{ ...series, title: "万神殿续集" }] },
  ]) {
    expect(await checkMedia(request, tools, async () => page)).toMatchObject({
      checked: ["emby_search"],
    });
  }
});

it("stops at denied, offline or unsupported reads", async () => {
  for (const error of ["denied", "timeout"]) {
    const result = await checkMedia(request, tools, async (name) => {
      if (name === "emby_search") return catalog;
      throw new Error(error);
    });
    expect(result).toEqual({
      status: "incomplete",
      checked: ["emby_search", "emby_item"],
      results: { emby: [{ title: series.title, type: series.type }] },
    });
  }
  for (const override of [
    { provider: "jellyfin" },
    { intent: "sources" },
    { season: undefined },
  ])
    expect(
      await checkMedia({ ...request, ...override }, tools, async () => catalog)
    ).toMatchObject({ checked: [] });
});

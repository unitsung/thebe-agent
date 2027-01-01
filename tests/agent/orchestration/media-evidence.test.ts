import { expect, it } from "vitest";
import { summarizeSeason } from "../../../src/agent/capabilities/media.ts";
import { lyricTiming } from "../../../src/agent/orchestration/music-check.ts";

it("counts double episodes once per number, omits placeholders and keeps stream paths private", () => {
  const report = summarizeSeason(
    {
      TotalRecordCount: 3,
      Items: [
        { Id: "a", ParentIndexNumber: 1, IndexNumber: 1, IndexNumberEnd: 2 },
        { Id: "b", ParentIndexNumber: 1, IndexNumber: 3, IsMissing: true },
        {
          Id: "c",
          ParentIndexNumber: 1,
          IndexNumber: 4,
          MediaSources: [
            {
              Id: "source",
              Path: "private",
              MediaStreams: [
                {
                  Type: "Subtitle",
                  Language: "zh",
                  Index: 0,
                  IsExternal: true,
                },
              ],
            },
          ],
        },
      ],
    },
    1,
    4
  );
  expect(report).toMatchObject({
    numberingGaps: [3],
    observed: 3,
    partial: false,
    playback: "unverified",
    versions: [
      {
        itemId: "c",
        subtitles: [{ language: "zh", index: 0, external: true }],
      },
    ],
  });
  expect(JSON.stringify(report)).not.toContain("private");
});
it("accepts an exact episode in a mixed-season page without inferring missing episodes", () => {
  const Items = [1, 2].map((n) => ({
    Id: String(n),
    ParentIndexNumber: n,
    IndexNumber: 3,
  }));
  const page = { Items, TotalRecordCount: 2 };
  expect(summarizeSeason(page, 1, 3)).toMatchObject({
    itemId: "1",
    partial: false,
  });
  expect(summarizeSeason(page, 1, 1).partial).toBe(true);
  expect(summarizeSeason({ ...page, TotalRecordCount: 3 }, 1, 3).partial).toBe(
    true
  );
  expect(
    summarizeSeason({ ...page, Items: [Items[0], {}] }, 1, 3).partial
  ).toBe(true);
});
it("keeps unavailable, incomplete and empty season results distinct", () => {
  expect(() => summarizeSeason({}, 1)).toThrow();
  expect(summarizeSeason({ TotalRecordCount: 1, Items: [] }, 1)).toMatchObject({
    partial: true,
  });
  expect(summarizeSeason({ TotalRecordCount: 0, Items: [] }, 1)).toMatchObject({
    partial: false,
    observed: 0,
  });
});
it("reports lyric timing independently of translated text", () => {
  const lines = [0, 1000, 2000].map((startMilliseconds) => ({
    startMilliseconds,
    text: "",
  }));
  expect(lyricTiming(undefined)).toEqual({ status: "missing" });
  expect(lyricTiming({ synced: true, lines }, 3)).toMatchObject({
    status: "timed",
    translation: "unverified",
  });
  expect(
    lyricTiming({ synced: true, lines: lines.toReversed() }, 3).status
  ).toBe("check_timing");
});

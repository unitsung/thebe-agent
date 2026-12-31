import { randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import {
  checkMedia,
  mediaReads,
} from "../../../src/agent/orchestration/media-check.ts";
import { summarizeSeason } from "../../../src/agent/capabilities/media.ts";

// Reduced from the live preview. Never store provider URLs or reusable capabilities.
const query = "电锯人";
const request = { query, season: 1, episode: 11, intent: "repair" };
const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12].map((IndexNumber) => ({
  IndexNumber,
  ParentIndexNumber: 1,
}));
const preview = {
  status: "approval_required",
  action: "save_video_and_publish",
  target: query,
  season: 1,
  episode: 11,
  selection: randomBytes(16).toString("hex"),
  provider: "Quark",
  files: ["11.HD1080P官方中字.mp4"],
  bytes: [647425946],
  directory: "电锯人2022全12集",
  count: 12,
  subtitle: "unverified",
  route: "pending",
  cues: null,
  refresh: "season_only",
  crossDriveCopy: false,
};
function verify(plan: unknown) {
  return checkMedia(
    request,
    new Set([...mediaReads, "mcp__episodes__apply"]),
    async (name) => {
      if (name === "emby_search")
        return { items: [{ id: "series", title: query, type: "Series" }] };
      if (name === "emby_item")
        return summarizeSeason(
          { Items: rows, TotalRecordCount: rows.length },
          1,
          11
        );
      if (name === "mcp__episodes__preview") return plan;
      throw Error("unexpected tool");
    }
  );
}
it("proposes only the verified ordinal, with no subtitle or playback claim", async () => {
  expect(await verify(preview)).toMatchObject({
    status: "approval_required",
    checked: ["emby_search", "emby_item", "mcp__episodes__preview"],
    results: { repair: preview },
  });
});
it("rejects credits, other episodes, conflicting directories and extra files", async () => {
  for (const change of [
    { files: ["NCED11.mp4"] },
    { files: ["12.HD1080P官方中字.mp4"] },
    { directory: "电锯人剧场版2022全12集" },
    { count: 10 },
    { files: [...preview.files, "12.mp4"] },
    { subtitle: "verified" },
    { crossDriveCopy: true },
  ]) {
    const result = await verify({ ...preview, ...change });
    expect(result.status).toBe("incomplete");
    expect(result).not.toHaveProperty("results.repair");
  }
});

it("binds a discovered MKV to an explicit request, the Emby year and the complete first-season range", async () => {
  const title = "汤摇庄的幽奈同学";
  const observed = {
    ...preview,
    target: title,
    numbered: true,
    year: 2018,
    episode: 2,
    directory: "T丨汤摇庄的幽奈同学（2018）1-12全集",
    files: ["TYZ.1080P.02.mkv"],
    bytes: [755881502],
    resolvedSeriesId: "series",
  };
  const args = {
    query: title,
    intent: "repair",
    season: 1,
    episode: 2,
    numbered: true,
  };
  const check = (update: object, params: object = args) =>
    checkMedia(
      params,
      new Set([...mediaReads, "mcp__episodes__apply"]),
      async (tool, sent) => {
        if (tool === "emby_search")
          return {
            items: [{ id: "series", title, year: 2018, type: "Series" }],
          };
        if (tool === "emby_item") {
          const listed = [1, 4, 6, 7, 8, 10, 11].map((IndexNumber) => ({
            IndexNumber,
            ParentIndexNumber: 1,
          }));
          return summarizeSeason(
            { Items: listed, TotalRecordCount: listed.length },
            1,
            2
          );
        }
        if (tool === "mcp__episodes__preview") {
          if (params === args) expect(sent.numbered).toBe(true);
          return { ...observed, ...update };
        }
        throw Error("Unexpected tool");
      }
    );
  expect(await check({})).toMatchObject({
    status: "approval_required",
    results: { repair: { numbered: true, files: observed.files } },
  });
  for (const change of [
    { year: 2019 },
    { files: ["TYZ.1080P.03.mkv"] },
    { directory: "汤摇庄的幽奈同学（2018）1-13全集" },
    { resolvedSeriesId: undefined },
    { numbered: false },
  ]) {
    expect((await check(change)).status).toBe("incomplete");
  }
  expect((await check({}, { ...args, numbered: undefined })).status).toBe(
    "incomplete"
  );
  expect((await check({}, { ...args, intent: "alternate" })).status).toBe(
    "invalid_request"
  );
});

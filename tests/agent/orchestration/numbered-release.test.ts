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

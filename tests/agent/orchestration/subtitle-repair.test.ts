import { randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import {
  checkMedia,
  mediaReads,
} from "../../../src/agent/orchestration/media-check.ts";

// Reduced evidence from the 15 matching Emby exports. Keep track data and handles private.
const sourceId = "mediasource_10";
const request = {
  intent: "subtitles",
  query: "电锯人",
  season: 1,
  episode: 10,
  sourceId,
  prepareSubtitle: true,
};
const preview = "mcp__episodes__subtitle_preview";
const apply = "mcp__episodes__subtitle_apply";
const available = new Set([
  ...mediaReads,
  apply,
  "mcp__episodes__subtitle_status",
]);
const plan = {
  status: "approval_required",
  seriesId: "series",
  sourceId,
  selection: randomBytes(16).toString("hex"),
  width: 1920,
  cues: 347,
  exports: 15,
  firstMs: 0,
  lastMs: 1524420,
  durationMs: 1525120,
};

function inspect(reply: unknown, overrides = {}, stream = "header_verified") {
  return checkMedia({ ...request, ...overrides }, available, async (name) => {
    if (name === "emby_search")
      return {
        items: [{ id: "series", title: request.query, type: "Series" }],
      };
    if (name === "emby_item")
      return {
        season: 1,
        episode: 10,
        listed: true,
        partial: false,
        numberingGaps: [],
        versionCount: 2,
        playback: "unverified",
        versions: [
          { itemId: "10", sourceId, width: 1920, stream, subtitles: [] },
          {
            itemId: "10",
            sourceId: "mediasource_11",
            stream: "unknown_header",
            subtitles: [],
          },
        ],
        sidecars: { sourceId, externalTracks: 0, unchecked: 0, groups: [] },
      };
    if (name === preview) {
      if (reply instanceof Error) throw reply;
      return reply;
    }
    throw Error(name);
  });
}

it("builds one approval payload without reaching any writes or leaking exports", async () => {
  const report = await inspect({ ...plan, text: "private" });
  expect(report).toMatchObject({
    status: "approval_required",
    checked: ["emby_search", "emby_item", preview],
    results: {
      subtitleRepair: {
        apply: {
          title: request.query,
          season: 1,
          episode: 10,
          sourceId,
          width: 1920,
          cues: 347,
          selection: plan.selection,
        },
        exports: 15,
        distinctSrtExports: 1,
        lastTime: "00:25:24.420",
        duration: "00:25:25.120",
        sync: "unverified",
      },
    },
  });
  expect(JSON.stringify(report)).not.toContain("private");
  expect(mediaReads).not.toContain(apply);
});

it("stops on ambiguity, timeout or a mismatched approval target", async () => {
  for (const change of [
    { seriesId: "other" },
    { sourceId: "other" },
    { width: 3840 },
    { durationMs: 1500000 },
    { exports: 21 },
  ])
    expect(await inspect({ ...plan, ...change })).toMatchObject({
      status: "incomplete",
    });
  expect(await inspect(Error("denied"))).toMatchObject({
    status: "incomplete",
  });
  expect(await inspect({ error: "different_exports" })).toMatchObject({
    status: "review_repair",
  });
  expect(await inspect(plan, {}, "timeout")).toMatchObject({
    status: "stream_unconfirmed",
    checked: ["emby_search", "emby_item"],
  });
  expect(await inspect(plan, { sourceId: undefined })).toMatchObject({
    status: "review_existing",
    checked: ["emby_search", "emby_item"],
  });
});

it("does not preview on ordinary reads, conflicting scope or a saved result", async () => {
  for (const overrides of [
    { provider: "emby" },
    { searchSubtitles: true },
    { intent: "library" },
  ])
    expect(await inspect(plan, overrides)).toEqual({
      status: "invalid_request",
    });
  expect(await inspect(plan, { prepareSubtitle: undefined })).toMatchObject({
    status: "episode_found",
    checked: ["emby_search", "emby_item"],
  });
  const saved = await inspect({
    status: "subtitle_saved",
    sourceId,
    cues: 347,
    sync: "unverified",
  });
  expect(saved.status).toBe("subtitle_saved");
  expect(saved).not.toHaveProperty("results.subtitleRepair.apply");
});

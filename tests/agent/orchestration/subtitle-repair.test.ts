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

function inspect(
  reply: unknown,
  overrides = {},
  stream = "header_verified",
  indexed = false,
  width: number | null = 1920
) {
  return checkMedia({ ...request, ...overrides }, available, async (name) => {
    if (name === "emby_search")
      return {
        items: [{ id: "series", title: request.query, type: "Series" }],
      };
    if (name === "mcp__episodes__status")
      return {
        status: "indexed",
        sourceId,
        route: "openlist",
        cues: null,
        playback: "unverified",
      };
    if (name === "mcp__episodes__subtitle_status") return reply;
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
          {
            itemId: "10",
            sourceId,
            width,
            stream,
            subtitles: indexed
              ? [{ index: 4, external: true, language: "zh", format: "srt" }]
              : [],
          },
          {
            itemId: "10",
            sourceId: "mediasource_11",
            stream: "unknown_header",
            subtitles: [],
          },
        ],
        sidecars: {
          sourceId,
          externalTracks: indexed ? 1 : 0,
          unchecked: 0,
          groups: indexed
            ? [
                {
                  indexes: [4],
                  cues: 347,
                  untimedBlocks: 0,
                  hanCues: 210,
                  firstMs: 0,
                  lastMs: 1524420,
                  durationCheck: "within",
                },
              ]
            : [],
        },
      };
    if (name === preview) {
      if (reply instanceof Error) throw reply;
      return reply;
    }
    throw Error(name);
  });
}

it("uses the indexed receipt for the second approval, without asking for a new video or guessing an ID", async () => {
  const args = { intent: "receipt", sourceId: undefined };
  expect(await inspect(plan, args)).toMatchObject({
    status: "approval_required",
    checked: ["emby_search", "mcp__episodes__status", "emby_item", preview],
    results: { subtitleRepair: { apply: { sourceId, episode: 10 } } },
  });
  expect(await inspect(plan, { intent: "receipt" })).toEqual({
    status: "invalid_request",
  });
  expect(await inspect(plan, args, "timeout")).toMatchObject({
    status: "review_repair",
  });
  expect(
    await inspect(plan, args, "header_verified", false, null)
  ).toMatchObject({
    status: "review_repair",
    checked: ["emby_search", "mcp__episodes__status", "emby_item"],
    results: { subtitleRepair: { error: "need_video" } },
  });
  expect(await inspect(plan, args, "header_verified", true)).toMatchObject({
    status: "episode_found",
    checked: ["emby_search", "mcp__episodes__status", "emby_item"],
  });
});

it("matches the saved SRT to the approved physical edition and the actual Emby export", async () => {
  const proof = {
    status: "subtitle_indexed",
    seriesId: "series",
    itemId: "10",
    sourceId,
    index: 4,
    cues: 347,
    sync: "unverified",
  };
  const args = { intent: "subtitle_receipt", prepareSubtitle: undefined };
  const verify = (reply: unknown) =>
    inspect(reply, args, "header_verified", true);
  expect(await verify(proof)).toMatchObject({
    status: "episode_found",
    checked: ["emby_search", "emby_item", "mcp__episodes__subtitle_status"],
    results: { libraryCard: { source_id: sourceId }, subtitleRepair: proof },
  });
  for (const change of [
    { index: 2 },
    { cues: 346 },
    { itemId: "11" },
    { seriesId: "other" },
    { sourceId: "other" },
  ]) {
    expect(await verify({ ...proof, ...change })).toMatchObject({
      status: "review_repair",
    });
  }
  expect(
    await inspect(
      { ...proof, status: "subtitle_saved", index: undefined },
      args
    )
  ).toMatchObject({ status: "subtitle_saved" });
  expect(await inspect(proof, { ...args, sourceId: undefined })).toEqual({
    status: "invalid_request",
  });
  expect(await inspect(proof, { ...args, prepareSubtitle: true })).toEqual({
    status: "invalid_request",
  });
});

it("cancels the index wait without previewing a subtitle for another version", async () => {
  const pending = new AbortController();
  const calls: string[] = [];
  const result = await checkMedia(
    { ...request, intent: "receipt", sourceId: undefined },
    available,
    async (name) => {
      calls.push(name);
      if (name === "emby_search")
        return {
          items: [{ id: "series", title: request.query, type: "Series" }],
        };
      if (name !== "mcp__episodes__status") throw Error("unexpected tool");
      pending.abort();
      return {
        status: "source_ready",
        route: "openlist",
        cues: null,
        subtitle: "unverified",
        index: "pending",
        playback: "unverified",
        libraryCard: {
          provider: "openlist",
          kind: "episode",
          item_id: ["a".repeat(20), "b".repeat(20)].join("."),
          episode: { series: request.query, season: 1, number: 10 },
        },
      };
    },
    pending.signal
  );
  expect(result.status).toBe("incomplete");
  expect(calls).toEqual(["emby_search", "mcp__episodes__status"]);
  expect(result).not.toHaveProperty("results.subtitleRepair.apply");
});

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

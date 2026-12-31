import { randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import {
  checkMedia,
  mediaReads,
} from "../../../src/agent/orchestration/media-check.ts";
import { summarizeSeason } from "../../../src/agent/capabilities/media.ts";

// Reduced observations from the missing season and its approved OpenList preview.
// The changing approval handle and private library IDs are not persisted.
const request = { intent: "repair", query: "万神殿", season: 1, episode: 7 };
const stem = "Pantheon.S01E07.We.Are.You.1080p.AMZN.WEB-DL.DD+5.1.H.264-NTb";
const preview = {
  status: "approval_required",
  action: "publish",
  provider: "Quark",
  target: request.query,
  season: 1,
  episode: 7,
  files: [stem + ".mkv", stem + ".srt"],
  bytes: [3194029330, 42268],
  route: "openlist",
  cues: 711,
  refresh: "season_only",
  crossDriveCopy: false,
  selection: randomBytes(16).toString("hex"),
};
const page = {
  items: [{ id: "series", title: request.query, type: "Series" }],
};
const episodes = [1, 2, 3, 4, 5, 6, 8].map((IndexNumber) => ({
  IndexNumber,
  ParentIndexNumber: 1,
}));
const gap = summarizeSeason(
  { Items: episodes, TotalRecordCount: episodes.length },
  1,
  7
);
const reads = ["emby_search", "emby_item", "mcp__episodes__preview"];
const statusReads = [...reads.slice(0, 2), "mcp__episodes__status"];
const available = new Set([...mediaReads, "mcp__episodes__apply"]);

async function evaluate(plan: unknown, episode = gap, intent = "repair") {
  return checkMedia({ ...request, intent }, available, async (name) => {
    if (name === reads[0]) return page;
    if (name === reads[1]) return episode;
    if (name === (intent === "library" ? statusReads[2] : reads[2]))
      return plan;
    throw Error("unexpected tool");
  });
}

it("previews the exact missing pair without issuing a write or authorizing a library lookup", async () => {
  expect(await evaluate(preview)).toMatchObject({
    status: "approval_required",
    checked: reads,
    results: { repair: preview },
  });
  for (const reply of [{ status: "not_listed" }, { error: "outside_scope" }])
    expect(await evaluate(reply, gap, "library")).toMatchObject({
      status: "episode_not_listed",
      checked: statusReads,
    });
  const unexpected = await evaluate(preview, gap, "library");
  expect(unexpected).toMatchObject({
    status: "incomplete",
    checked: statusReads,
  });
  expect(unexpected).not.toHaveProperty("results.repair");
  expect(mediaReads).not.toContain("mcp__episodes__apply");
});

const receiptRequest = { ...request, intent: "receipt" };
const receiptReads = [reads[0], statusReads[2]];

it("pins the publication to the STRM source and rechecks the paired track separately", async () => {
  const receipt = {
    status: "indexed",
    route: preview.route,
    cues: preview.cues,
    playback: "unverified",
    sourceId: "selected",
    pairedSubtitle: { status: "indexed", index: 4 },
  };
  const tracks = [
    { index: 2, external: false },
    { index: 3, external: false },
    { index: 4, external: true },
  ];
  const check = (proof: object, subtitles = tracks, sourceId = "selected") =>
    checkMedia(receiptRequest, available, async (name) => {
      if (name === "emby_search") return page;
      if (name === "mcp__episodes__status") return proof;
      expect(name).toBe("emby_item");
      return {
        ...gap,
        listed: true,
        numberingGaps: [],
        versionCount: 1,
        versions: [
          { itemId: "7", sourceId, stream: "header_verified", subtitles },
        ],
      };
    });
  expect(await check(receipt)).toMatchObject({
    status: "episode_found",
    results: { repair: receipt, libraryCard: { source_id: "selected" } },
  });
  for (const subtitles of [tracks.slice(0, 2), [...tracks, tracks[2]!]]) {
    expect(await check(receipt, subtitles)).toMatchObject({
      status: "episode_found",
      results: { repair: { pairedSubtitle: { status: "unconfirmed" } } },
    });
  }
  expect(await check(receipt, tracks, "older")).not.toHaveProperty(
    "results.libraryCard"
  );
  expect(
    await check({ ...receipt, sourceId: undefined, versions: 1 })
  ).toMatchObject({
    status: "incomplete",
    checked: receiptReads,
  });
});

it("checks a prior submission without looking for new shares, even after refusal or a lost reply", async () => {
  for (const state of [
    { status: "existing" },
    { status: "not_listed" },
    preview,
    { status: "reconcile" },
    null,
  ]) {
    const result = await checkMedia(
      receiptRequest,
      new Set(mediaReads),
      async (tool, args) => {
        if (tool === "emby_search") return page;
        expect(args).toEqual({ title: request.query, season: 1, episode: 7 });
        if (!state) throw Error("timeout");
        return state;
      }
    );
    expect(result).toMatchObject({
      status:
        state === preview || !state
          ? "incomplete"
          : state.status === "reconcile"
            ? "review_repair"
            : "no_receipt",
      checked: receiptReads,
    });
    if (state?.status === "existing" || state?.status === "not_listed") {
      expect(result).toMatchObject({
        results: {
          episode: {
            listed: state.status === "existing",
            playback: "unverified",
          },
          repair: { submission: "unconfirmed" },
        },
      });
    }
    expect(result).not.toHaveProperty("results.repair.selection");
    expect(result).not.toHaveProperty("results.libraryCard");
  }
});

it("waits at most once for a live writer and never accepts a different series", async () => {
  const pending = {
    status: "transferring",
    checkAfterSeconds: 1,
    resolvedSeriesId: "series",
  };
  const status = "mcp__episodes__status";
  const check = async (last: object) => {
    let count = 0;
    return checkMedia(receiptRequest, available, async (name) => {
      if (name === "emby_search") return page;
      return count++ === 0 ? pending : last;
    });
  };
  expect(await check(pending)).toMatchObject({
    status: "review_repair",
    checked: [...receiptReads, status],
    results: { repair: { status: "transferring" } },
  });
  expect(
    await check({ ...pending, resolvedSeriesId: "changed" })
  ).toMatchObject({ status: "incomplete", checked: [...receiptReads, status] });
});

it("does not poll after cancellation or fall back to an older source when the approved version is unreadable", async () => {
  const cancel = new AbortController();
  const stopped = await checkMedia(
    receiptRequest,
    available,
    async (name) => {
      if (name === "emby_search") return page;
      cancel.abort();
      return { status: "transferring", checkAfterSeconds: 6 };
    },
    cancel.signal
  );
  expect(stopped).toMatchObject({
    status: "incomplete",
    checked: receiptReads,
  });
  const indexed = {
    status: "indexed",
    sourceId: "selected",
    route: "openlist",
    cues: null,
    playback: "unverified",
  };
  for (const stream of ["header_verified", "unknown_header"]) {
    const result = await checkMedia(receiptRequest, available, async (name) => {
      if (name === "emby_search") return page;
      if (name === "mcp__episodes__status") return indexed;
      return {
        ...gap,
        listed: true,
        numberingGaps: [],
        versionCount: 2,
        versions: [
          {
            itemId: "7",
            sourceId: "older",
            stream: "header_verified",
            subtitles: [],
          },
          { itemId: "7", sourceId: "selected", stream, subtitles: [] },
        ],
      };
    });
    expect(result).toMatchObject({ checked: [...receiptReads, "emby_item"] });
    if (stream === "header_verified")
      expect(result).toMatchObject({
        status: "episode_found",
        results: { libraryCard: { item_id: "7", source_id: "selected" } },
      });
    else expect(result).not.toHaveProperty("results.libraryCard");
  }
});

it("preserves cumulative share coverage and rejects contradictory continuation evidence", async () => {
  const first = {
    status: "more_candidates",
    offset: 2,
    coverage: { sampleSize: 5, attempted: 2, incomplete: 1, hasMore: true },
  };
  const last = {
    status: "no_exact_pair_in_sample",
    coverage: { sampleSize: 5, attempted: 5, incomplete: 2, hasMore: false },
  };
  for (const observation of [first, last]) {
    expect(await evaluate(observation)).toMatchObject({
      status: "review_repair",
      results: { repair: observation },
    });
  }
  for (const conflict of [
    { ...first, offset: 4 },
    { ...first, coverage: { ...first.coverage, incomplete: 3 } },
    { ...last, coverage: { ...last.coverage, hasMore: true } },
    { ...last, offset: 6 },
  ]) {
    expect(await evaluate(conflict)).toMatchObject({ status: "incomplete" });
  }
});

const firstPage = {
  resolvedSeriesId: "series",
  status: "more_candidates",
  offset: 2,
  coverage: { sampleSize: 6, attempted: 2, incomplete: 1, hasMore: true },
};
const secondPage = {
  ...firstPage,
  offset: 4,
  coverage: { ...firstPage.coverage, attempted: 4, incomplete: 2 },
};

async function scan(pages: unknown[], controller?: AbortController) {
  const previews: Record<string, unknown>[] = [];
  const report = await checkMedia(
    { ...request, scanCandidates: true },
    available,
    async (name, args) => {
      if (name === reads[0]) return page;
      if (name === reads[1]) return gap;
      if (name !== reads[2]) throw Error("unexpected tool");
      previews.push(args);
      controller?.abort();
      const result = pages[previews.length - 1];
      if (result instanceof Error) throw result;
      return result;
    },
    controller?.signal
  );
  return { previews, report };
}

it("follows the observed three pages once and keeps only the last cumulative coverage", async () => {
  const last = {
    status: "no_exact_pair_in_sample",
    coverage: { sampleSize: 6, attempted: 6, incomplete: 2, hasMore: false },
  };
  const { previews, report } = await scan([
    firstPage,
    secondPage,
    { ...last, resolvedSeriesId: "series" },
  ]);
  const args = { title: request.query, season: 1, episode: 7 };
  expect(previews).toEqual([
    args,
    { ...args, offset: 2 },
    { ...args, offset: 4 },
  ]);
  expect(report).toMatchObject({
    status: "review_repair",
    results: { repair: last },
  });
  for (const intent of ["library", "receipt", "subtitles"]) {
    expect(
      await checkMedia(
        { ...request, intent, scanCandidates: true },
        available,
        async () => page
      )
    ).toEqual({ status: "invalid_request" });
  }
});

it("stops at the first validated plan and checks its episode and binding again", async () => {
  const plan = { ...preview, resolvedSeriesId: "series" };
  const { previews, report } = await scan([firstPage, plan]);
  expect(previews).toHaveLength(2);
  expect(report).toMatchObject({
    status: "approval_required",
    results: { repair: preview },
  });
  for (const change of [
    { episode: 8 },
    { resolvedSeriesId: "other" },
    { resolvedSeriesId: undefined },
  ]) {
    const result = await scan([firstPage, { ...plan, ...change }]);
    expect(result.report.status).toBe("incomplete");
    expect(result.report).not.toHaveProperty("results.repair.selection");
  }
});

it("stops on stalled offsets, inconsistent coverage, cancellation or a failed read", async () => {
  for (const next of [
    firstPage,
    { ...secondPage, offset: 6 },
    ...[{ sampleSize: 7 }, { incomplete: 0 }, { incomplete: 4 }].map(
      (change) => ({
        ...secondPage,
        coverage: { ...secondPage.coverage, ...change },
      })
    ),
    new Error("offline"),
  ]) {
    const { previews, report } = await scan([firstPage, next, preview]);
    expect(previews).toHaveLength(2);
    expect(report.status).toBe("incomplete");
    expect(report).not.toHaveProperty("results.repair.selection");
  }
  expect(
    (await scan([firstPage, { error: "sample_expired" }])).report
  ).toMatchObject({
    status: "review_repair",
    results: { repair: { reason: "sample_expired" } },
  });
  const stopped = await scan([firstPage, preview], new AbortController());
  expect(stopped.previews).toHaveLength(1);
  expect(stopped.report.status).toBe("incomplete");
});

it("binds discovered destinations to the Emby series and never issues a choice on a scope conflict", async () => {
  const matched = await evaluate({
    ...preview,
    resolvedSeriesId: page.items[0]!.id,
  });
  expect(matched).toMatchObject({
    status: "approval_required",
    results: { targetResolution: "verified_automatic" },
  });
  for (const failure of [
    { ...preview, resolvedSeriesId: "another" },
    { error: "ambiguous_season_folder" },
    { error: "outside_scope" },
  ]) {
    const result = await evaluate(failure);
    expect(result.status).toBe(
      failure.error === "outside_scope"
        ? "repair_unavailable"
        : failure.error
          ? "review_repair"
          : "incomplete"
    );
    expect(result).not.toHaveProperty("results.repair.selection");
  }
});

it("rejects changed identity, cross-drive copying, mismatched subtitles and incomplete seasons", async () => {
  for (const delta of [
    { episode: 8 },
    { crossDriveCopy: true },
    { files: [stem + ".mkv", "other.srt"] },
    { target: "Pantheon" },
  ]) {
    const report = await evaluate({ ...preview, ...delta });
    expect(report.status).toBe("incomplete");
    expect(report).not.toHaveProperty("results.repair");
  }
  expect(await evaluate(preview, { ...gap, partial: true })).toMatchObject({
    status: "partial",
    checked: reads.slice(0, 2),
  });
});

it("checks prior publication without silently resubmitting", async () => {
  const result = await evaluate({
    status: "refresh_unconfirmed",
    route: "openlist",
    cues: 711,
  });
  expect(result).toMatchObject({
    status: "review_repair",
    checked: reads,
    results: { repair: { status: "refresh_unconfirmed" } },
  });
  expect(result).not.toHaveProperty("results.repair.selection");
});

it("stops on missing permissions, denied or timed out previews", async () => {
  expect(
    await checkMedia(request, new Set(mediaReads), async (name) =>
      name === reads[0] ? page : gap
    )
  ).toMatchObject({ status: "repair_unavailable", checked: reads.slice(0, 2) });
  for (const reason of ["denied", "timeout"]) {
    const result = await checkMedia(request, available, async (name) => {
      if (name === reads[0]) return page;
      if (name === reads[1]) return gap;
      throw Error(reason);
    });
    expect(result).toMatchObject({ status: "incomplete", checked: reads });
    expect(result).not.toHaveProperty("results.repair");
  }
});

it("hands off only the published OpenList pair while Emby is indexing", async () => {
  const libraryCard = {
    provider: "openlist",
    kind: "episode",
    item_id: "f15b4ec39fd53cc6303b.64cb8fce5b3904c49920.a698af55cff27a23761b",
    episode: { series: "万神殿", season: 1, number: 7 },
  };
  const ready = {
    status: "source_ready",
    route: "openlist",
    cues: 711,
    index: "pending",
    playback: "unverified",
    libraryCard,
  };
  const receipt = await checkMedia(
    receiptRequest,
    new Set(["emby_search", "emby_item", "mcp__episodes__status"]),
    async (tool) => (tool === "emby_search" ? page : ready)
  );
  expect(receipt).toMatchObject({
    status: "source_ready",
    checked: receiptReads,
    results: { libraryCard },
  });
  expect(await evaluate(ready)).toMatchObject({
    status: "source_ready",
    checked: reads,
    results: {
      libraryCard,
      repair: { canOpenWith: "thebe_openlist", requiresEmbyIndex: false },
    },
  });
  const different = {
    ...libraryCard,
    episode: { ...libraryCard.episode, number: 8 },
  };
  expect(await evaluate(ready, gap, "library")).toMatchObject({
    status: "source_ready",
    checked: statusReads,
    results: { libraryCard },
  });
  const rejected = await evaluate({ ...ready, libraryCard: different });
  expect(rejected.status).toBe("incomplete");
  expect(rejected).not.toHaveProperty("results.libraryCard");
  expect((await evaluate({ ...ready, cues: null })).status).toBe("incomplete");
});

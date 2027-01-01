import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  checkMedia,
  mediaReads,
} from "../../../src/agent/orchestration/media-check.ts";

describe("media checks", () => {
  it("resolves a bare movie title after checking holdings and before searching the confirmed work", async () => {
    const selection = randomUUID();
    const entry = {
      title: "Sample",
      year: 1921,
      type: "movie",
      tmdbId: 101,
      inLibrary: false,
      state: "can_request",
    };
    const available = new Set([
      "emby_search",
      "mcp__mediary__movie_order",
      "mcp__mediary__movie_status",
      "mcp__mediary__identify",
      "mcp__mediary__search",
      "mcp__mediary__library",
      "mcp__mediary__acquire",
    ]);
    const request = { intent: "sources", type: "movie", query: entry.title };
    const page = {
      items: [entry, { ...entry, type: "tv", tmdbId: 102 }],
      truncated: false,
      providerFailed: false,
    };
    const read = vi.fn(async (tool: string) => {
      if (tool === "emby_search") return { items: [], total: 0 };
      if (tool === "mcp__mediary__identify") return page;
      if (tool === "mcp__mediary__library") return { items: [], omitted: 0 };
      if (tool === "mcp__mediary__search")
        return {
          status: "found",
          total: 1,
          inspected: 1,
          titleMatches: 1,
          channels: { quark: 1 },
          drive: "quark",
          selection,
          samples: [],
          gaps: [],
        };
      throw Error("unexpected write");
    });
    expect(await checkMedia(request, available, read)).toMatchObject({
      status: "found",
      results: {
        canPublish: true,
        work: { query: "Sample", year: 1921, tmdbId: 101, drive: "quark" },
        selection,
      },
    });
    expect(read.mock.calls).toEqual([
      [
        "emby_search",
        { query: "Sample", limit: 5, itemTypes: ["Movie", "Video"] },
      ],
      ["mcp__mediary__identify", { query: "Sample" }],
      ["mcp__mediary__library", { tmdbId: 101 }],
      ["mcp__mediary__search", { query: "Sample", type: "movie", tmdbId: 101 }],
    ]);
    page.items.push({ ...entry, tmdbId: 103, year: 1999 });
    expect(await checkMedia(request, available, read)).toMatchObject({
      status: "unverified_title",
      checked: ["emby_search", "mcp__mediary__identify"],
    });
    expect(
      await checkMedia({ ...request, year: 1921 }, available, read)
    ).toMatchObject({ status: "found" });
    page.truncated = true;
    expect(
      await checkMedia({ ...request, year: 1921 }, available, read)
    ).toMatchObject({
      status: "partial",
      checked: ["emby_search", "mcp__mediary__identify"],
    });
    page.truncated = false;
    entry.inLibrary = true;
    expect(
      await checkMedia({ ...request, year: 1921 }, available, read)
    ).toMatchObject({
      status: "review_existing",
      checked: ["emby_search", "mcp__mediary__identify"],
    });
  });
  it("follows only the saved movie and verifies the same Emby item before returning a card", async () => {
    const work = { query: "Sample", year: 1902, tmdbId: 775 };
    const args = { ...work, intent: "receipt", type: "movie" };
    const entry = {
      title: work.query,
      id: "42",
      type: "Video",
      providerIds: { Tmdb: "775" },
    };
    const available = new Set(mediaReads);
    const status = "mcp__mediary__movie_status";
    let id = "other";
    const read = vi.fn(async (tool: string) =>
      tool === status
        ? { ...work, status: "indexed", drive: "quark", itemId: id }
        : tool === "emby_search"
          ? { items: [entry], total: 1 }
          : { ...entry, stream: "header_verified" }
    );
    expect(
      await checkMedia({ ...args, episode: 2 }, available, read)
    ).toMatchObject({ status: "invalid_request" });
    expect(read).not.toHaveBeenCalled();
    expect(await checkMedia(args, available, read)).toMatchObject({
      status: "review_existing",
      checked: [status, "emby_search"],
    });
    id = entry.id;
    expect(await checkMedia(args, available, read)).toMatchObject({
      status: "movie_found",
      results: { libraryCard: { item_id: id } },
    });
    const wait = vi.fn(async () => ({
      ...work,
      status: "publishing",
      drive: "quark",
    }));
    expect(await checkMedia(args, available, wait)).toMatchObject({
      status: "movie_pending",
      checked: [status, status],
    });
    expect(
      await checkMedia({ ...args, year: 1903 }, available, wait)
    ).toMatchObject({ status: "review_existing", checked: [status] });
    expect(mediaReads).not.toContain("mcp__mediary__movie_resume");
    expect(mediaReads).not.toContain("mcp__mediary__movie_order");
  });
  it("checks an Emby movie STRM even when the home video index omits the year", async () => {
    const entry = {
      id: "video-1",
      title: "Sample",
      type: "Video",
      providerIds: { Tmdb: "775" },
    };
    const read = vi.fn(async (tool: string) =>
      tool === "emby_search"
        ? { items: [entry], total: 1 }
        : { ...entry, year: 1902, stream: "header_verified" }
    );
    const report = await checkMedia(
      {
        intent: "library",
        query: "Sample",
        type: "movie",
        tmdbId: 775,
        year: 1902,
      },
      new Set(mediaReads),
      read
    );
    expect(report).toMatchObject({
      status: "movie_found",
      results: {
        emby: [{ title: "Sample", type: "Video", year: 1902 }],
        libraryCard: { provider: "emby", kind: "movie", item_id: "video-1" },
      },
    });
    expect(read.mock.calls).toEqual([
      [
        "emby_search",
        { query: "Sample", limit: 5, itemTypes: ["Movie", "Video"] },
      ],
      ["emby_item", { id: "video-1", verifyStream: true }],
    ]);
  });

  it("keeps translated titles as same-year candidates without probing or ordering", async () => {
    const movie = {
      id: "42",
      title: "康斯坦汀：驅魔神探",
      year: 2005,
      type: "Movie",
    };
    const read = vi.fn(async (_tool: string, args: Record<string, unknown>) =>
      args.query === "康斯坦丁"
        ? { items: [], total: 0 }
        : { items: [movie, { ...movie, id: "43", year: 2020 }], total: 2 }
    );
    const report = await checkMedia(
      {
        intent: "library",
        provider: "emby",
        type: "movie",
        query: "康斯坦丁",
        year: 2005,
      },
      new Set(mediaReads),
      read
    );
    expect(report.status).toBe("review_existing");
    expect(report).toHaveProperty("results.candidateCards", [
      {
        provider: "emby",
        kind: "movie",
        item_id: "42",
        title: movie.title,
        year: 2005,
      },
    ]);
    expect(report).not.toHaveProperty("results.libraryCard");
    expect(read.mock.calls).toHaveLength(2);
    expect(read.mock.calls[1]).toEqual([
      "emby_search",
      { query: "康斯坦", year: 2005, limit: 5, itemTypes: ["Movie", "Video"] },
    ]);
  });

  it("checks alternate titles even when the original query finds only a spin-off", async () => {
    const spinOff = {
      id: "1",
      title: "康斯坦丁：恶魔之城电影版",
      type: "Movie",
      year: 2018,
    };
    const film = {
      id: "2",
      title: "康斯坦汀：驅魔神探",
      type: "Movie",
      year: 2005,
    };
    const report = await checkMedia(
      { intent: "library", query: "康斯坦丁", type: "movie" },
      new Set(mediaReads),
      async (_, args) =>
        args.query === "康斯坦丁"
          ? { items: [spinOff], total: 1 }
          : { items: [film, spinOff], total: 2 }
    );
    expect(report).toHaveProperty("results.candidateCards.0.item_id", "2");
    expect(report).toHaveProperty("results.candidateCards.1.item_id", "1");
    expect(report).not.toHaveProperty("results.emby");
    expect(report).not.toHaveProperty("results.libraryCard");
  });
  it("offers a library entry when only the server probe is inconclusive", async () => {
    const entry = { id: "42", title: "Sample", type: "Movie", year: 1902 };
    for (const stream of ["timeout", "redirect", "no_range"]) {
      const report = await checkMedia(
        {
          intent: "library",
          query: entry.title,
          type: "movie",
          year: entry.year,
        },
        new Set(mediaReads),
        async (tool) =>
          tool === "emby_search" ? { items: [entry] } : { ...entry, stream }
      );
      expect(report).toMatchObject({
        status: "movie_indexed",
        results: {
          movie: { stream: "unconfirmed" },
          libraryCard: { provider: "emby", kind: "movie", item_id: entry.id },
        },
      });
    }
  });

  it("withholds a movie card on an ambiguous, stale or unverified source", async () => {
    const entry = { id: "1", title: "Sample", type: "Movie", year: 1902 };
    for (const [items, detail, status] of [
      [[entry, entry], {}, "review_existing"],
      [
        [{ ...entry, year: undefined }],
        { ...entry, year: 1903, stream: "header_verified" },
        "review_existing",
      ],
      [[{ ...entry, type: "Video" }], {}, "review_existing"],
      [
        [entry],
        { ...entry, id: "2", stream: "header_verified" },
        "review_existing",
      ],
      [[entry], { ...entry, stream: "unauthorized" }, "stream_unconfirmed"],
      [[entry], { ...entry, stream: "unconfirmed" }, "stream_unconfirmed"],
      [[entry], { ...entry, stream: "not_found" }, "stream_unconfirmed"],
    ] as const) {
      const report = await checkMedia(
        { intent: "library", query: "Sample", type: "movie", year: 1902 },
        new Set(mediaReads),
        async (tool) => (tool === "emby_search" ? { items } : detail)
      );
      expect(report.status).toBe(status);
      expect(report).not.toHaveProperty("results.libraryCard");
    }
  });

  it("does not turn a library question or a missing integration into discovery", async () => {
    const tools = new Set([
      "emby_search",
      "resource_search",
      "mcp__cue__search",
    ]);
    const read = vi.fn(async () => ({ items: [], total: 0 }));
    expect(
      await checkMedia({ intent: "library", query: "Sample" }, tools, read)
    ).toMatchObject({ status: "empty" });
    for (const request of [
      { intent: "missing" },
      { intent: "sources", query: "Sample", provider: "mediary" },
    ])
      expect(await checkMedia(request, tools, read)).toMatchObject({
        status: "unavailable",
      });
    expect(
      await checkMedia(
        { intent: "sources", query: "https://private.test/share" },
        tools,
        read
      )
    ).toMatchObject({ status: "invalid_request" });
    expect(read.mock.calls).toEqual([
      ["emby_search", { query: "Sample", limit: 5 }],
    ]);
  });

  it("stops discovery on existing holdings, unread pages, a denial or a timeout", async () => {
    const tools = new Set([
      "emby_search",
      "resource_search",
      "mcp__cue__search",
    ]);
    for (const [outcome, status] of [
      [{ items: [{ title: "Sample" }] }, "review_existing"],
      [{ items: [], total: 3 }, "partial"],
      [new Error("denied"), "incomplete"],
      [new Error("timeout"), "incomplete"],
    ] as const) {
      const read = vi.fn(async () => {
        if (outcome instanceof Error) throw outcome;
        return outcome;
      });
      expect(
        await checkMedia({ intent: "sources", query: "Sample" }, tools, read)
      ).toMatchObject({ status, checked: ["emby_search"] });
      expect(read).toHaveBeenCalledOnce();
    }
  });

  it("keeps the explicit provider and withholds choices for partial or read-only Cue", async () => {
    for (const [omitted, writable] of [
      [1, true],
      [0, false],
    ] as const) {
      const tools = new Set([
        ...mediaReads,
        ...(writable ? ["mcp__cue__enqueue"] : []),
      ]);
      const read = vi.fn(async () => ({
        items: [{ title: "Sample", choice: randomUUID() }],
        omitted,
        failedSources: 0,
      }));
      const report = await checkMedia(
        { intent: "sources", provider: "cue", query: "Sample" },
        tools,
        read
      );
      expect(report).toEqual({
        status: omitted ? "partial" : "found",
        checked: ["mcp__cue__search"],
        results: {
          cue: {
            items: [{ title: "Sample" }],
            omitted,
            failedSources: 0,
            readOnly: !writable,
          },
        },
      });
    }
  });

  it("requires one original reference and rejects unrelated job receipts", async () => {
    const tools = new Set(mediaReads);
    const read = vi.fn(async () => ({
      jobs: [
        { jobId: "other", kind: "download", stage: "done", title: "Secret" },
      ],
    }));
    expect(
      await checkMedia(
        { intent: "progress", jobId: "a", ref: "b" },
        tools,
        read
      )
    ).toMatchObject({ status: "need_one_matching_reference" });
    expect(
      await checkMedia({ intent: "progress", jobId: "a" }, tools, read)
    ).toEqual({
      status: "unknown_task",
      checked: ["pipeline_status"],
      results: {},
    });
    expect(read.mock.calls).toEqual([["pipeline_status", { jobId: "a" }]]);
  });

  it("does not count unknown aired gaps as zero", async () => {
    const read = vi.fn(async () => ({
      items: [
        {
          title: "Sample",
          tmdbId: 42,
          type: "tv",
          season: 1,
          obtained: 3,
          missingAired: null,
          missingCount: null,
        },
      ],
      omitted: 0,
    }));
    expect(
      await checkMedia(
        { intent: "missing", tmdbId: 42, season: 1 },
        new Set(mediaReads),
        read
      )
    ).toMatchObject({ status: "partial", checked: ["mcp__mediary__library"] });
  });
});

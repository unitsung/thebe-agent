import { expect, it, vi } from "vitest";
import {
  checkMedia,
  mediaReads,
} from "../../../src/agent/orchestration/media-check.ts";

const mcp = "mcp__jellyfin__jellyfin_search";
const tools = new Set(mediaReads.filter((tool) => tool !== "jellyfin_search"));
const down = { libraryFailure: "unreachable" };
const query = "进击的巨人";
const receipt = { intent: "receipt", query: "万神殿", season: 1, episode: 7 };

it("keeps Jellyfin matches and misses partial when Emby is offline, without searching sources", async () => {
  // Reduced catalog observations. No private IDs, paths or links.
  for (const title of [query, receipt.query]) {
    const items = title === query ? [{ name: query, type: "Series" }] : [];
    const read = vi.fn(async (name: string) =>
      name === "emby_search" ? down : { total_count: items.length, items }
    );
    const result = await checkMedia(
      { intent: "sources", query: title, type: "tv" },
      tools,
      read
    );
    expect(result).toMatchObject({
      status: "partial",
      checked: ["emby_search", mcp],
      results: {
        recovery: {
          failed: "emby_search",
          scope: "catalog_only",
          fallback: mcp,
        },
        jellyfin: items.map((item) => ({ title: item.name, type: item.type })),
      },
    });
    expect(read).toHaveBeenLastCalledWith(mcp, {
      query: title,
      type: "Series",
      limit: 5,
    });
    expect(result).not.toHaveProperty("results.libraryCard");
  }
});

it("prefers a registered native catalog and stops when both libraries are down", async () => {
  const result = await checkMedia(
    { intent: "library", query },
    new Set(mediaReads),
    async () => down
  );
  expect(result).toMatchObject({
    status: "incomplete",
    checked: ["emby_search", "jellyfin_search"],
  });
});

it("does not use a second catalog to fill in a truncated response", async () => {
  const result = await checkMedia(
    { intent: "library", query },
    tools,
    async () => ({ items: [], total: 1 })
  );
  expect(result).toMatchObject({ status: "partial", checked: ["emby_search"] });
});

it("retries the exact named read once and only offers the original receipt after a persistent outage", async () => {
  const read = vi.fn(async () => down);
  for (const request of [
    { intent: "library", query, provider: "emby" },
    receipt,
  ]) {
    read.mockClear();
    const result = await checkMedia(request, tools, read);
    expect(result).toMatchObject({
      status: "incomplete",
      checked: ["emby_search", "emby_search"],
      results: {
        recovery:
          request.intent === "receipt"
            ? { next: "retry_same_receipt", resubmit: false }
            : { next: "retry_same_read" },
      },
    });
    expect(read.mock.calls[0]).toEqual(read.mock.calls[1]);
  }
});

it("never reroutes policy errors, cancellation or invalid responses", async () => {
  for (const outcome of ["denied", "canceled", "corrupt"]) {
    const controller = new AbortController();
    const read = vi.fn(async () => {
      if (outcome === "denied") throw new Error("unreachable");
      if (outcome === "canceled") controller.abort();
      return outcome === "corrupt" ? { ...down, items: null } : down;
    });
    expect(
      await checkMedia(
        { intent: "library", query },
        tools,
        read,
        controller.signal
      )
    ).toMatchObject({ status: "incomplete", checked: ["emby_search"] });
    expect(read).toHaveBeenCalledOnce();
  }
});

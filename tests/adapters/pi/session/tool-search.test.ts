import { describe, expect, it } from "vitest";
import {
  createRelevantToolSearchExtension,
  rankTools,
  type SearchableTool,
} from "../../../../src/adapters/pi/session/tool-search.ts";

const tools: SearchableTool[] = [
  {
    name: "navidrome_search",
    description:
      "Search the Navidrome music library for songs, albums and artists.",
  },
  {
    name: "navidrome_library",
    description:
      "Browse the Navidrome music library: recent albums, random songs, playlists.",
  },
  {
    name: "emby_search",
    description: "Search the Emby media library for movies and series.",
  },
  {
    name: "immich_search",
    description: "Search Immich photos by filename, date or place.",
  },
  {
    name: "arcane.images",
    description: "List container images on an Arcane host.",
  },
  {
    name: "download_status",
    description: "Show what is downloading and how far along.",
  },
];
const names = (query: string) => rankTools(query, tools, 8).map((m) => m.name);

describe("relevant tool search", () => {
  it("finds the tools a real request needs", () => {
    expect(names("play music song")).toContain("navidrome_search");
    expect(names("recently added movies")).toEqual(["emby_search"]);
    expect(names("download progress")).toEqual(["download_status"]);
    expect(names("下载状态")).toEqual(["download_status"]);
    expect(names("搜索照片")[0]).toBe("immich_search");
  });

  it("returns nothing when a query only shares a word with a tool", () => {
    // "image" alone is in arcane.images, but the query asks for something else.
    expect(names("analyze image describe picture")).toEqual([]);
    expect(names("relaxing sleep sounds playlist ambient")).toEqual([]);
  });

  it("keeps a single-term query working", () => {
    expect(names("photos")).toEqual(["immich_search"]);
  });
});

it("keeps invalid schemas out of hints and exact searches without hiding valid tools", async () => {
  const install = createRelevantToolSearchExtension(() => ["unsafe", "photos"]);
  let before!: Parameters<Parameters<typeof install>[0]["on"]>[1];
  let search!: {
    execute(id: string, args: { query: string }): Promise<unknown>;
  };
  const invalid = {
    type: "object",
    properties: {
      nested: {
        type: "object",
        properties: { "bad name": { type: "string" } },
      },
    },
  };
  let active = ["read", "unsafe", "archived"];
  install({
    getActiveTools: () => active,
    getAllTools: () => [
      { name: "read", description: "Read", exposure: "direct" },
      {
        name: "unsafe",
        description: "",
        exposure: "deferred",
        parameters: invalid,
      },
      {
        name: "archived",
        description: "",
        exposure: "codemode",
        parameters: invalid,
      },
      {
        name: "photos",
        description: "",
        exposure: "deferred",
        parameters: { type: "object" },
      },
      {
        name: "movies",
        description: "",
        exposure: "codemode",
        parameters: { type: "object" },
      },
    ],
    setActiveTools: (names) => {
      active = names;
    },
    registerTool: (definition) => {
      search = definition as typeof search;
    },
    on: (_, handler) => {
      before = handler;
    },
  });
  before({ prompt: "photos", systemPrompt: "base" });
  expect.soft(active).toEqual(["read", "photos"]);
  active = ["read", "photos"];
  for (const query of ["unsafe", "archived"]) {
    expect
      .soft(await search.execute("one", { query }))
      .toMatchObject({ details: { loaded: [] } });
  }
  await search.execute("two", { query: "movies" });
  expect(active).toEqual(["read", "photos", "movies"]);
});

it("checks active and discoverable tools by service without loading or searching descriptions", async () => {
  const install = createRelevantToolSearchExtension();
  let search!: {
    execute(
      id: string,
      args: { query: string; limit?: number }
    ): Promise<unknown>;
  };
  const active = [tools[0]!.name];
  install({
    getActiveTools: () => active,
    getAllTools: () =>
      tools.map((tool) => ({
        ...tool,
        exposure: active.includes(tool.name) ? "direct" : "deferred",
        parameters: { type: "object" },
      })),
    setActiveTools: () => {
      throw new Error("inventory must not load tools");
    },
    registerTool: (definition) => {
      search = definition as typeof search;
    },
    on: () => undefined,
  });
  expect(
    await search.execute("check", { query: "service:Navidrome", limit: 1 })
  ).toMatchObject({
    details: {
      status: "tools_visible",
      health: "unchecked",
      count: 2,
      tools: ["navidrome_search"],
      loaded: [],
    },
  });
  expect(
    await search.execute("check", { query: "service:music" })
  ).toMatchObject({
    details: { status: "no_visible_match", count: 0 },
  });
  await expect(search.execute("check", { query: "service:" })).rejects.toThrow(
    "exact service"
  );
});

it("appends method context for a matching user turn only", () => {
  const install = createRelevantToolSearchExtension(
    () => [],
    (text) => (text === "disk" ? "capacity" : "")
  );
  let before!: Parameters<Parameters<typeof install>[0]["on"]>[1];
  install({
    getActiveTools: () => [],
    getAllTools: () => [],
    setActiveTools: () => {},
    registerTool: () => undefined,
    on: (_, handler) => {
      before = handler;
    },
  });
  const event = { prompt: "disk", systemPrompt: "base" };
  expect(before(event)).toEqual({ systemPrompt: "base\n\ncapacity" });
  expect(before({ ...event, prompt: "other" })).toBeUndefined();
  expect(before({ ...event, messageType: "custom" })).toBeUndefined();
});

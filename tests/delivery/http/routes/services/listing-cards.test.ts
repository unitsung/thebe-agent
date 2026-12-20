import { describe, expect, it, vi } from "vitest";
import { createThebeAgent } from "../../../../../src/agent/index.ts";
import type {
  ListingRef,
  ListingPage,
} from "../../../../../src/agent/capabilities/inspections/listing-cards.ts";
import {
  DOWNLOAD_LIST_EXAMPLE,
  FILES_LIST_EXAMPLE,
} from "../../../../../src/agent/capabilities/contracts/listing-contract.ts";
import type { PipelineProviders } from "../../../../../src/agent/capabilities/pipeline/providers.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";
import { downloadItem } from "../../../../support/download-item.ts";
import { createThebeHttpHandler } from "../../../../../src/delivery/http/handler.ts";

function setup(pipeline?: PipelineProviders) {
  let time = Date.now();
  const fake = createFakeRuntime();
  const listContainers = vi.fn(async () =>
    Array.from({ length: 41 }, (_, i) => ({
      id: String(i),
      name: i === 40 ? "unhealthy" : `app-only-${i}`,
      image: "server:v1",
      state: "running" as const,
      health: i === 40 ? ("unhealthy" as const) : ("healthy" as const),
      status: "password=hidden, secret tail",
      created: 0,
    }))
  );
  const agent = createThebeAgent({
    now: () => new Date(time),
    runtime: fake.runtime,
    pipeline,
    provider: {
      listContainers,
      inspectContainer: vi.fn(),
      getContainerLogs: vi.fn(),
      getStatusSummary: vi.fn(),
    },
    modelResultLimit: 600,
  });
  const handler = createThebeHttpHandler({
    version: "test",
    agent,
    token: "owner",
  });
  const request = (path: string, token = "owner", body?: object) =>
    handler.handle(
      new Request("http://127.0.0.1/v1/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
          "X-Thebe-Listing-Cards": "1",
        },
        body: body && JSON.stringify(body),
      })
    );
  return {
    agent,
    fake,
    listContainers,
    request,
    expire: () => {
      time += 300_000;
    },
  };
}

const inspect = {
  kind: "tools" as const,
  calls: [{ name: "container_list", id: "check", args: {} }],
};

describe("App listing cards", () => {
  it("reads again after losing access, changing credentials or expiring a reference in one prompt", async () => {
    let revision = "a";
    const list = vi.fn(async () => DOWNLOAD_LIST_EXAMPLE.downloads);
    const { agent, fake, request, expire } = setup({
      downloads: {
        service: "qbittorrent",
        list,
        get: vi.fn(),
        add: vi.fn(),
        connection: () =>
          revision
            ? { instanceId: "torrent", connectionRevision: revision }
            : undefined,
      },
    });
    const ids = ["initial", "lost", "restored", "rotated", "expired"];
    const unsubscribe = agent.subscribeLog("thebe-main", (event) => {
      if (event.type !== "tool_start") return;
      if (event.toolCallId === "lost") revision = "";
      if (event.toolCallId === "restored") revision = "a";
      if (event.toolCallId === "rotated") revision = "b";
      if (event.toolCallId === "expired") expire();
    });
    fake.queueTurns([
      ...ids.map((id) => ({
        kind: "tools" as const,
        calls: [{ name: "download_list", id, args: { view: "full" } }],
      })),
      { kind: "text", text: "Checked." },
    ]);
    await request("main-session/messages", "owner", {
      text: "Check downloads",
    });
    unsubscribe();
    const results = fake.inboundToolResults();
    expect(results.map((r) => r.isError)).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
    expect(list).toHaveBeenCalledTimes(4);
    expect(JSON.stringify([results, agent.events("thebe-main")])).not.toContain(
      DOWNLOAD_LIST_EXAMPLE.downloads[0]!.hash
    );
  });

  it("drops earlier download evidence after a partial outage and retries the failed source", async () => {
    const ready = {
      downloads: DOWNLOAD_LIST_EXAMPLE.downloads,
      unreachable: [] as string[],
    };
    const listWithProblems = vi
      .fn(async () => ready)
      .mockResolvedValueOnce(ready)
      .mockResolvedValueOnce({ ...ready, unreachable: ["aria2: offline"] });
    const { fake, request } = setup({
      downloads: {
        service: "qbittorrent+aria2",
        listWithProblems,
        list: vi.fn(),
        get: vi.fn(),
        add: vi.fn(),
      },
    });
    fake.queueTurns([
      ...["summary", "full", "summary", "full"].map((view, i) => ({
        kind: "tools" as const,
        calls: [{ name: "download_list", id: "read-" + i, args: { view } }],
      })),
      { kind: "text", text: "Checked." },
    ]);
    await request("main-session/messages", "owner", {
      text: "Check downloads",
    });
    expect(fake.inboundToolResults()[1]?.text).toContain("partial_offline");
    expect(listWithProblems).toHaveBeenCalledTimes(4);
  });

  it("keeps an unnamed aria2 task anonymous in a recovered listing", async () => {
    const gid = "b".repeat(16);
    const item = downloadItem({
      engine: "aria2",
      hash: gid,
      name: gid,
      state: "error",
      progress: 0,
    });
    const { fake, request } = setup({
      downloads: {
        service: "aria2",
        list: async () => [item],
        get: vi.fn(),
        add: vi.fn(),
      },
    });
    fake.queueTurns([
      { kind: "tools", calls: [{ name: "download_list", args: {} }] },
      { kind: "text", text: "Checked." },
    ]);
    const reply = await request("main-session/messages", "owner", {
      text: "Check downloads",
    });
    const { listings } = (await reply.json()) as { listings: ListingRef[] };
    const page = await request(
      "session/thebe-main/listings/" + listings[0]!.snapshotId
    );
    expect(await page.json()).toMatchObject({ rows: [{ name: "" }] });
  });

  it("separates container views, pages and filters, with fresh evidence after a refresh", async () => {
    const { fake, request, listContainers } = setup();
    const queries = [
      {},
      { view: "summary" },
      { view: "full" },
      { view: "full", offset: 1 },
      { filter: "unhealthy" },
      { refresh: true },
      {},
    ];
    fake.queueTurns([
      ...queries.map((args, i) => ({
        kind: "tools" as const,
        calls: [{ name: "container_list", id: "read-" + i, args }],
      })),
      { kind: "text", text: "Checked." },
    ]);
    const reply = await request("main-session/messages", "owner", {
      text: "Check and refresh containers",
    });
    expect(listContainers).toHaveBeenCalledTimes(5);
    expect(await reply.json()).toMatchObject({
      listings: ["read-0", "read-2", "read-3", "read-4", "read-5"].map(
        (toolCallId) => ({ toolCallId })
      ),
    });
  });

  it("reuses an equivalent download page and its references once per person turn", async () => {
    const list = vi.fn(async () => DOWNLOAD_LIST_EXAMPLE.downloads);
    const { fake, request } = setup({
      downloads: { service: "qbittorrent", list, get: vi.fn(), add: vi.fn() },
    });
    for (const turn of [1, 2]) {
      const name = "download_list";
      fake.queueTurns([
        {
          kind: "tools",
          calls: [
            { name, id: "first-" + turn, args: { view: "full", limit: 1 } },
          ],
        },
        {
          kind: "tools",
          calls: [
            {
              name,
              id: "repeat-" + turn,
              args: { view: "full", limit: 1, offset: 0 },
            },
          ],
        },
        { kind: "text", text: "Checked." },
      ]);
      const reply = await request("main-session/messages", "owner", {
        text: "Show the first download",
      });
      const [first, repeat] = fake.inboundToolResults().slice(-2);
      expect(first?.text).toMatch(/dl_[a-f0-9]{32}/);
      expect(list).toHaveBeenCalledTimes(turn);
      expect(repeat?.text).toBe(first?.text);
      expect(await reply.json()).toMatchObject({
        listings: [{ toolCallId: "first-" + turn }],
      });
    }
  });

  it("publishes the main Session's direct list from a single read", async () => {
    const { fake, request, listContainers } = setup();
    fake.queueTurns([inspect, { kind: "text", text: "One unhealthy." }]);
    const response = await request("main-session/messages", "owner", {
      text: "Check containers",
    });
    expect(await response.json()).toMatchObject({
      listings: [
        {
          sessionId: "thebe-main",
          toolCallId: "check",
          toolName: "container_list",
        },
      ],
    });
    expect(listContainers).toHaveBeenCalledTimes(1);
    expect(fake.inboundToolResults().map((r) => r.toolName)).toEqual([
      "container_list",
    ]);
    expect(fake.inboundToolResults()[0]!.text).not.toContain("app-only");
  });

  it("streams a bounded projection and gives the runtime only the exceptions from one read", async () => {
    const { fake, listContainers, agent, request } = setup();
    fake.queueTurns([inspect]);
    const stream = await request("messages", "owner", {
      text: "inspect",
      stream: true,
    });
    const events = (await stream.text())
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice(6)));
    const listing = events.find((event) => event.type === "listing");
    expect(listing).toMatchObject({
      sessionId: agent.lastThebeSessionId(),
      toolName: "container_list",
      toolCallId: "check",
      total: 41,
      coverage: { checked: 41, flags: ["truncated_paginated"] },
      offset: 0,
      nextOffset: 10,
    });
    expect(listing.rows).toHaveLength(10);
    expect(listing.rows[1]).toEqual({
      name: "app-only-0",
      image: "server:v1",
      state: "running",
      status: "password=***REDACTED***",
    });
    const model = fake.inboundToolResults()[0]!.text;
    expect(model).toContain("unhealthy");
    expect(model.length).toBeLessThan(600);
    expect(
      JSON.stringify([agent.messages(), agent.lastEvents(), model])
    ).not.toMatch(/app-only|secret tail|snapshotId/);
    expect(listContainers).toHaveBeenCalledTimes(1);
  });
  it("shows download and file details only in the App, preserves coverage and keeps follow-up references", async () => {
    const { downloads } = DOWNLOAD_LIST_EXAMPLE;
    const listWithProblems = vi.fn(async () => ({
      downloads: [
        { ...downloads[0]!, badges: ["no_progress" as const] },
        downloads[1]!,
      ],
      unreachable: ["secondary: timeout"],
    }));
    const list = vi.fn(async () => ({ ...FILES_LIST_EXAMPLE, total: 14 }));
    const { fake, agent } = setup({
      downloads: {
        service: "qbittorrent+aria2",
        list: vi.fn(),
        listWithProblems,
        get: vi.fn(),
        add: vi.fn(),
      },
      files: {
        service: "openlist",
        list,
        mkdir: vi.fn(),
        copy: vi.fn(),
        move: vi.fn(),
      },
    });
    fake.queueTurns([
      {
        kind: "tools",
        calls: [
          { name: "download_list", id: "tasks", args: {} },
          { name: "files_list", id: "files", args: { path: "/media" } },
        ],
      },
    ]);
    const { thebeSessionId: id } = await agent.prompt("inspect", {
      listingCards: true,
    });
    const model = JSON.stringify(fake.inboundToolResults());
    expect(model).toContain("dl_");
    expect(model).toContain("no_progress");
    expect(model).not.toMatch(/Album.FLAC|Dune.mkv|modifiedAt|snapshotId/);
    const cards = ["tasks", "files"].map((call) =>
      agent.readListing(id, agent.listingRefs(id, call)[0]!.snapshotId)
    );
    expect(cards[0]).toMatchObject({
      total: 2,
      coverage: { flags: ["partial_offline", "window_limited"] },
      unreachable: ["secondary: timeout"],
      rows: [{ name: downloads[0]!.name }, { name: "Album.FLAC" }],
    });
    expect(cards[1]).toMatchObject({
      total: 14,
      coverage: { flags: ["window_limited"] },
      rows: [{ isDirectory: true }, { name: "Dune.mkv" }],
    });
    expect(JSON.stringify(cards)).not.toMatch(/dl_|hash|\/media|capabilities/);
    expect(listWithProblems).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(1);
  });
  it("recovers the original read from the transcript and enforces session, TTL and pagination", async () => {
    const mkdir = vi.fn(async () => {});
    const { fake, listContainers, agent, request, expire } = setup({
      files: {
        service: "openlist",
        list: vi.fn(),
        mkdir,
        copy: vi.fn(),
        move: vi.fn(),
      },
    });
    const id = (await agent.createSession()).thebeSessionId;
    const other = (await agent.createSession()).thebeSessionId;
    await agent.setSessionFullAccess(id, true);
    fake.queueTurns([
      {
        kind: "tools",
        calls: [
          ...inspect.calls,
          {
            name: "files_mkdir",
            id: "write",
            args: { path: "/media/fixtures" },
          },
        ],
      },
    ]);
    const reply = await request(`session/${id}/prompt`, "owner", {
      text: "inspect",
    });
    const { listings } = (await reply.json()) as { listings: ListingRef[] };
    expect(listings).toMatchObject([{ sessionId: id, toolCallId: "check" }]);
    expect(mkdir).toHaveBeenCalledTimes(1);
    const history = (await (await request(`session/${id}/message`)).json()) as {
      messages: { role: string; listings?: ListingRef[] }[];
    };
    expect(history.messages.find((m) => m.role === "tool")?.listings).toEqual(
      listings
    );
    expect(JSON.stringify(history)).not.toContain("app-only");
    const snapshot = (session: string) =>
      `session/${session}/listings/${listings[0]!.snapshotId}`;
    expect((await request(snapshot(id), "stranger")).status).toBe(401);
    expect((await request(snapshot(other))).status).toBe(404);
    expect((await request(snapshot(id) + "?offset=-1")).status).toBe(400);
    const names: unknown[] = [];
    do {
      const result = await request(snapshot(id) + "?offset=" + names.length);
      const card = (await result.json()) as ListingPage;
      names.push(...card.rows.map((row) => row.name));
      if (card.nextOffset === undefined) break;
      expect(card.nextOffset).toBe(names.length);
    } while (names.length < 50);
    expect(new Set(names).size).toBe(41);
    expire();
    const expired = await request(snapshot(id));
    expect(expired.status).toBe(410);
    expect(await expired.json()).toMatchObject({ code: "listing_expired" });
    expect(listContainers).toHaveBeenCalledTimes(1);
    expect(mkdir).toHaveBeenCalledTimes(1);
  });
  it("delivers a read-only expert's listing with the parent Main Session call", async () => {
    const { fake, request, listContainers, agent } = setup();
    fake.queueTurns([
      {
        kind: "tools",
        calls: [
          {
            name: "subagent_ask",
            id: "expert",
            args: { profile: "diagnostics", question: "inspect" },
          },
        ],
      },
      inspect,
      { kind: "text", text: "Check the unhealthy instance." },
      { kind: "text", text: "One problem." },
    ]);
    const response = await request("main-session/messages", "owner", {
      text: "inspect",
    });
    const reply = (await response.json()) as { listings: ListingRef[] };
    expect(reply.listings).toMatchObject([
      {
        sessionId: "thebe-main",
        toolCallId: "expert",
        toolName: "container_list",
      },
    ]);
    const card = await request(
      "session/thebe-main/listings/" + reply.listings[0]!.snapshotId
    );
    expect(await card.json()).toMatchObject({ total: 41 });
    expect(
      JSON.stringify([agent.messages(), fake.inboundToolResults()])
    ).not.toContain("app-only");
    expect(listContainers).toHaveBeenCalledTimes(1);
  });
});

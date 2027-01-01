import { expect, it } from "vitest";
import { createThebeApp } from "../../../../../src/app/create.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";
import {
  emptyMemory,
  type MemoryView,
} from "../../../../../src/agent/conversation/memory/entries.ts";

function fixture() {
  let snapshot = emptyMemory();
  const app = createThebeApp({
    runtime: createFakeRuntime().runtime,
    memoryStore: {
      load: () => snapshot,
      save: (next) => {
        snapshot = next;
      },
    },
    provider: {
      listContainers: async () => [],
      inspectContainer: async () => {
        throw new Error("unused");
      },
      getContainerLogs: async () => "ok",
      getStatusSummary: async () => ({
        totalContainers: 0,
        runningContainers: 0,
        pausedContainers: 0,
        exitedContainers: 0,
        lastUpdated: 1,
      }),
    },
  });
  const call = (data?: unknown) =>
    app.handler.handle(
      new Request(
        "http://127.0.0.1:8787/v1/memory" + (data ? "/operations" : ""),
        data
          ? {
              method: "POST",
              body: JSON.stringify(data),
              headers: { "content-type": "application/json" },
            }
          : {}
      )
    );
  const read = async () =>
    ((await (await call()).json()) as { memory: MemoryView }).memory;
  return { app, call, read };
}

it("checks the owner revision in the write queue, including competing edits and stale substring matches", async () => {
  const { app, call, read } = fixture();
  try {
    const initial = await read();
    const add = (content: string) =>
      call({
        target: "notes",
        ifRevision: initial.notes.revision,
        operations: [{ action: "add", content }],
      });
    const both = await Promise.all([add("Atlas"), add("Vault")]);
    expect(both.map((response) => response.status).sort()).toEqual([200, 409]);
    const { notes } = await read();
    expect(notes.sources).toEqual(["owner"]);
    const old_text = notes.entries[0];
    expect(
      (
        await call({
          target: "notes",
          operations: [
            { action: "patch", old_text, content: old_text + " II" },
          ],
        })
      ).status
    ).toBe(200);
    expect(
      (
        await call({
          target: "notes",
          ifRevision: notes.revision,
          operations: [{ action: "remove", old_text }],
        })
      ).status
    ).toBe(409);
    const latest = await read();
    expect(latest.notes.entries).toEqual([old_text + " II"]);
    expect(latest.user.revision).toBe(initial.user.revision);
    expect(
      (
        await call({
          target: "notes",
          ifRevision: latest.notes.revision,
          operations: [{ action: "remove", old_text: old_text + " II" }],
        })
      ).status
    ).toBe(200);
    expect((await read()).notes.entries).toEqual([]);
  } finally {
    await app.agent.quiesce();
  }
});

it("refuses malformed revisions, ignores forged origins and rejects unsafe content without echoing it", async () => {
  const { app, call, read } = fixture();
  try {
    const add = {
      target: "user",
      operations: [{ action: "add", content: "Call me Lee", source: "tool" }],
    };
    expect((await call({ ...add, ifRevision: false })).status).toBe(400);
    const blocked = await call({
      target: "user",
      operations: [{ action: "add", content: "密钥：example-secret" }],
    });
    expect(blocked.status).toBe(400);
    expect(await blocked.text()).not.toContain("example-secret");
    expect((await call(add)).status).toBe(200);
    expect((await read()).user).toMatchObject({
      entries: ["Call me Lee"],
      sources: ["owner"],
    });
  } finally {
    await app.agent.quiesce();
  }
});

import { expect, it, vi } from "vitest";
import { createEmptyMcpRegistry } from "../../../src/agent/extensions/mcp.ts";
import { mediaResume } from "../../../src/agent/orchestration/media-resume.ts";
import { startMediaRecovery } from "../../../src/agent/orchestration/media-recovery.ts";

const order = { intent: "progress", provider: "mediary", tmdbId: 669 };
const journal = () => mediaResume(undefined, "home", (name) => name);
function registry() {
  const invokeToolResult = vi.fn(async () => ({
    content: [],
    structuredContent: {
      status: "indexed",
      tmdbId: 669,
      year: 1922,
      itemId: "movie",
      size: 3192440731,
    },
  }));
  return {
    ...createEmptyMcpRegistry(),
    runtimeServers: () => [
      { name: "mediary", enabled: true, readTools: ["movie_status"] },
    ],
    invokeToolResult,
  };
}

it("reads the original order once across two boots without resuming a write", async () => {
  const j = journal(),
    m = registry();
  j.save(order);
  j.save(order);
  await startMediaRecovery(j, m).done;
  await startMediaRecovery(j, m).done;
  expect(m.invokeToolResult.mock.calls).toEqual([
    ["mcp:mediary/movie_status", { tmdbId: 669 }, expect.any(AbortSignal)],
  ]);
  expect(j.find()).toMatchObject({ recovery: "checked" });
});
it("preserves separate pending references and ignores a stale result", () => {
  const j = journal();
  j.save(order);
  const first = j.pending()[0]!;
  j.save({ ...order, tmdbId: 22596 });
  expect(j.pending()).toHaveLength(2);
  j.save(order, undefined, "checked");
  expect(j.finish(first, "pending")).toBeUndefined();
  expect(j.pending()).toHaveLength(1);
});
it("does not execute a status read requiring approval or lose it on shutdown", async () => {
  const j = journal(),
    m = registry();
  m.runtimeServers = () => [{ name: "mediary", enabled: true, readTools: [] }];
  j.save(order);
  const run = startMediaRecovery(j, m);
  await run.stop();
  expect(m.invokeToolResult).not.toHaveBeenCalled();
  expect(j.pending()).toHaveLength(1);
});
it("holds an unrelated response for review instead of retrying the order", async () => {
  const j = journal(),
    m = registry();
  j.save({ ...order, tmdbId: 22596 });
  await startMediaRecovery(j, m).done;
  expect(j.find()).toMatchObject({ recovery: "review" });
  expect(m.invokeToolResult).toHaveBeenCalledOnce();
});

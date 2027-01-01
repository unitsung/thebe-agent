import { describe, expect, it, vi } from "vitest";
import { createFakeRuntime } from "../../../support/runtime/index.ts";
import type { SubagentProfile } from "../../../../src/agent/orchestration/subagents/catalog.ts";
import { createSubagentRunManager } from "../../../../src/agent/orchestration/subagents/service.ts";

const profile: SubagentProfile = {
  name: "test-worker",
  description: "test",
  filePath: "",
  scope: "builtin",
  systemPrompt: "work",
  tools: [],
  maxTurns: 2,
};

describe("subagent slots", () => {
  it("stops at a measured token budget before another turn, excluding cached reads", async () => {
    const fake = createFakeRuntime();
    fake.queueTurns([
      { kind: "tools", calls: [] },
      { kind: "text", text: "must not run" },
    ]);
    const manager = createSubagentRunManager({
      createSession: async () => ({
        ...(await fake.runtime.createSession({
          customTools: [],
          builtinTools: [],
          inMemory: true,
        })),
        usage: {
          cursor: () => 0,
          since: () => [
            {
              entryId: "1",
              cost: 0,
              modelId: "demo",
              providerId: "demo",
              tokens: { input: 20, output: 10, cacheRead: 200, cacheWrite: 5 },
            },
          ],
        },
      }),
    });
    const run = manager.spawn({
      profile: { ...profile, maxTokens: 35 },
      task: "inspect",
      parentSessionId: "p",
    });
    const result = await manager.wait(run.runId);
    expect(result).toMatchObject({
      status: "failed",
      turns: 1,
      error: "Expert reached its 35-token budget",
    });
    expect(result.activity).toContainEqual(
      expect.objectContaining({ title: "token_budget", detail: "35 / 35" })
    );
    expect(result.responseText).toBeUndefined();
  });

  it("does not start a budgeted prompt without usage support", async () => {
    const fake = createFakeRuntime();
    const session = await fake.runtime.createSession({
      customTools: [],
      builtinTools: [],
      inMemory: true,
    });
    const prompt = vi.spyOn(session, "prompt");
    const manager = createSubagentRunManager({
      createSession: async () => ({ ...session, usage: undefined }),
    });
    const run = manager.spawn({
      profile: { ...profile, maxTokens: 99 },
      task: "inspect",
      parentSessionId: "p",
    });
    expect(await manager.wait(run.runId)).toMatchObject({
      status: "failed",
      turns: 0,
    });
    expect(prompt).not.toHaveBeenCalled();
  });
  it("keeps the human reserve free when background workers saturate their lane", async () => {
    const fake = createFakeRuntime();
    fake.queueTurns([{ kind: "hang" }, { kind: "hang" }]);
    const manager = createSubagentRunManager({
      maxConcurrent: 2,
      maxPerParent: 2,
      createSession: async () =>
        fake.runtime.createSession({
          customTools: [],
          builtinTools: [],
          inMemory: true,
        }),
    });

    const backgroundA = manager.spawn({
      profile,
      task: "background A",
      parentSessionId: "parent",
      background: true,
    });
    const backgroundB = manager.spawn({
      profile,
      task: "background B",
      parentSessionId: "parent",
      background: true,
    });
    const human = manager.spawn({
      profile,
      task: "human",
      parentSessionId: "parent",
    });

    await vi.waitFor(() => {
      expect(manager.get(backgroundA.runId)?.status).toBe("running");
      expect(manager.get(backgroundB.runId)?.status).toBe("queued");
      expect(manager.get(human.runId)?.status).toBe("running");
    });
    expect(manager.limits).toMatchObject({
      maxConcurrent: 2,
      maxBackground: 1,
      humanReserve: 1,
    });

    await manager.cancel(human.runId, "parent");
    await manager.cancel(backgroundA.runId, "parent");
    await manager.cancel(backgroundB.runId, "parent");
  });

  it("keeps an explicit turn budget above the old fixed ceiling", async () => {
    const fake = createFakeRuntime();
    fake.queueTurns([{ kind: "text", text: "done" }]);
    const manager = createSubagentRunManager({
      createSession: async () =>
        fake.runtime.createSession({
          customTools: [],
          builtinTools: [],
          inMemory: true,
        }),
    });

    const run = manager.spawn({
      profile: { ...profile, maxTurns: 75 },
      task: "long task",
      parentSessionId: "parent",
    });

    expect(run.maxTurns).toBe(75);
    await expect(manager.wait(run.runId)).resolves.toMatchObject({
      status: "completed",
      maxTurns: 75,
      turns: 1,
    });
  });
});

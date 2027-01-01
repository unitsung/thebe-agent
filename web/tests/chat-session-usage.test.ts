import { expect, it, vi } from "vitest";
import { readSessionUsage } from "../admin/pages/chat/session-usage.ts";
import { mainId, previewId } from "../admin/pages/chat/sessions/core.ts";

const id = "thebe-chat-" + "c".repeat(32);
const contextUsage = { usedTokens: 1400, maxTokens: 8000 };

it("reads the selected conversation once and keeps private runtime metadata out of the view", async () => {
  const api = vi.fn(async () => ({
    contextUsage,
    sessionName: "private",
    sessionStats: {
      sessionId: "private-runtime",
      sessionFile: "/private/agent.jsonl",
      tokens: {
        input: 500,
        output: 100,
        total: 620,
        cacheRead: 20,
        cacheWrite: 0,
      },
      totalMessages: 10,
      toolCalls: 3,
    },
    estimatedCost: { amount: 0.000002, currency: "USD" },
    providerActivity: { lastFirstTextMs: 261 },
    compaction: { nearThreshold: true },
  }));
  const usage = await readSessionUsage(api, id);
  expect(api).toHaveBeenCalledExactlyOnceWith("/v1/session/" + id + "/context");
  expect(usage).toMatchObject({
    used: 1400,
    max: 8000,
    percent: 18,
    total: 620,
    cacheWrite: 0,
    tools: 3,
    firstTextMs: 261,
    nearThreshold: true,
    cost: { amount: 0.000002, currency: "USD" },
  });
  expect(JSON.stringify(usage)).not.toContain("private");
});

it("does not invent usage, timing or prices when the runtime lacks valid counters", async () => {
  for (const amount of [undefined, 0, -4, "12", Infinity]) {
    const usage = await readSessionUsage(
      async () => ({
        contextUsage: { usedTokens: 130, maxTokens: 100 },
        estimatedCost: { amount, currency: "USD" },
        sessionStats: { tokens: { input: -2 }, cost: 5 },
      }),
      mainId
    );
    expect(usage.percent).toBe(100);
    expect(usage.input).toBeUndefined();
    expect(usage.total).toBeUndefined();
    expect(usage.firstTextMs).toBeUndefined();
    expect(usage.cost).toBeUndefined();
  }
});

it("rejects unsupported sessions and mismatched or malformed replies without a main-session fallback", async () => {
  const api = vi.fn(async () => ({ contextUsage, thebeSessionId: mainId }));
  await expect(readSessionUsage(api, previewId)).rejects.toThrow();
  await expect(readSessionUsage(api, id + "/..")).rejects.toThrow();
  expect(api).not.toHaveBeenCalled();
  await expect(readSessionUsage(api, id)).rejects.toThrow();
  expect(api).toHaveBeenCalledTimes(1);
  await expect(
    readSessionUsage(
      async () => ({ contextUsage: { maxTokens: 0, usedTokens: 1 } }),
      mainId
    )
  ).rejects.toThrow();
});

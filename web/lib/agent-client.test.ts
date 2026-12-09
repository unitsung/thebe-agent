import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createAgentClient,
  normalizeBackgroundBudget,
} from "./agent-client.ts";

describe("normalizeBackgroundBudget", () => {
  it("maps nested BackgroundBudgetSummary from /v1/usage/summary", () => {
    const view = normalizeBackgroundBudget({
      generatedAt: "2026-12-09T11:00:00.000Z",
      day: "2026-12-09",
      budget: {
        dailyTokens: 1_000_000,
        remainingTokens: 750_000,
        paused: false,
        resetsAt: "2026-12-10T00:00:00.000Z",
        thresholds: [0.5, 0.8, 0.9, 1],
        notifiedThresholds: [],
      },
      usage: {
        input: 150_000,
        output: 100_000,
        cacheWrite: 0,
        cacheRead: 50_000,
        counted: 250_000,
        cost: 0.42,
      },
      history: [],
      suggestion: {
        id: "background-budget-suggestion-2026-12-09",
        status: "pending",
        basedOnDays: 15,
        p95Tokens: 400_000,
        dailyTokens: 500_000,
        createdAt: "2026-12-09T00:05:00.000Z",
      },
    });

    expect(view).toEqual({
      day: "2026-12-09",
      dailyTokens: 1_000_000,
      thresholds: [0.5, 0.8, 0.9, 1],
      paused: false,
      resetsAt: "2026-12-10T00:00:00.000Z",
      usage: {
        counted: 250_000,
        remaining: 750_000,
        percentUsed: 25,
      },
      suggestion: {
        id: "background-budget-suggestion-2026-12-09",
        day: "2026-12-09T00:05:00.000Z",
        recommendedDailyTokens: 500_000,
      },
    });
  });

  it("reports 100% used and pausedNotice when daily budget is 0", () => {
    const view = normalizeBackgroundBudget({
      day: "2026-12-09",
      budget: {
        dailyTokens: 0,
        remainingTokens: 0,
        paused: true,
        pausedNotice: "Background tasks paused until 00:00 UTC.",
        thresholds: [0.5, 0.8, 0.9, 1],
      },
      usage: { counted: 0 },
    });

    expect(view).toEqual({
      day: "2026-12-09",
      dailyTokens: 0,
      thresholds: [0.5, 0.8, 0.9, 1],
      paused: true,
      pausedNotice: "Background tasks paused until 00:00 UTC.",
      usage: {
        counted: 0,
        remaining: 0,
        percentUsed: 100,
      },
    });
  });
});

describe("createAgentClient background budget routes", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("uses GET /v1/usage/summary and PUT /v1/usage/budget", async () => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url === "/v1/usage/summary" && method === "GET") {
          return new Response(
            JSON.stringify({
              day: "2026-12-09",
              budget: {
                dailyTokens: 1_000_000,
                remainingTokens: 900_000,
                paused: false,
                thresholds: [0.5, 0.8, 0.9, 1],
              },
              usage: { counted: 100_000 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url === "/v1/usage/budget" && method === "PUT") {
          return new Response(
            JSON.stringify({
              day: "2026-12-09",
              budget: {
                dailyTokens: 2_000_000,
                remainingTokens: 1_900_000,
                paused: false,
                thresholds: [0.5, 0.8, 0.9, 1],
              },
              usage: { counted: 100_000 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(JSON.stringify({ error: "Method not allowed" }), {
          status: 405,
        });
      }
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const client = createAgentClient("test-token");
    const loaded = await client.getBackgroundBudget();
    expect(loaded.dailyTokens).toBe(1_000_000);
    expect(loaded.usage).toEqual({
      counted: 100_000,
      remaining: 900_000,
      percentUsed: 10,
    });

    const updated = await client.setBackgroundBudget({
      dailyTokens: 2_000_000,
    });
    expect(updated.dailyTokens).toBe(2_000_000);
    expect(updated.usage).toEqual({
      counted: 100_000,
      remaining: 1_900_000,
      percentUsed: 5,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/v1/usage/summary");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/v1/usage/budget");
  });
});

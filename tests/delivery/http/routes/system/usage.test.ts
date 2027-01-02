import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createNotificationService } from "../../../../../src/agent/communication/notifications/service.ts";
import type { ContainerInfoProvider } from "../../../../../src/agent/capabilities/containers.ts";
import {
  BACKGROUND_BUDGET_SUGGESTION_AFTER_DAYS,
  createBackgroundBudgetService,
} from "../../../../../src/agent/observability/usage/budget.ts";
import { createThebeApp } from "../../../../../src/app/create.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";

const DAY = 86_400_000;
const START = Date.parse("2026-10-01T12:00:00Z");

function provider(): ContainerInfoProvider {
  return {
    listContainers: async () => [],
    inspectContainer: async () => {
      throw new Error("not used");
    },
    getContainerLogs: async () => "",
    getStatusSummary: async () => {
      throw new Error("not used");
    },
  };
}

async function setup() {
  const storeDir = await mkdtemp(join(tmpdir(), "thebe-usage-"));
  const budgetDir = join(storeDir, "usage");
  const seed = createBackgroundBudgetService({
    dir: budgetDir,
    now: () => new Date(START),
    startedAt: new Date(START).toISOString(),
    initialDailyTokens: 1_000,
  });
  for (
    let index = 0;
    index < BACKGROUND_BUDGET_SUGGESTION_AFTER_DAYS;
    index++
  ) {
    await seed.record({
      id: `seed-${index}`,
      at: new Date(START + index * DAY).toISOString(),
      input: (index + 1) * 10,
      output: 0,
      cacheWrite: 0,
    });
  }
  const now = START + BACKGROUND_BUDGET_SUGGESTION_AFTER_DAYS * DAY;
  const app = createThebeApp({
    runtime: createFakeRuntime().runtime,
    provider: provider(),
    agentStoreDir: storeDir,
    now: () => new Date(now),
  });
  return { app, now };
}

async function call(
  app: Awaited<ReturnType<typeof setup>>["app"],
  path: string,
  init?: RequestInit
) {
  const response = await app.handler.handle(
    new Request(`http://127.0.0.1:8787${path}`, init)
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, any>,
  };
}

describe("token usage reports", () => {
  const put = (body: unknown) => ({
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const pricePath = "/v1/usage/model-price";
  const budgetPath = "/v1/usage/cost-budget";
  const model = { providerId: "fake", modelId: "fake-1" };
  const rates = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 };

  it("prices future deltas, compares UTC periods and alerts once per level across app instances", async () => {
    const agentStoreDir = await mkdtemp(join(tmpdir(), "thebe-costs-"));
    let clock = START;
    const notifications = createNotificationService({});
    const notify = vi.spyOn(notifications, "notify");
    function start() {
      const fake = createFakeRuntime();
      const app = createThebeApp({
        provider: provider(),
        runtime: fake.runtime,
        notifications,
        agentStoreDir,
        now: () => new Date(clock),
      });
      async function run(cost = 0) {
        const { thebeSessionId, runtimeSessionId } =
          await app.agent.createSession({ model });
        fake.setUsage(runtimeSessionId, {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          cost: 0,
        });
        const off = app.agent.subscribeLog(thebeSessionId, (event) => {
          if (event.type === "turn_end") {
            fake.setUsage(runtimeSessionId, {
              input: 100_000,
              output: 100_000,
              cacheRead: 100_000,
              cacheWrite: 100_000,
              cost,
            });
          }
        });
        fake.queueTurns([{ kind: "text", text: "ok" }]);
        await app.agent.prompt("prompt", { thebeSessionId });
        off();
      }
      return { app, run };
    }
    const first = start();
    await first.run();
    expect(
      await call(
        first.app,
        budgetPath,
        put({ monthlyUsd: 2, warningPercent: 50 })
      )
    ).toMatchObject({ status: 200, body: { status: "ok", unpricedRuns: 1 } });
    expect(
      (await call(first.app, pricePath, put({ ...model, rates }))).status
    ).toBe(200);
    await first.run();
    const next = start();
    clock += DAY;
    await next.run(0.25);
    const { body } = await call(next.app, "/v1/usage/tokens?days=1");
    expect(body).toMatchObject({
      totals: { cost: 0.25, runs: 1 },
      providers: [{ providerId: "fake", cost: 0.25, total: 400_000 }],
      models: [{ ...model, cost: 0.25 }],
      previous: {
        from: "2026-10-01",
        to: "2026-10-01",
        totals: { cost: 1, unpricedRuns: 1, fallbackRuns: 1 },
      },
      costBudget: {
        monthlyUsd: 2,
        estimatedUsd: 1.25,
        status: "warning",
        unpricedRuns: 1,
      },
      modelPrices: [{ ...model, rates }],
    });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "model-cost-2026-10-warning",
        category: "budget",
      })
    );
    await next.run(0.75);
    await first.run();
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: "model-cost-2026-10-exceeded",
        priority: "critical",
      })
    );
    clock += 30 * DAY;
    await next.run();
    expect(notify).toHaveBeenCalledTimes(3);
    expect(notify).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "model-cost-2026-11-warning" })
    );
    expect(
      await call(
        first.app,
        budgetPath,
        put({ monthlyUsd: null, warningPercent: 80 })
      )
    ).toMatchObject({
      status: 200,
      body: { status: "disabled", estimatedUsd: 1 },
    });
    await call(
      first.app,
      pricePath,
      put({
        ...model,
        rates: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      })
    );
    clock += DAY;
    await next.run();
    const free = await call(next.app, "/v1/usage/tokens?days=1");
    expect(free.body.totals).toMatchObject({
      runs: 1,
      cost: 0,
      fallbackRuns: 1,
    });
    expect(free.body.totals.unpricedRuns).toBeUndefined();
    await call(first.app, pricePath, put({ ...model, rates: null }));
    await next.run();
    expect(
      (await call(next.app, "/v1/usage/tokens?days=1")).body
    ).toMatchObject({
      totals: { runs: 2, cost: 0, fallbackRuns: 1, unpricedRuns: 1 },
      modelPrices: [],
    });
    expect(
      (await call(next.app, "/v1/usage/tokens?days=183")).body.previous
    ).toBeUndefined();
  });

  it("rejects malformed rates, thresholds and unsupported cost setting methods", async () => {
    const { app } = await setup();
    for (const [path, invalid] of [
      [
        pricePath,
        [
          { ...model, rates: { ...rates, input: -1 } },
          { ...model, rates: {} },
          { ...model, providerId: " ", rates },
        ],
      ],
      [
        budgetPath,
        [
          { monthlyUsd: 0, warningPercent: 80 },
          { monthlyUsd: 5, warningPercent: 100 },
          { monthlyUsd: 5, warningPercent: 3.5 },
        ],
      ],
    ] as const) {
      expect((await call(app, path)).status).toBe(405);
      for (const body of invalid)
        expect((await call(app, path, put(body))).status).toBe(400);
    }
  });

  it("meters prompt deltas across days and processes without charging the autonomous budget", async () => {
    const agentStoreDir = await mkdtemp(join(tmpdir(), "thebe-token-report-"));
    let clock = START;
    const fake = createFakeRuntime();
    const options = {
      agentStoreDir,
      provider: provider(),
      runtime: fake.runtime,
      now: () => new Date(clock),
    };
    const app = createThebeApp(options);
    const reader = createThebeApp({
      ...options,
      runtime: createFakeRuntime().runtime,
    });
    const { thebeSessionId, runtimeSessionId } =
      await app.agent.createSession();
    const usage = {
      input: 100,
      output: 20,
      cacheRead: 300,
      cacheWrite: 0,
      cost: 1,
    };
    fake.setUsage(runtimeSessionId, usage);
    const unsubscribe = app.agent.subscribeLog(thebeSessionId, (event) => {
      if (event.type === "turn_end") {
        usage.input += 5;
        usage.output += 2;
        usage.cacheRead += 8;
        usage.cacheWrite += 1;
        usage.cost += 0.125;
        fake.setUsage(runtimeSessionId, usage);
      }
    });
    for (const day of [0, 2, 2]) {
      clock = START + day * DAY;
      fake.queueTurns([{ kind: "text", text: "private reply" }]);
      await app.agent.prompt("private prompt", { thebeSessionId });
    }
    unsubscribe();
    const { status, body } = await call(reader, "/v1/usage/tokens?days=3");
    expect(status).toBe(200);
    expect(body.totals).toEqual({
      input: 15,
      output: 6,
      cacheRead: 24,
      cacheWrite: 3,
      total: 48,
      cost: 0.375,
      runs: 3,
    });
    expect(body.history.map((row: { total: number }) => row.total)).toEqual([
      16, 0, 32,
    ]);
    expect(body.models).toMatchObject([{ runs: 3, total: 48 }]);
    expect(body.attribution.session).toMatchObject({
      rows: [
        { id: expect.stringMatching(/^session-[a-f0-9]{16}$/), ...body.totals },
      ],
      other: { runs: 0, total: 0, cost: 0 },
      truncated: false,
    });
    expect(body.attribution.task.other).toEqual(body.totals);
    expect(JSON.stringify(body)).not.toContain(thebeSessionId);
    expect(JSON.stringify(body)).not.toContain(runtimeSessionId);
    expect(JSON.stringify(body)).not.toContain("private");
    expect((await call(app, "/v1/usage/tokens?days=1")).body.totals.total).toBe(
      32
    );
    expect((await call(app, "/v1/usage/summary")).body.usage.counted).toBe(0);
  });

  it("attributes one worker to its parent, task and profile without leaking its prompt", async () => {
    const fake = createFakeRuntime();
    fake.queueTurns([{ kind: "text", text: "private result" }]);
    const app = createThebeApp({
      provider: provider(),
      runtime: {
        ...fake.runtime,
        async createSession(options) {
          const session = await fake.runtime.createSession(options);
          if (options.inMemory)
            session.usage = {
              cursor: () => 0,
              since: () => [
                {
                  ...model,
                  entryId: "private entry",
                  tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
                  cost: 0.125,
                },
              ],
            };
          return session;
        },
      },
    });
    const parent = await app.agent.createSession();
    const run = await app.agent.spawnSubagent({
      profileName: "diagnostics",
      taskPrompt: "private prompt",
      parentSessionId: parent.thebeSessionId,
    });
    expect((await app.agent.waitSubagent(run.runId)).status).toBe("completed");
    const { body } = await call(app, "/v1/usage/tokens?days=1");
    const measured = { total: 10, cost: 0.125, runs: 1 };
    expect(body.totals).toMatchObject(measured);
    expect(body.attribution).toMatchObject({
      session: {
        rows: [{ ...measured, id: expect.stringMatching(/^session-/) }],
      },
      task: { rows: [{ ...measured, id: expect.stringMatching(/^task-/) }] },
      expert: { rows: [{ ...measured, id: "diagnostics" }] },
      rule: { rows: [], other: measured },
    });
    expect(JSON.stringify(body)).not.toContain("private");
  });

  it("rejects writes and invalid windows, and returns empty days before the first run", async () => {
    const { app } = await setup();
    expect(
      (await call(app, "/v1/usage/tokens", { method: "POST" })).status
    ).toBe(405);
    for (const days of ["0", "366", "1.2", "x"]) {
      expect((await call(app, "/v1/usage/tokens?days=" + days)).status).toBe(
        400
      );
    }
    const { body } = await call(app, "/v1/usage/tokens");
    expect(body.history).toHaveLength(30);
    expect(body.models).toEqual([]);
    expect(body.totals.total).toBe(0);
  });
});

describe("background usage routes", () => {
  it("returns usage, estimated cost and a pending 15-day suggestion", async () => {
    const { app } = await setup();
    const result = await call(app, "/v1/usage/summary");
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({
      day: "2026-10-16",
      budget: {
        dailyTokens: 1_000,
        paused: false,
      },
      suggestion: {
        status: "pending",
        basedOnDays: 15,
        p95Tokens: 150,
        dailyTokens: 300,
      },
    });
    expect(result.body.history).toHaveLength(30);
    expect(result.body.history.at(-2)).toMatchObject({
      day: "2026-10-15",
      input: 150,
      counted: 150,
      cost: 0,
    });
  });

  it("sets a budget and accepts or ignores the suggestion", async () => {
    const { app } = await setup();
    const paused = await call(app, "/v1/usage/budget", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dailyTokens: 0 }),
    });
    expect(paused.status).toBe(200);
    expect(paused.body.budget).toMatchObject({
      dailyTokens: 0,
      paused: true,
    });

    const updatedThresholds = await call(app, "/v1/usage/budget", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dailyTokens: 2_000, thresholds: [0.5, 0.85] }),
    });
    expect(updatedThresholds.status).toBe(200);
    expect(updatedThresholds.body.budget).toMatchObject({
      dailyTokens: 2_000,
      thresholds: [0.5, 0.85],
    });

    const accepted = await call(app, "/v1/usage/budget/suggestion", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "accept" }),
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body.budget.dailyTokens).toBe(300);
    expect(accepted.body.suggestion.status).toBe("accepted");
  });

  it("sets, reports and clears weekly and monthly budgets", async () => {
    const { app } = await setup();
    const put = (body: unknown) =>
      call(app, "/v1/usage/budget", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    // The seed spent 10..150 tokens from 10-01 to 10-15; the clock is Friday 10-16.
    const updated = await put({ weeklyTokens: 10_000, monthlyTokens: 1_200 });
    expect(updated.status).toBe(200);
    expect(updated.body.budget).toMatchObject({
      dailyTokens: 1_000,
      weeklyTokens: 10_000,
      monthlyTokens: 1_200,
      remainingTokens: 0,
      paused: true,
      pausedPeriod: "month",
      resetsAt: "2026-11-01T00:00:00.000Z",
      periods: [
        { period: "day", limit: 1_000, used: 0, paused: false },
        { period: "week", limit: 10_000, used: 540, remaining: 9_460 },
        { period: "month", limit: 1_200, used: 1_200, paused: true },
      ],
    });

    const cleared = await put({ monthlyTokens: null });
    expect(cleared.body.budget).toMatchObject({
      weeklyTokens: 10_000,
      monthlyTokens: null,
      remainingTokens: 1_000,
      paused: false,
      periods: [
        {},
        {},
        { limit: null, used: 1_200, remaining: null, paused: false },
      ],
    });

    for (const invalid of [
      { weeklyTokens: -1 },
      { weeklyTokens: 1.5 },
      { monthlyTokens: "100" },
      { monthlyTokens: Number.MAX_SAFE_INTEGER + 1 },
      { dailyTokens: null },
      {},
    ]) {
      expect((await put(invalid)).status).toBe(400);
    }
  });

  it("validates writes and does not allow reads to resolve a suggestion", async () => {
    const { app } = await setup();
    expect(
      await call(app, "/v1/usage/budget", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dailyTokens: -1 }),
      })
    ).toMatchObject({
      status: 400,
    });
    expect(
      await call(app, "/v1/usage/budget", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ thresholds: "not-an-array" }),
      })
    ).toMatchObject({
      status: 400,
    });
    expect(
      await call(app, "/v1/usage/budget", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ thresholds: [1.5] }),
      })
    ).toMatchObject({
      status: 400,
    });
    expect(
      await call(app, "/v1/usage/budget/suggestion", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "maybe" }),
      })
    ).toMatchObject({
      status: 400,
    });
    expect(await call(app, "/v1/usage/budget/suggestion")).toMatchObject({
      status: 405,
    });
  });
});

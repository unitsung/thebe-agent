import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { createTokenUsage } from "../../../../src/agent/observability/usage/tokens.ts";
import { createFakeRuntime } from "../../../support/runtime/index.ts";

const now = () => new Date("2026-12-30T13:30:00Z");

it("counts fractional dollars at both thresholds despite notification failures", async () => {
  const alerts = vi.fn(async () => {
    throw new Error("offline");
  });
  const meter = createTokenUsage(undefined, now, alerts);
  meter.setCostBudget({ monthlyUsd: 1, warningPercent: 80 });
  const fake = createFakeRuntime();
  const session = await fake.runtime.createSession({ customTools: [] });
  fake.setUsage(session.runtimeSessionId, {
    input: 100,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    cost: 0.1,
  });
  for (let n = 1; n <= 10; n++) {
    await meter.record(session);
    expect(meter.report(1).costBudget.status).toBe(
      n === 10 ? "exceeded" : n >= 8 ? "warning" : "ok"
    );
  }
  expect(alerts).toHaveBeenCalledTimes(2);
  expect(meter.report(1).costBudget.estimatedUsd).toBe(1);
});

it("recovers one interrupted budget notice across two restarted writers and cancels obsolete alerts", async () => {
  const store = mkdtempSync(join(tmpdir(), "thebe-cost-recovery-"));
  const runtime = createFakeRuntime();
  const session = await runtime.runtime.createSession({ customTools: [] });
  runtime.setUsage(session.runtimeSessionId, {
    input: 100,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    cost: 1,
  });
  vi.useFakeTimers();
  vi.setSystemTime(now());
  const clock = () => new Date();
  const send = vi.fn(async () => {});
  const first = createTokenUsage(store, clock, async () => {
    throw new Error("interrupted before enqueue");
  });
  const a = createTokenUsage(store, clock, send);
  const b = createTokenUsage(store, clock, send);
  try {
    first.setCostBudget({ monthlyUsd: 2, warningPercent: 50 });
    await first.record(session);
    a.start();
    b.start();
    await vi.advanceTimersByTimeAsync(59999);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "model-cost-2026-12-warning" })
    );
    await Promise.all([a.stop(), b.stop()]);
    a.start();
    b.start();
    await vi.advanceTimersByTimeAsync(120000);
    expect(send).toHaveBeenCalledTimes(1);
    await first.record(session);
    await a.stop();
    a.start();
    await vi.advanceTimersByTimeAsync(1000);
    b.setCostBudget({ monthlyUsd: null, warningPercent: 50 });
    await vi.advanceTimersByTimeAsync(60000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(a.report(1).totals.cost).toBe(2);
  } finally {
    await Promise.all([a.stop(), b.stop()]);
    vi.useRealTimers();
    rmSync(store, { recursive: true, force: true });
  }
});

it("keeps old writers compatible, counts uncertain historical coverage and isolates same-name models", async () => {
  const store = mkdtempSync(join(tmpdir(), "thebe-costs-"));
  try {
    const meter = createTokenUsage(store, now);
    const model = { providerId: "first", modelId: "same" };
    meter.setModelPrice({
      ...model,
      rates: { input: 2, output: 1, cacheRead: 0, cacheWrite: 0 },
    });
    const db = new DatabaseSync(join(store, "usage", "tokens.sqlite"));
    try {
      db.exec(
        "INSERT INTO usage VALUES('2026-12-30','first','same',2,20,10,0,0,0.75)"
      );
    } finally {
      db.close();
    }
    const fake = createFakeRuntime();
    for (const providerId of ["first", "second"]) {
      const session = await fake.runtime.createSession({
        customTools: [],
        model: { ...model, providerId },
      });
      fake.setUsage(session.runtimeSessionId, {
        input: 500_000,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        cost: 0,
      });
      await meter.record(session);
    }
    const report = meter.report(1);
    expect(report.providers).toMatchObject([
      {
        providerId: "first",
        cost: 1.75,
        runs: 3,
        unpricedRuns: 2,
        fallbackRuns: 1,
      },
      { providerId: "second", cost: 0, runs: 1, unpricedRuns: 1 },
    ]);
    expect(report.totals).toMatchObject({
      cost: 1.75,
      runs: 4,
      unpricedRuns: 3,
      fallbackRuns: 1,
    });
  } finally {
    rmSync(store, { recursive: true, force: true });
  }
});

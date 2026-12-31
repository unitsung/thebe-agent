import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { AgentSession, SessionManager } from "@earendil-works/pi-coding-agent";
import { expect, it, vi } from "vitest";
import { createTokenUsage } from "../../../../src/agent/observability/usage/tokens.ts";
import type { PiSession } from "../../../../src/adapters/pi/session/pi-tools.ts";
import { wrapSession } from "../../../../src/adapters/pi/session/wrap-session.ts";

const now = () => new Date("2026-12-30T13:30:00Z");
const usage = (input: number, cost: number) => ({
  input,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: input,
  cost: { input: cost, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
});

function wrap(manager: SessionManager) {
  const session = {
    sessionId: manager.getSessionId(),
    sessionManager: manager,
    messages: [],
    model: { provider: "B", id: "second" },
    subscribe: () => () => {},
    getContextUsage: () => ({ tokens: 10, contextWindow: 64000, percent: 0.1 }),
    getSessionStats: AgentSession.prototype.getSessionStats,
  };
  return wrapSession(
    session as unknown as PiSession,
    { customTools: [] },
    undefined,
    () => undefined
  );
}

it("charges only new usage to its originating model once across writers and forks", async () => {
  const dir = mkdtempSync(join(tmpdir(), "thebe-pi-usage-"));
  try {
    const alert = vi.fn();
    const meter = createTokenUsage(dir, now, alert);
    meter.setCostBudget({ monthlyUsd: 0.2, warningPercent: 50 });
    const manager = SessionManager.inMemory();
    const session = wrap(manager);
    manager.appendUsage("past", "A", "first", usage(100, 1));
    const before = await meter.baseline(session);
    manager.appendUsage("warm", "A", "first", usage(10, 0.1));
    manager.appendUsage("warm", "B", "second", usage(10, 0.1));
    await meter.record(session, before);
    expect(meter.report(1).models).toMatchObject([
      { providerId: "A", modelId: "first", input: 10, cost: 0.1 },
      { providerId: "B", modelId: "second", input: 10, cost: 0.1 },
    ]);
    const restarted = createTokenUsage(dir, now, alert);
    await restarted.record(session, before);
    expect(restarted.report(1).totals).toMatchObject({ input: 20, cost: 0.2 });
    expect(alert).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ priority: "critical" })
    );
    const childManager = SessionManager.inMemory(
      process.cwd(),
      undefined,
      manager.getEntries()
    );
    const child = wrap(childManager);
    childManager.appendUsage("warm", "A", "first", usage(5, 0.05));
    await restarted.record(child);
    await restarted.record(child);
    expect(meter.report(1).totals).toMatchObject({ input: 25, cost: 0.25 });
    expect(
      readFileSync(join(dir, "usage", "tokens.sqlite")).includes(
        session.runtimeSessionId
      )
    ).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("applies fallback prices only to missing amounts and keeps untagged usage separate", async () => {
  const meter = createTokenUsage(undefined, now);
  meter.setModelPrice({
    providerId: "A",
    modelId: "first",
    rates: { input: 10000, output: 0, cacheRead: 0, cacheWrite: 0 },
  });
  const manager = SessionManager.inMemory();
  const session = wrap(manager);
  const first = manager.appendMessage({
    ...fauxAssistantMessage("reply"),
    provider: "A",
    model: "first",
    usage: usage(30, 0.15),
  });
  manager.appendUsage("warm", "A", "first", usage(10, 0));
  manager.appendMessage({
    role: "toolResult",
    toolCallId: "id",
    toolName: "tool",
    content: [],
    isError: false,
    timestamp: Date.now(),
    usage: usage(2, 0),
  });
  manager.appendCompaction(
    "summary",
    first,
    42,
    undefined,
    false,
    usage(3, 0.05)
  );
  manager.branchWithSummary(first, "branch", undefined, false, usage(4, 0.05));
  await meter.record(session);
  expect(meter.report(1).models).toMatchObject([
    {
      providerId: "A",
      modelId: "first",
      runs: 1,
      input: 40,
      cost: 0.25,
      fallbackRuns: 1,
    },
    {
      providerId: "unknown",
      modelId: "unknown",
      input: 9,
      cost: 0.1,
      unpricedRuns: 1,
    },
  ]);
});

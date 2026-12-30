import { afterEach, describe, expect, it, vi } from "vitest";
import { createEvalClassifier } from "../../../../src/agent/events/eval/classifier.ts";
import { createPolicyStore } from "../../../../src/agent/events/eval/policy-store.ts";
import { createDecisionStore } from "../../../../src/agent/events/eval/decision-store.ts";
import { createEvalService } from "../../../../src/agent/events/eval/service.ts";
import type { Trigger } from "../../../../src/agent/events/sources/types.ts";
import type { AgentRuntime } from "../../../../src/agent/runtime/interface.ts";

const now = () => new Date("2026-12-30T00:00:00Z");
const model = { providerId: "typesafe", modelId: "jev-latest" };
function event(n: number): Trigger {
  return {
    id: String(n).padStart(32, "0"),
    source: "download-completed",
    kind: "download.completed",
    at: now().toISOString(),
    threads: ["resource:download:private-" + n],
    resource: { kind: "download", id: "private" },
    channel: {
      source: "test",
      thread: "private",
      address: { secret: "private" },
    },
    actor: { source: "test", id: "private" },
    payload: { name: "private", hash: "private", contentPath: "private" },
  };
}
async function setup(classify?: AgentRuntime["classify"]) {
  const decisions = createDecisionStore({});
  const policy = createPolicyStore({ now });
  const { rules } = await policy.set({
    rules: ["Review completed downloads", "Review broken disks"],
    acceptMode: "auto",
    classifier: model,
  });
  const budget = {
    exhausted: vi.fn(async () => false),
    record: vi.fn(async () => true),
  };
  const recordEntries = vi.fn(async () => {});
  const classifier = createEvalClassifier({
    runtime: { classify },
    decisions,
    policy,
    budget,
    recordEntries,
  });
  const accept = vi.fn(async () => ({ ticketId: "ticket-1" }));
  const service = createEvalService({
    policy,
    decisions,
    now,
    sources: "download-completed",
    accept,
    observeDecision: classifier.observe,
    assess: async () =>
      JSON.stringify({
        decision: "accept",
        matched: [rules[0]!.id],
        intent: "Review downloads",
        reason: "Finished",
      }),
  });
  async function run(n = 1) {
    service.enqueue([event(n)]);
    await service.idle();
  }
  async function read(n = 1) {
    await classifier.idle();
    const rows = await decisions.withComparisons(
      await decisions.list({ thread: event(n).threads[0] })
    );
    return rows[0]!;
  }
  return {
    classifier,
    policy,
    run,
    read,
    rules,
    budget,
    accept,
    recordEntries,
  };
}

afterEach(() => vi.useRealTimers());
describe("Eval classifier comparisons", () => {
  it("uses chat only when requested and keeps its booleans separate from native probabilities", async () => {
    const classify = vi.fn<NonNullable<AgentRuntime["classify"]>>(async () => ({
      matches: { rule_0: true, rule_1: false },
    }));
    const s = await setup(classify);
    await s.policy.set({
      classifier: { providerId: "local", modelId: "general", mode: "chat" },
    });
    await s.run();
    expect(classify.mock.calls[0]![0]).toMatchObject({
      providerId: "local",
      modelId: "general",
      mode: "chat",
    });
    const result = (await s.read()).classifierComparison;
    expect(result).toMatchObject({
      status: "agree",
      mode: "chat",
      rules: [{ classified: true }, { classified: false }],
    });
    expect(result).not.toHaveProperty("threshold");
    expect(result).not.toHaveProperty("rules.0.probability");
    await s.policy.set({ classifier: model });
    await s.run(2);
    expect((await s.read(2)).classifierComparison?.status).toBe("unavailable");
  });
  it("compares each rule even when both models propose work, with only allowlisted event data", async () => {
    const classify = vi.fn<NonNullable<AgentRuntime["classify"]>>(async () => ({
      probabilities: { rule_0: 0.3, rule_1: 0.9 },
    }));
    const s = await setup(classify);
    await s.run();
    expect(await s.read()).toMatchObject({
      ticketId: "ticket-1",
      matchedRuleIds: [s.rules[0]!.id],
      classifierComparison: {
        status: "disagree",
        rules: [
          { ruleId: s.rules[0]!.id, assessed: true, classified: false },
          { ruleId: s.rules[1]!.id, assessed: false, classified: true },
        ],
      },
    });
    const [input] = classify.mock.calls[0]!;
    expect(input.state).toEqual({
      events: [
        {
          source: "download-completed",
          kind: "download.completed",
          at: now().toISOString(),
        },
      ],
    });
    expect(JSON.stringify(input)).not.toContain("private");
    expect(input.questions.rule_0).toContain(s.rules[0]!.text);
    await s.run();
    expect(classify).toHaveBeenCalledTimes(1);
    expect(s.accept).toHaveBeenCalledTimes(1);
  });
  it("skips gates, disabled settings and exhausted budgets", async () => {
    const classify = vi.fn(async () => ({}));
    const s = await setup(classify);
    await s.policy.set({ acceptMode: "off" });
    await s.run();
    expect((await s.read()).classifierComparison).toBeUndefined();
    await s.policy.set({ acceptMode: "observe", classifier: null });
    await s.run(2);
    expect((await s.read(2)).classifierComparison).toBeUndefined();
    await s.policy.set({ classifier: model });
    s.budget.exhausted.mockResolvedValue(true);
    await s.run(3);
    expect((await s.read(3)).classifierComparison).toMatchObject({
      reason: "daily_budget",
    });
    expect(classify).not.toHaveBeenCalled();
  });
  it.each([
    undefined,
    async () => {
      throw Error("private");
    },
    async () => ({ probabilities: { rule_0: 1 } }),
    async () => ({ probabilities: { rule_0: 2, rule_1: 0 } }),
  ])("keeps the accepted ticket on classifier failure %#", async (classify) => {
    const s = await setup(classify);
    await s.run();
    const decision = await s.read();
    expect(decision).toMatchObject({
      outcome: "accept",
      ticketId: "ticket-1",
      classifierComparison: { status: "unavailable" },
    });
    expect(JSON.stringify(decision.classifierComparison)).not.toContain(
      "private"
    );
  });
  it("bounds a stalled provider without blocking a second assessment", async () => {
    vi.useFakeTimers();
    const classify = vi.fn<NonNullable<AgentRuntime["classify"]>>(
      async () => new Promise(() => {})
    );
    const s = await setup(classify);
    await s.run();
    await s.run(2);
    expect(s.accept).toHaveBeenCalledTimes(2);
    expect(classify).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(classify.mock.calls[0]![0].signal.aborted).toBe(true);
    expect((await s.read()).classifierComparison).toMatchObject({
      reason: "timeout",
    });
    expect((await s.read(2)).classifierComparison).toMatchObject({
      reason: "busy",
    });
  });
  it("charges both ledgers once when the provider reports usage on abort", async () => {
    const tokens = { input: 11, output: 2, cacheRead: 0, cacheWrite: 0 };
    const usage = { ...tokens, cost: 0.01 };
    const s = await setup(
      ({ signal }) =>
        new Promise((resolve) => {
          signal.addEventListener("abort", () => resolve({ usage }), {
            once: true,
          });
        })
    );
    await s.run();
    s.classifier.cancel();
    const decision = await s.read();
    expect(decision.classifierComparison).toMatchObject({
      reason: "cancelled",
    });
    expect(s.recordEntries).toHaveBeenCalledExactlyOnceWith("eval-classifier", [
      { ...model, entryId: decision.id, tokens, cost: usage.cost },
    ]);
    expect(s.budget.record).toHaveBeenCalledExactlyOnceWith({
      ...usage,
      id: "classifier:" + decision.id,
    });
  });
  it("aborts on cancellation and allows later comparisons", async () => {
    const classify = vi
      .fn<NonNullable<AgentRuntime["classify"]>>(async () => ({
        probabilities: { rule_0: 0.5, rule_1: 0.1 },
      }))
      .mockImplementationOnce(async () => new Promise(() => {}));
    const s = await setup(classify);
    await s.run();
    s.classifier.cancel();
    expect((await s.read()).classifierComparison).toMatchObject({
      reason: "cancelled",
    });
    await s.run(2);
    expect((await s.read(2)).classifierComparison).toMatchObject({
      status: "agree",
    });
  });
});

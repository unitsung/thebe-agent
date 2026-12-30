import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { createDecisionStore } from "../../../../src/agent/events/eval/decision-store.ts";
import type {
  ClassifierComparison,
  Decision,
} from "../../../../src/agent/events/eval/types.ts";

async function directory() {
  const dir = await mkdtemp(join(tmpdir(), "thebe-comparisons-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function decision(n: number): Decision {
  const at = new Date(n * 1000).toISOString();
  return {
    id: n.toString(16).padStart(32, "0"),
    evalId: `eval-${n}`,
    thread: "container:media",
    triggerIds: [`trigger-${n}`],
    at,
    outcome: "ignore",
    matchedRuleIds: [],
    reason: "unrelated",
    policyVersion: "v1",
    decidedAt: at,
  };
}

const comparison: ClassifierComparison = {
  providerId: "typesafe",
  modelId: "jev-latest",
  elapsedMs: 10,
  status: "disagree",
  threshold: 0.5,
  rules: [
    { ruleId: "media", probability: 0.8, assessed: false, classified: true },
  ],
};

describe("classifier comparison storage", () => {
  it("restores boolean comparisons without adding a probability", async () => {
    const dir = await directory();
    const store = createDecisionStore({ dir });
    const decisionRow = await store.add(decision(1));
    const result: ClassifierComparison = {
      providerId: "local",
      modelId: "chat",
      mode: "chat",
      elapsedMs: 12,
      status: "agree",
      rules: [{ ruleId: "media", assessed: false, classified: false }],
    };
    await store.saveComparison(decisionRow.id, result);
    const reopened = createDecisionStore({ dir });
    expect(
      (await reopened.withComparisons(await reopened.list()))[0]
        ?.classifierComparison
    ).toEqual(result);
  });
  it("only enriches product reads and preserves the original Decision across restart", async () => {
    const dir = await directory();
    const store = createDecisionStore({ dir });
    const row = await store.add(decision(1));
    const path = join(dir, `${row.id}.json`);
    const original = await readFile(path, "utf8");
    await expect(store.withComparisons([row])).resolves.toEqual([row]);
    await store.saveComparison(row.id, comparison);
    expect(await readFile(path, "utf8")).toBe(original);
    const reopened = createDecisionStore({ dir });
    for (const current of [store, reopened]) {
      const projected = { ...row, candidate: false };
      expect(await current.withComparisons([projected])).toEqual([
        { ...projected, classifierComparison: comparison },
      ]);
      expect(projected.classifierComparison).toBeUndefined();
      expect(await current.get(row.id)).toEqual(decision(1));
      expect(await current.list()).toEqual([decision(1)]);
    }
  });

  it("joins unavailable results in memory without altering the decision outcome", async () => {
    const store = createDecisionStore({});
    const row = await store.add(decision(1));
    const unavailable: ClassifierComparison = {
      providerId: "typesafe",
      modelId: "jev-latest",
      status: "unavailable",
      elapsedMs: 10,
      reason: "timeout",
    };
    await store.saveComparison(row.id, unavailable);
    expect(await store.withComparisons([row])).toEqual([
      { ...decision(1), classifierComparison: unavailable },
    ]);
    expect(row).toEqual(decision(1));
  });

  it("waits for retained decisions when a comparison arrives during recovery", async () => {
    const dir = await directory();
    const row = await createDecisionStore({ dir }).add(decision(1));
    const reopened = createDecisionStore({ dir });
    const [rows] = await Promise.all([
      reopened.list(),
      reopened.saveComparison(row.id, comparison),
    ]);
    expect(await reopened.withComparisons(rows)).toEqual([
      { ...row, classifierComparison: comparison },
    ]);
  });

  it("prunes side files and ignores late results for removed or unknown IDs", async () => {
    const dir = await directory();
    const store = createDecisionStore({ dir, maxItems: 1 });
    const first = await store.add(decision(1));
    await store.saveComparison(first.id, comparison);
    const next = await store.add(decision(2));
    await Promise.all([
      store.saveComparison(next.id, comparison),
      store.add(decision(3)),
    ]);
    for (const id of [first.id, next.id, decision(4).id, "../bad"]) {
      await store.saveComparison(id, comparison);
    }
    expect(await readdir(join(dir, "comparisons"))).toEqual([]);
    expect(await store.withComparisons([first, next])).toEqual([first, next]);
    const reopened = createDecisionStore({ dir });
    expect(await reopened.withComparisons(await reopened.list())).toEqual([
      decision(3),
    ]);
  });

  it("ignores missing and corrupt comparisons without hiding decisions", async () => {
    const dir = await directory();
    const store = createDecisionStore({ dir });
    const rows = [decision(1), decision(2), decision(3), decision(4)];
    for (const row of rows) await store.add(row);
    await store.saveComparison(decision(4).id, comparison);
    await writeFile(join(dir, "comparisons", `${decision(1).id}.json`), "{");
    await writeFile(
      join(dir, "comparisons", `${decision(2).id}.json`),
      JSON.stringify({ ...comparison, rules: null })
    );
    const reopened = createDecisionStore({ dir });
    expect(await reopened.withComparisons(rows)).toEqual([
      decision(1),
      decision(2),
      decision(3),
      { ...decision(4), classifierComparison: comparison },
    ]);
  });
});

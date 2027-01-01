import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { createTokenUsage } from "../../../../src/agent/observability/usage/tokens.ts";

const now = () => new Date("2026-11-30T23:59:59Z");
const model = { providerId: "test", modelId: "test-1" };
const tokens = { input: 100_000, output: 100_000, cacheRead: 1, cacheWrite: 2 };
const entry = (entryId: string, cost = 0) => ({
  ...model,
  tokens,
  entryId,
  cost,
});
const origin = {
  sessionId: "7ee36241-653e-4339-934d-d915d0726421",
  workerId: "043bb06e-7a31-4be5-91fb-35933d45c427",
  expert: "ticket-worker",
};

it("uses the linked Ticket and only its sole matched rule with the same deduplication and pricing as the ledger", async () => {
  const id = "ab".repeat(16);
  const matchedRuleIds = ["abcdef123456"];
  const meter = createTokenUsage(undefined, now, undefined, async (session) =>
    session === origin.sessionId
      ? { id, mandate: { matchedRuleIds } }
      : undefined
  );
  const mixed = [entry("paid", 0.25), entry("no-price")];
  await meter.recordEntries("scope", mixed, origin);
  meter.setModelPrice({
    ...model,
    rates: { input: 1, output: 4, cacheRead: 0, cacheWrite: 0 },
  });
  await meter.recordEntries("scope", mixed, origin);
  matchedRuleIds.push("ffffffffffff");
  await meter.recordEntries("scope", [entry("third")], origin);
  await meter.recordEntries("scope", [entry("unknown", 0.125)]);
  const { attribution, totals } = meter.report(1);
  const linked = {
    runs: 2,
    unpricedRuns: 1,
    fallbackRuns: 1,
    total: 600_009,
    cost: 0.75,
  };
  expect(totals).toMatchObject({
    ...linked,
    runs: 3,
    total: 800_012,
    cost: 0.875,
  });
  expect(attribution).toMatchObject({
    session: { rows: [{ id: expect.stringMatching(/^session-/), ...linked }] },
    expert: { rows: [{ id: origin.expert, ...linked }] },
    task: {
      rows: [{ id: expect.stringMatching(/^task-/), ...linked }],
      other: { runs: 1, cost: 0.125 },
    },
    rule: {
      rows: [
        {
          id: expect.stringMatching(/^rule-/),
          runs: 1,
          unpricedRuns: 1,
          cost: 0.25,
          total: 400_006,
        },
      ],
      other: { runs: 2, fallbackRuns: 1, total: 400_006, cost: 0.625 },
    },
  });
  expect(attribution!.rule.other).not.toHaveProperty("unpricedRuns");
  for (const original of [origin.sessionId, id, matchedRuleIds[0]!])
    expect(JSON.stringify(attribution)).not.toContain(original);
});

it("keeps custom labels and runtime IDs out of both SQLite and the report even if Ticket lookup fails", async () => {
  const dir = mkdtempSync(join(tmpdir(), "thebe-attribution-"));
  try {
    const meter = createTokenUsage(dir, now, undefined, async () => {
      throw new Error("offline");
    });
    const custom = {
      sessionId: "private session",
      expert: "private-expert",
      workerId: "private worker",
    };
    await meter.recordEntries(
      "private scope",
      [entry("private entry")],
      custom
    );
    const report = createTokenUsage(dir, now).report();
    expect(report.attribution).toMatchObject({
      session: {
        rows: [{ id: expect.stringMatching(/^session-[a-f0-9]{16}$/) }],
      },
      expert: {
        rows: [{ id: expect.stringMatching(/^expert-[a-f0-9]{16}$/) }],
      },
      task: { rows: [{ id: expect.stringMatching(/^task-[a-f0-9]{16}$/) }] },
      rule: { rows: [], other: { runs: 1, unpricedRuns: 1 } },
    });
    expect(JSON.stringify(report)).not.toContain("private");
    await meter.recordEntries("scope", [entry("a")], origin);
    await meter.recordEntries("scope", [entry("b")], {
      sessionId: "thebe-main",
    });
    const db = readFileSync(join(dir, "usage", "tokens.sqlite"));
    for (const original of ["private", ...Object.values(origin), "thebe-main"])
      expect(db.includes(original)).toBe(false);
    const updated = createTokenUsage(dir, now).report();
    expect(updated.attribution!.session.rows.map((row) => row.id)).toContain(
      "thebe-main"
    );
    expect(updated.attribution!.session.rows.map((row) => row.id)).toContain(
      report.attribution!.session.rows[0]!.id
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("bounds daily cardinality and top results, reconciles overflow and excludes the previous UTC period", async () => {
  let clock = now();
  const meter = createTokenUsage(undefined, () => clock);
  await meter.recordEntries("previous", [entry("p", 20)], origin);
  clock = new Date(clock.getTime() + 1000);
  for (let n = 0; n < 1025; n++) {
    await meter.recordEntries("s", [entry(String(n), n === 1024 ? 100 : 1)], {
      sessionId: "thebe-chat-" + n.toString(16).padStart(32, "0"),
    });
  }
  const first = "thebe-chat-" + "0".repeat(32);
  await meter.recordEntries("s", [entry("again", 3)], { sessionId: first });
  const { attribution, totals, previous } = meter.report(1);
  const { rows, other, truncated } = attribution!.session;
  expect(previous!.totals.cost).toBe(20);
  expect(rows).toHaveLength(50);
  expect(truncated).toBe(true);
  expect(rows[0]).toMatchObject({
    id: expect.stringMatching(/^session-/),
    runs: 2,
    cost: 4,
  });
  expect(other).toMatchObject({ runs: 975, cost: 1074 });
  for (const key of ["cost", "runs", "total"] as const)
    expect(rows.reduce((sum, row) => sum + row[key], other[key])).toBe(
      totals[key]
    );
});

it("leaves pre-upgrade totals in other and prunes expired attribution on the next write", async () => {
  const dir = mkdtempSync(join(tmpdir(), "thebe-legacy-usage-"));
  const file = join(dir, "usage", "tokens.sqlite");
  let clock = now();
  try {
    const meter = createTokenUsage(dir, () => clock);
    await meter.recordEntries("legacy", [entry("legacy")]);
    const db = new DatabaseSync(file);
    try {
      db.exec("DROP TABLE usage_attribution");
      const legacy = meter.report(1);
      expect(legacy.attribution!.session.other).toEqual(legacy.totals);
      await meter.recordEntries("s", [entry("today")], origin);
      clock = new Date(clock.getTime() + 365 * 86_400_000);
      await meter.recordEntries("s", [entry("new")]);
      expect(
        db.prepare("SELECT count(*) AS n FROM usage_attribution").get()?.n
      ).toBe(0);
      expect(meter.report(365).totals.runs).toBe(1);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  RuntimeModelRef,
  RuntimeSession,
  RuntimeUsageEntry,
  ThebeSessionStats,
} from "../../runtime/interface.ts";
import { httpError } from "../../types.ts";
import type { TokenTotals, TokenUsageReport } from "./types.ts";

const empty = (): TokenTotals => ({
  runs: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  total: 0,
  cost: 0,
});

function add(target: TokenTotals, row: TokenTotals) {
  target.runs += row.runs;
  sumTokens(target, row);
  target.total += row.input + row.output + row.cacheRead + row.cacheWrite;
  target.cost += row.cost;
  if (row.unpricedRuns)
    target.unpricedRuns = (target.unpricedRuns ?? 0) + row.unpricedRuns;
}

function delta(value: number, before = 0) {
  const change = value - before;
  return Number.isSafeInteger(change) && change > 0 ? change : 0;
}

type Baseline = { cursor: number } | Pick<ThebeSessionStats, "tokens" | "cost">;
type Usage = Omit<RuntimeUsageEntry, "entryId">;

async function readUsage(
  session: RuntimeSession,
  before?: Baseline
): Promise<(Usage | RuntimeUsageEntry)[]> {
  if (session.usage)
    return session.usage.since(
      before && "cursor" in before ? before.cursor : undefined
    );
  if (before && "cursor" in before) return [];
  const { sessionStats: after } = await session.getContextUsage();
  if (!after) return [];
  const input = delta(after.tokens.input, before?.tokens.input);
  const output = delta(after.tokens.output, before?.tokens.output);
  const cacheRead = delta(after.tokens.cacheRead, before?.tokens.cacheRead);
  const cacheWrite = delta(after.tokens.cacheWrite, before?.tokens.cacheWrite);
  if (!(input + output + cacheRead + cacheWrite)) return [];
  const model = session.currentModel?.();
  return [
    {
      providerId: model?.providerId ?? "unknown",
      modelId: model?.modelId ?? "unknown",
      tokens: { input, output, cacheRead, cacheWrite },
      cost: after.cost - (before?.cost ?? 0),
    },
  ];
}

function sumTokens(target: Usage["tokens"], tokens: Usage["tokens"]) {
  target.input += tokens.input;
  target.output += tokens.output;
  target.cacheRead += tokens.cacheRead;
  target.cacheWrite += tokens.cacheWrite;
}

function groupUsage(
  db: DatabaseSync,
  day: string,
  sessionId: string,
  entries: (Usage | RuntimeUsageEntry)[]
) {
  const groups = new Map<string, Usage & { unpriced?: Usage["tokens"] }>();
  const claim = db.prepare(
    "INSERT INTO metered_entries VALUES (?, ?) ON CONFLICT DO NOTHING"
  );
  for (const entry of entries) {
    if ("entryId" in entry) {
      const digest = createHash("sha256")
        .update(JSON.stringify([sessionId, entry.entryId]))
        .digest();
      if (!claim.run(digest, day).changes) continue;
    }
    const { providerId, modelId, tokens, cost } = entry;
    const key = JSON.stringify([providerId, modelId]);
    let group = groups.get(key);
    if (!group) {
      group = { providerId, modelId, tokens: empty(), cost: 0 };
      groups.set(key, group);
    }
    sumTokens(group.tokens, tokens);
    if (Number.isFinite(cost) && cost > 0) group.cost += cost;
    else sumTokens((group.unpriced ??= empty()), tokens);
  }
  return groups;
}

// The server, terminal and short-lived ACP processes can write to the same store.
export function createTokenUsage(
  storeDir: string | undefined,
  now: () => Date
) {
  const dir = storeDir && join(storeDir, "usage");
  let memory: DatabaseSync | undefined;
  function withDatabase<T>(fn: (db: DatabaseSync) => T, write = false) {
    if (dir) mkdirSync(dir, { recursive: true, mode: 0o700 });
    const db = dir
      ? new DatabaseSync(join(dir, "tokens.sqlite"), { timeout: 500 })
      : (memory ??= new DatabaseSync(":memory:"));
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS usage (
        day TEXT, providerId TEXT, modelId TEXT,
        runs INTEGER, input INTEGER, output INTEGER, cacheRead INTEGER, cacheWrite INTEGER, cost REAL,
        PRIMARY KEY(day, providerId, modelId)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS metered_entries (
        digest BLOB PRIMARY KEY, day TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS metered_day ON metered_entries(day)`);
      db.exec(`CREATE TABLE IF NOT EXISTS usage_coverage (
      day TEXT, providerId TEXT, modelId TEXT, pricedRuns INTEGER, fallbackRuns INTEGER,
      PRIMARY KEY(day, providerId, modelId)
      ) STRICT`);
      db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
      try {
        const result = fn(db);
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    } finally {
      if (dir) db.close();
    }
  }

  async function baseline(
    session: RuntimeSession
  ): Promise<Baseline | undefined> {
    try {
      if (session.usage) return { cursor: session.usage.cursor() };
      const { sessionStats } = await session.getContextUsage();
      if (sessionStats)
        return { tokens: { ...sessionStats.tokens }, cost: sessionStats.cost };
    } catch {
      // A missing baseline cannot safely distinguish existing history from this run.
    }
    return undefined;
  }

  async function record(session: RuntimeSession, before?: Baseline) {
    try {
      await recordEntries(
        session.runtimeSessionId,
        await readUsage(session, before)
      );
    } catch {
      // A runtime may no longer have session statistics after an interruption.
    }
  }

  async function recordEntries(
    scope: string,
    entries: (Usage | RuntimeUsageEntry)[]
  ) {
    try {
      if (!entries.length) return;
      const at = now().toISOString();
      const day = at.slice(0, 10);
      withDatabase((db) => {
        const groups = groupUsage(db, day, scope, entries);
        if (!groups.size) return;
        const save =
          db.prepare(`INSERT INTO usage VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)
          ON CONFLICT(day,providerId,modelId) DO UPDATE SET
          runs=runs+1, input=input+excluded.input, output=output+excluded.output,
          cacheRead=cacheRead+excluded.cacheRead, cacheWrite=cacheWrite+excluded.cacheWrite,
          cost=cost+excluded.cost`);
        for (const group of groups.values()) {
          const { providerId, modelId, tokens, cost, unpriced } = group;
          if (!unpriced) {
            db.prepare(`INSERT INTO usage_coverage VALUES (?, ?, ?, 1, 0)
            ON CONFLICT(day,providerId,modelId) DO UPDATE SET pricedRuns=pricedRuns+1`).run(
              day,
              providerId,
              modelId
            );
          }
          save.run(
            day,
            providerId,
            modelId,
            tokens.input,
            tokens.output,
            tokens.cacheRead,
            tokens.cacheWrite,
            cost
          );
        }
        db.prepare(
          "DELETE FROM metered_entries WHERE day < date(?, '-364 days')"
        ).run(day);
        db.prepare("DELETE FROM usage WHERE day < date(?, '-364 days')").run(
          day
        );
        db.prepare(
          "DELETE FROM usage_coverage WHERE day < date(?, '-364 days')"
        ).run(day);
      }, true);
    } catch {
      // Usage failures must not replace the result of a completed or interrupted turn.
    }
  }

  function report(days = 30): TokenUsageReport {
    if (!Number.isInteger(days) || days < 1 || days > 365)
      throw httpError(
        400,
        "days must be an integer from 1 to 365",
        "invalid_body"
      );
    const date = now();
    const history = Array.from({ length: days }, (_, i) => ({
      day: new Date(date.getTime() - (days - i - 1) * 86400000)
        .toISOString()
        .slice(0, 10),
      ...empty(),
    }));
    const byDay = new Map(history.map((row) => [row.day, row]));
    const models = new Map<string, RuntimeModelRef & TokenTotals>();
    const totals = empty();
    const rows = withDatabase((db) =>
      db
        .prepare(
          "SELECT * FROM usage LEFT JOIN usage_coverage USING(day,providerId,modelId) WHERE day BETWEEN ? AND ? ORDER BY day,providerId,modelId"
        )
        .all(history[0]!.day, history[days - 1]!.day)
    );
    for (const row of rows) {
      const day = byDay.get(String(row.day));
      if (!day) continue;
      const providerId = String(row.providerId),
        modelId = String(row.modelId);
      const key = JSON.stringify([providerId, modelId]);
      const model = models.get(key) ?? { providerId, modelId, ...empty() };
      models.set(key, model);
      const usage = {
        runs: Number(row.runs),
        unpricedRuns: Number(row.runs) - Number(row.pricedRuns ?? 0),
        input: Number(row.input),
        output: Number(row.output),
        cacheRead: Number(row.cacheRead),
        cacheWrite: Number(row.cacheWrite),
        cost: Number(row.cost),
        total: 0,
      };
      add(day, usage);
      add(model, usage);
      add(totals, usage);
    }
    return {
      generatedAt: date.toISOString(),
      totals,
      history,
      models: [...models.values()].sort((a, b) => b.total - a.total),
    };
  }
  return { baseline, record, recordEntries, report };
}

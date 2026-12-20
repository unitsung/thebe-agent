import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  RuntimeModelRef,
  RuntimeSession,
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
  target.input += row.input;
  target.output += row.output;
  target.cacheRead += row.cacheRead;
  target.cacheWrite += row.cacheWrite;
  target.total += row.input + row.output + row.cacheRead + row.cacheWrite;
  target.cost += row.cost;
}

function delta(value: number, before = 0) {
  const change = value - before;
  return Number.isSafeInteger(change) && change > 0 ? change : 0;
}

// The server, terminal and short-lived ACP processes can write to the same store.
export function createTokenUsage(
  storeDir: string | undefined,
  now: () => Date
) {
  const dir = storeDir && join(storeDir, "usage");
  let memory: DatabaseSync | undefined;
  function withDatabase<T>(fn: (db: DatabaseSync) => T) {
    if (dir) mkdirSync(dir, { recursive: true, mode: 0o700 });
    const db = dir
      ? new DatabaseSync(join(dir, "tokens.sqlite"), { timeout: 500 })
      : (memory ??= new DatabaseSync(":memory:"));
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS usage (
        day TEXT, providerId TEXT, modelId TEXT,
        runs INTEGER, input INTEGER, output INTEGER, cacheRead INTEGER, cacheWrite INTEGER, cost REAL,
        PRIMARY KEY(day, providerId, modelId)
      ) STRICT`);
      return fn(db);
    } finally {
      if (dir) db.close();
    }
  }

  async function baseline(session: RuntimeSession) {
    try {
      const { sessionStats } = await session.getContextUsage();
      if (sessionStats)
        return { tokens: { ...sessionStats.tokens }, cost: sessionStats.cost };
    } catch {
      // A missing baseline cannot safely distinguish existing history from this run.
    }
    return undefined;
  }

  async function record(
    session: RuntimeSession,
    before?: Pick<ThebeSessionStats, "tokens" | "cost">
  ) {
    try {
      const { sessionStats: after } = await session.getContextUsage();
      if (!after) return;
      const input = delta(after.tokens.input, before?.tokens.input);
      const output = delta(after.tokens.output, before?.tokens.output);
      const read = delta(after.tokens.cacheRead, before?.tokens.cacheRead);
      const write = delta(after.tokens.cacheWrite, before?.tokens.cacheWrite);
      const cost = after.cost - (before?.cost ?? 0);
      if (!(input + output + read + write)) return;
      const model = session.currentModel?.();
      const day = now().toISOString().slice(0, 10);
      withDatabase((db) => {
        db.prepare(`INSERT INTO usage VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)
          ON CONFLICT(day,providerId,modelId) DO UPDATE SET
          runs=runs+1, input=input+excluded.input, output=output+excluded.output,
          cacheRead=cacheRead+excluded.cacheRead, cacheWrite=cacheWrite+excluded.cacheWrite,
          cost=cost+excluded.cost`).run(
          day,
          model?.providerId ?? "unknown",
          model?.modelId ?? "unknown",
          input,
          output,
          read,
          write,
          Number.isFinite(cost) && cost > 0 ? cost : 0
        );
        db.prepare("DELETE FROM usage WHERE day < date(?, '-364 days')").run(
          day
        );
      });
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
          "SELECT * FROM usage WHERE day BETWEEN ? AND ? ORDER BY day,providerId,modelId"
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
  return { baseline, record, report };
}

import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  isAssistantSession,
  MAIN_SESSION_ID,
} from "../../conversation/main-session/identity.ts";
import { BUILTIN_SUBAGENT_PROFILES } from "../../orchestration/subagents/profiles.ts";
import type { TokenTotals, UsageAttribution } from "./types.ts";

export type UsageOrigin = {
  sessionId: string;
  workerId?: string;
  expert?: string;
};

export type LookupUsageTicket = (
  sessionId: string
) => Promise<
  { id: string; mandate: { matchedRuleIds?: string[] } } | undefined
>;

type Dimension = keyof UsageAttribution;
type Key = [Dimension, string];
const limit = 50;

function privateId(kind: Dimension, id: string) {
  return (
    kind +
    "-" +
    createHash("sha256")
      .update(JSON.stringify([kind, id]))
      .digest("hex")
      .slice(0, 16)
  );
}

// Only fixed product vocabulary may be restored to a readable label.
const aliases = new Map([
  [privateId("session", MAIN_SESSION_ID), MAIN_SESSION_ID],
]);
for (const name of Object.keys(BUILTIN_SUBAGENT_PROFILES))
  aliases.set(privateId("expert", name), name);

export async function attributionKeys(
  origin: UsageOrigin | undefined,
  lookup?: LookupUsageTicket
): Promise<Key[]> {
  if (!origin) return [];
  const { sessionId, workerId, expert } = origin;
  const keys: Key[] = [["session", privateId("session", sessionId)]];
  if (expert) keys.push(["expert", privateId("expert", expert)]);

  // A missing Ticket must never prevent metering a completed run.
  const ticket = isAssistantSession(sessionId)
    ? undefined
    : await lookup?.(sessionId).catch(() => undefined);
  const task = ticket?.id ?? workerId;
  if (typeof task === "string" && task)
    keys.push(["task", privateId("task", task)]);
  // Matching several rules does not prove the cost of any one of them.
  const rules = ticket?.mandate?.matchedRuleIds;
  if (
    Array.isArray(rules) &&
    rules.length === 1 &&
    typeof rules[0] === "string" &&
    /^[a-f0-9]{12}$/.test(rules[0])
  )
    keys.push(["rule", privateId("rule", rules[0])]);
  return keys;
}

export function initAttribution(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS usage_attribution (
    day TEXT, dimension TEXT, id TEXT,
    runs INTEGER, input INTEGER, output INTEGER, cacheRead INTEGER, cacheWrite INTEGER,
    cost REAL, unpricedRuns INTEGER, fallbackRuns INTEGER,
    PRIMARY KEY(day, dimension, id)
  ) STRICT`);
}

export function saveAttribution(
  db: DatabaseSync,
  day: string,
  keys: Key[],
  totals: TokenTotals
) {
  db.prepare(
    "DELETE FROM usage_attribution WHERE day < date(?, '-364 days')"
  ).run(day);
  if (!keys.length) return;
  // Bound the number of retained IDs per dimension per day. Further new
  // IDs stay in the report's remainder, while existing IDs keep accruing.
  const full = db.prepare(`SELECT 1 FROM usage_attribution
    WHERE day=? AND dimension=? LIMIT 1 OFFSET 1023`);
  const known = db.prepare(`SELECT 1 FROM usage_attribution
    WHERE day=? AND dimension=? AND id=?`);
  const save =
    db.prepare(`INSERT INTO usage_attribution VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(day,dimension,id) DO UPDATE SET
    runs=runs+excluded.runs, input=input+excluded.input, output=output+excluded.output,
    cacheRead=cacheRead+excluded.cacheRead, cacheWrite=cacheWrite+excluded.cacheWrite,
    cost=cost+excluded.cost, unpricedRuns=unpricedRuns+excluded.unpricedRuns,
    fallbackRuns=fallbackRuns+excluded.fallbackRuns`);
  for (const [dimension, id] of keys) {
    if (full.get(day, dimension) && !known.get(day, dimension, id)) continue;
    save.run(
      day,
      dimension,
      id,
      totals.runs,
      totals.input,
      totals.output,
      totals.cacheRead,
      totals.cacheWrite,
      totals.cost,
      totals.unpricedRuns ?? 0,
      totals.fallbackRuns ?? 0
    );
  }
}

export function readAttribution(
  db: DatabaseSync,
  from: string,
  to: string,
  totals: TokenTotals
): UsageAttribution {
  const query = db.prepare(`SELECT id, sum(runs) AS runs, sum(cost) AS cost,
    sum(input) AS input, sum(output) AS output, sum(cacheRead) AS cacheRead,
    sum(cacheWrite) AS cacheWrite, sum(input+output+cacheRead+cacheWrite) AS total,
    sum(unpricedRuns) AS unpricedRuns, sum(fallbackRuns) AS fallbackRuns
    FROM usage_attribution WHERE day BETWEEN ? AND ? AND dimension=?
    GROUP BY id ORDER BY cost DESC, total DESC, id LIMIT ?`);
  function breakdown(dimension: Dimension) {
    const result = query.all(from, to, dimension, limit + 1);
    const other = { ...totals };
    const rows = result.slice(0, limit).map((row) => {
      const item = {
        id: aliases.get(String(row.id)) ?? String(row.id),
        runs: Number(row.runs),
        input: Number(row.input),
        output: Number(row.output),
        cacheRead: Number(row.cacheRead),
        cacheWrite: Number(row.cacheWrite),
        total: Number(row.total),
        cost: Number(row.cost),
        ...(row.unpricedRuns ? { unpricedRuns: Number(row.unpricedRuns) } : {}),
        ...(row.fallbackRuns ? { fallbackRuns: Number(row.fallbackRuns) } : {}),
      };
      for (const field of [
        "runs",
        "input",
        "output",
        "cacheRead",
        "cacheWrite",
        "total",
        "cost",
        "unpricedRuns",
        "fallbackRuns",
      ] as const)
        if (item[field])
          other[field] = Math.max(0, (other[field] ?? 0) - item[field]);
      return item;
    });
    if (!other.runs) other.cost = 0;
    if (!other.unpricedRuns) delete other.unpricedRuns;
    if (!other.fallbackRuns) delete other.fallbackRuns;
    return { rows, other, truncated: result.length > limit };
  }
  return {
    session: breakdown("session"),
    task: breakdown("task"),
    expert: breakdown("expert"),
    rule: breakdown("rule"),
  };
}

import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Notification } from "../../communication/notifications/types.ts";
import { httpError } from "../../types.ts";
import {
  costBudgetUpdate,
  modelPriceUpdate,
  type CostBudget,
  type ModelPrice,
} from "./types.ts";
import { localDay } from "../local-day.ts";

// Preserve the original nine-column usage table for other processes still writing to it.
export function initCosts(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS model_prices (
      providerId TEXT, modelId TEXT, input REAL, output REAL, cacheRead REAL, cacheWrite REAL,
      PRIMARY KEY(providerId, modelId)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS usage_coverage (
      day TEXT, providerId TEXT, modelId TEXT, pricedRuns INTEGER, fallbackRuns INTEGER,
      PRIMARY KEY(day, providerId, modelId)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS cost_budget (
      id INTEGER PRIMARY KEY CHECK(id=1), monthlyUsd REAL, warningPercent INTEGER
    ) STRICT;
    CREATE TABLE IF NOT EXISTS cost_delivery (
      month TEXT PRIMARY KEY, severity INTEGER NOT NULL, lease TEXT NOT NULL, retryAt INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS cost_alerts (
      month TEXT PRIMARY KEY, severity INTEGER
    ) STRICT;
  `);
}

export function setPrice(db: DatabaseSync, input: unknown) {
  const result = modelPriceUpdate.safeParse(input);
  if (!result.success)
    throw httpError(
      400,
      "Invalid provider, model or USD rates",
      "invalid_body"
    );
  const { providerId, modelId, rates } = result.data;
  if (rates) {
    db.prepare(
      "INSERT OR REPLACE INTO model_prices VALUES (?, ?, ?, ?, ?, ?)"
    ).run(
      providerId,
      modelId,
      rates.input,
      rates.output,
      rates.cacheRead,
      rates.cacheWrite
    );
  } else {
    db.prepare("DELETE FROM model_prices WHERE providerId=? AND modelId=?").run(
      providerId,
      modelId
    );
  }
  return result.data;
}

export function listPrices(db: DatabaseSync): ModelPrice[] {
  return db
    .prepare("SELECT * FROM model_prices ORDER BY providerId,modelId")
    .all()
    .map((row) => ({
      providerId: String(row.providerId),
      modelId: String(row.modelId),
      rates: {
        input: Number(row.input),
        output: Number(row.output),
        cacheRead: Number(row.cacheRead),
        cacheWrite: Number(row.cacheWrite),
      },
    }));
}

export function estimateCost(
  db: DatabaseSync,
  day: string,
  providerId: string,
  modelId: string,
  tokens: ModelPrice["rates"],
  runtimeCost: number
) {
  let cost =
    Number.isFinite(runtimeCost) && runtimeCost > 0 ? runtimeCost : undefined;
  let fallback = 0;
  if (cost === undefined) {
    const row = db
      .prepare("SELECT * FROM model_prices WHERE providerId=? AND modelId=?")
      .get(providerId, modelId);
    if (row) {
      fallback = 1;
      cost =
        (tokens.input * Number(row.input) +
          tokens.output * Number(row.output) +
          tokens.cacheRead * Number(row.cacheRead) +
          tokens.cacheWrite * Number(row.cacheWrite)) /
        1_000_000;
    }
  }
  if (cost === undefined) return { cost: 0, unpricedRuns: 1, fallbackRuns: 0 };
  db.prepare(`INSERT INTO usage_coverage VALUES (?, ?, ?, 1, ?)
    ON CONFLICT(day,providerId,modelId) DO UPDATE SET pricedRuns=pricedRuns+1, fallbackRuns=fallbackRuns+excluded.fallbackRuns`).run(
    day,
    providerId,
    modelId,
    fallback
  );
  return { cost, unpricedRuns: 0, fallbackRuns: fallback };
}

export function saveBudget(db: DatabaseSync, input: unknown) {
  const result = costBudgetUpdate.safeParse(input);
  if (!result.success)
    throw httpError(
      400,
      "Invalid monthly USD budget or warning percent",
      "invalid_body"
    );
  if (result.data.monthlyUsd === null) db.exec("DELETE FROM cost_delivery");
  db.prepare("INSERT OR REPLACE INTO cost_budget VALUES (1,?,?)").run(
    result.data.monthlyUsd,
    result.data.warningPercent
  );
}

export function readBudget(db: DatabaseSync, day: string): CostBudget {
  const month = day.slice(0, 7);
  const config = db.prepare("SELECT * FROM cost_budget").get();
  const monthlyUsd =
    config?.monthlyUsd == null ? null : Number(config.monthlyUsd);
  const warningPercent = Number(config?.warningPercent ?? 80);
  const sums = db
    .prepare(`SELECT SUM(cost) AS spent, SUM(runs-COALESCE(pricedRuns,0)) AS missing
    FROM usage LEFT JOIN usage_coverage USING(day,providerId,modelId)
    WHERE day BETWEEN ? AND ?`)
    .get(month + "-01", day);
  // Counter deltas are floating point. Ten $0.10 runs must reach a $1 budget.
  const estimatedUsd = Number(Number(sums?.spent ?? 0).toPrecision(14));
  return {
    month,
    monthlyUsd,
    warningPercent,
    estimatedUsd,
    unpricedRuns: Number(sums?.missing ?? 0),
    status:
      monthlyUsd === null
        ? "disabled"
        : estimatedUsd >= monthlyUsd
          ? "exceeded"
          : estimatedUsd >=
              Number(((monthlyUsd * warningPercent) / 100).toPrecision(14))
            ? "warning"
            : "ok",
  };
}

// Claim the highest reached level atomically across server, TUI and ACP processes.
export function claimAlert(
  db: DatabaseSync,
  createdAt: string,
  recover = false
): { notice: Notification; lease: string } | undefined {
  const { month, monthlyUsd, status, estimatedUsd, unpricedRuns } = readBudget(
    db,
    localDay(createdAt)
  );
  db.prepare("DELETE FROM cost_delivery WHERE month < ?").run(month);
  if (monthlyUsd === null || (status !== "warning" && status !== "exceeded")) {
    db.prepare("DELETE FROM cost_delivery WHERE month=?").run(month);
    return;
  }
  const exceeded = status === "exceeded";
  const severity = exceeded ? 2 : 1;
  const lease = randomUUID();
  const now = Date.parse(createdAt);
  const retryAt = now + 60_000;
  if (recover) {
    const { changes } = db
      .prepare(
        "UPDATE cost_delivery SET lease=?, retryAt=? WHERE month=? AND severity=? AND retryAt<=?"
      )
      .run(lease, retryAt, month, severity, now);
    if (!changes) {
      db.prepare("DELETE FROM cost_delivery WHERE month=? AND severity<>?").run(
        month,
        severity
      );
      return;
    }
  } else {
    const { changes } = db
      .prepare(`INSERT INTO cost_alerts VALUES (?,?)
    ON CONFLICT(month) DO UPDATE SET severity=excluded.severity WHERE severity<excluded.severity`)
      .run(month, severity);
    if (!changes) return;
    db.prepare("INSERT OR REPLACE INTO cost_delivery VALUES(?,?,?,?)").run(
      month,
      severity,
      lease,
      retryAt
    );
  }
  return {
    lease,
    notice: {
      id: "model-cost-" + month + "-" + status,
      category: "budget",
      priority: exceeded ? "critical" : "normal",
      title: exceeded
        ? "Monthly model budget reached"
        : "Monthly model budget warning",
      body:
        month +
        " · Estimated $" +
        estimatedUsd.toLocaleString("en-US", { maximumSignificantDigits: 6 }) +
        " of $" +
        monthlyUsd +
        (unpricedRuns
          ? " · Runs with unverified pricing: " + unpricedRuns
          : ""),
      deepLink: "thebe://usage",
      createdAt,
    },
  };
}

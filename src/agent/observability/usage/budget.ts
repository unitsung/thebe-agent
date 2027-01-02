import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "../../../atomic-write.ts";
import type { ThebeSessionContext } from "../../runtime/interface.ts";
import { httpError } from "../../types.ts";
import { localDay, startOfDay } from "../local-day.ts";

export const DEFAULT_DAILY_BACKGROUND_TOKEN_BUDGET = 1_000_000;
export const DEFAULT_BUDGET_ALERT_THRESHOLDS = [0.5, 0.8, 0.9, 1.0];
export const BACKGROUND_BUDGET_SUGGESTION_AFTER_DAYS = 15;
export const BACKGROUND_BUDGET_HISTORY_DAYS = 30;

const STORED_DAYS = 400;
const MAX_RECORDED_IDS_PER_DAY = 5_000;
const DAY_MS = 86_400_000;
const PERIODS = ["day", "week", "month"] as const;
const PERIOD_WORDS = {
  day: { owner: "today's", adjective: "daily", title: "Background budget" },
  week: {
    owner: "this week's",
    adjective: "weekly",
    title: "Weekly background budget",
  },
  month: {
    owner: "this month's",
    adjective: "monthly",
    title: "Monthly background budget",
  },
};

export type BackgroundUsageTokens = {
  input: number;
  output: number;
  cacheWrite: number;
  /** Reported for visibility and never counted against the budget. */
  cacheRead: number;
  /** input + output + cacheWrite. */
  counted: number;
  /** Estimated USD cost reported by the runtime. */
  cost: number;
};

/** Weeks start on Monday. All periods follow the server-local calendar. */
export type BackgroundBudgetPeriod = (typeof PERIODS)[number];

export type BackgroundBudgetPeriodStatus = {
  period: BackgroundBudgetPeriod;
  /** First local calendar day of the period. */
  start: string;
  /** Null means the period has no limit. */
  limit: number | null;
  used: number;
  remaining: number | null;
  resetsAt: string;
  paused: boolean;
};

export type BackgroundBudgetUpdate = {
  dailyTokens?: number;
  /** Null removes the limit. */
  weeklyTokens?: number | null;
  /** Null removes the limit. */
  monthlyTokens?: number | null;
  thresholds?: number[];
};

export type BackgroundBudgetNotice = {
  id: string;
  day: string;
  period: BackgroundBudgetPeriod;
  at: string;
  title?: string;
  threshold?: number;
  message: string;
};

export type BackgroundBudgetSuggestion = {
  id: string;
  status: "pending" | "accepted" | "ignored";
  basedOnDays: number;
  p95Tokens: number;
  dailyTokens: number;
  createdAt: string;
  resolvedAt?: string;
};

export type BackgroundBudgetSummary = {
  generatedAt: string;
  day: string;
  budget: {
    dailyTokens: number;
    weeklyTokens: number | null;
    monthlyTokens: number | null;
    /** The smallest remainder across the configured limits. */
    remainingTokens: number;
    paused: boolean;
    /** When paused, the reset that lets work resume; otherwise the next local midnight. */
    resetsAt: string;
    /** The exhausted period that keeps work paused the longest. */
    pausedPeriod?: BackgroundBudgetPeriod;
    periods: BackgroundBudgetPeriodStatus[];
    thresholds: number[];
    notifiedThresholds: number[];
    pausedNotice?: string;
  };
  usage: BackgroundUsageTokens;
  history: Array<{ day: string } & BackgroundUsageTokens>;
  suggestion?: BackgroundBudgetSuggestion;
};

type StoredDay = BackgroundUsageTokens & {
  recordedIds: string[];
  notifiedAt?: string;
  notifiedThresholds?: number[];
};

type StoredSuggestion = BackgroundBudgetSuggestion & {
  createdDay: string;
};

type LedgerState = {
  version: 1;
  startedAt: string;
  dailyTokens: number;
  weeklyTokens?: number;
  monthlyTokens?: number;
  thresholds?: number[];
  days: Record<string, StoredDay>;
  /** Thresholds already announced, keyed by `week:<start>` or `month:<start>`. */
  periodNotices?: Record<string, number[]>;
  suggestion?: StoredSuggestion;
};

export type RecordBackgroundUsageInput = {
  /** Stable per runtime session or run, so a retry cannot charge the same usage twice. */
  id: string;
  at?: string;
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead?: number;
  cost?: number;
};

export type BackgroundBudgetService = {
  exhausted(): Promise<boolean>;
  record(input: RecordBackgroundUsageInput): Promise<boolean>;
  recordSession(input: {
    id: string;
    context: ThebeSessionContext;
    at?: string;
  }): Promise<boolean>;
  summary(): Promise<BackgroundBudgetSummary>;
  setLimits(update: BackgroundBudgetUpdate): Promise<BackgroundBudgetSummary>;
  resolveSuggestion(
    action: "accept" | "ignore"
  ): Promise<BackgroundBudgetSummary>;
};

/**
 * Durable accounting for autonomous model work. Only callers that classify work as background record
 * here, so the owner's chat remains outside this budget.
 */
export function createBackgroundBudgetService(options: {
  dir?: string;
  now: () => Date;
  initialDailyTokens?: number;
  thresholds?: number[];
  onPaused?: (notice: BackgroundBudgetNotice) => Promise<void> | void;
  onThreshold?: (notice: BackgroundBudgetNotice) => Promise<void> | void;
  onNotice?: (notice: BackgroundBudgetNotice) => Promise<void> | void;
  /** Test seam for a deterministic ledger start; production starts on first use. */
  startedAt?: string;
}): BackgroundBudgetService {
  const file = options.dir ? join(options.dir, "ledger.json") : undefined;
  const initialDailyTokens = normalizeDailyTokens(
    options.initialDailyTokens ?? DEFAULT_DAILY_BACKGROUND_TOKEN_BUDGET
  );
  const initialThresholds = options.thresholds
    ? normalizeThresholds(options.thresholds)
    : undefined;
  let state: LedgerState | undefined;
  let chain = Promise.resolve();

  function serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = chain.then(async () => {
      await load();
      return operation();
    });
    chain = result.then(
      () => {},
      () => {}
    );
    return result;
  }

  async function load(): Promise<void> {
    if (state) return;
    if (file) {
      try {
        state = parseState(
          JSON.parse(await readFile(file, "utf8")),
          initialDailyTokens,
          initialThresholds
        );
        return;
      } catch {
        // A missing or damaged ledger starts clean; the next write replaces it atomically.
      }
    }
    state = {
      version: 1,
      startedAt: options.startedAt ?? options.now().toISOString(),
      dailyTokens: initialDailyTokens,
      thresholds: initialThresholds,
      days: {},
    };
  }

  async function persist(): Promise<void> {
    if (!file || !state) return;
    await mkdir(options.dir!, { recursive: true });
    await writeFileAtomic(file, `${JSON.stringify(state)}\n`, "utf8");
  }

  function dayState(day: string): StoredDay {
    const current = state!.days[day];
    if (current) {
      if (!current.notifiedThresholds) {
        current.notifiedThresholds = current.notifiedAt ? [1.0] : [];
      }
      return current;
    }
    const next: StoredDay = {
      input: 0,
      output: 0,
      cacheWrite: 0,
      cacheRead: 0,
      counted: 0,
      cost: 0,
      recordedIds: [],
      notifiedThresholds: [],
    };
    state!.days[day] = next;
    return next;
  }

  function currentDay(): string {
    return localDay(options.now());
  }

  function limitOf(period: BackgroundBudgetPeriod): number | null {
    if (period === "day") return state!.dailyTokens;
    return (
      (period === "week" ? state!.weeklyTokens : state!.monthlyTokens) ?? null
    );
  }

  function periodStatus(
    period: BackgroundBudgetPeriod,
    day: string
  ): BackgroundBudgetPeriodStatus {
    const { start, end } = periodRange(period, day);
    let used = 0;
    for (const [key, row] of Object.entries(state!.days)) {
      if (key >= start && key < end) used += row.counted;
    }
    const limit = limitOf(period);
    const now = options.now();
    return {
      period,
      start,
      limit,
      used,
      remaining: limit === null ? null : Math.max(0, limit - used),
      resetsAt: new Date(
        startOfDay(now, daysBetween(localDay(now), end))
      ).toISOString(),
      paused: limit !== null && used >= limit,
    };
  }

  function periodStatuses(): BackgroundBudgetPeriodStatus[] {
    const day = currentDay();
    return PERIODS.map((period) => periodStatus(period, day));
  }

  async function thresholdNoticesIfNeeded(
    day: string
  ): Promise<BackgroundBudgetNotice[]> {
    const row = dayState(day);
    row.notifiedThresholds ??= row.notifiedAt ? [1.0] : [];
    const notices: BackgroundBudgetNotice[] = [];
    const activeThresholds =
      state!.thresholds ?? DEFAULT_BUDGET_ALERT_THRESHOLDS;
    const at = options.now().toISOString();
    const blocked = blockingPeriod(periodStatuses());

    for (const period of PERIODS) {
      // A backdated record still belongs to its own day, but only the running week
      // and month can pause work now.
      const status = periodStatus(
        period,
        period === "day" ? day : currentDay()
      );
      const { limit, used, start } = status;
      if (limit === null || limit <= 0) continue;
      const ratio = used / limit;
      const key = `${period}:${start}`;
      const sent =
        period === "day"
          ? row.notifiedThresholds
          : [...(state!.periodNotices?.[key] ?? [])];
      const due = activeThresholds.filter(
        (threshold) => ratio >= threshold && !sent.includes(threshold)
      );
      const alreadyPaused =
        sent.includes(1.0) || (period === "day" && !!row.notifiedAt);
      if (ratio >= 1.0 && !alreadyPaused && !due.includes(1.0)) due.push(1.0);
      if (due.length === 0) continue;

      sent.push(...due);
      if (period !== "day") (state!.periodNotices ??= {})[key] = sent;
      for (const threshold of due) {
        if (threshold >= 1.0 && period === "day") row.notifiedAt = at;
        notices.push(
          budgetNotice(status, threshold, {
            day,
            at,
            blocked: blocked ?? status,
          })
        );
      }
    }

    if (notices.length > 0) {
      await persist();
    }
    return notices;
  }

  async function notify(
    notice: BackgroundBudgetNotice | undefined
  ): Promise<void> {
    if (!notice) return;
    try {
      if (options.onNotice) {
        await options.onNotice(notice);
      }
      if (notice.threshold !== undefined && notice.threshold >= 1.0) {
        if (options.onPaused) {
          await options.onPaused(notice);
        }
      } else if (options.onThreshold) {
        await options.onThreshold(notice);
      }
    } catch {
      // Accounting must not fail because a push transport is unavailable.
    }
  }

  async function notifyAll(notices: BackgroundBudgetNotice[]): Promise<void> {
    for (const notice of notices) {
      await notify(notice);
    }
  }

  async function ensureSuggestion(): Promise<void> {
    if (state!.suggestion) return;
    const today = currentDay();
    const startDay = localDay(new Date(state!.startedAt));
    if (daysBetween(startDay, today) < BACKGROUND_BUDGET_SUGGESTION_AFTER_DAYS)
      return;
    const observed = Array.from(
      { length: BACKGROUND_BUDGET_SUGGESTION_AFTER_DAYS },
      (_, index) =>
        state!.days[
          addDays(today, index - BACKGROUND_BUDGET_SUGGESTION_AFTER_DAYS)
        ]?.counted ?? 0
    );
    if (!observed.some((value) => value > 0)) return;
    const p95Tokens = nearestRank(observed, 0.95);
    state!.suggestion = {
      id: `background-budget-suggestion-${today}`,
      status: "pending",
      basedOnDays: observed.length,
      p95Tokens,
      dailyTokens: Math.max(1, Math.ceil(p95Tokens * 2)),
      createdAt: options.now().toISOString(),
      createdDay: today,
    };
    await persist();
  }

  function summary(): BackgroundBudgetSummary {
    const now = options.now();
    const day = localDay(now);
    const row = state!.days[day];
    const periods = periodStatuses();
    const blocked = blockingPeriod(periods);
    const activeThresholds =
      state!.thresholds ?? DEFAULT_BUDGET_ALERT_THRESHOLDS;
    const history = Array.from(
      { length: BACKGROUND_BUDGET_HISTORY_DAYS },
      (_, index) => {
        const key = addDays(day, index - BACKGROUND_BUDGET_HISTORY_DAYS + 1);
        return { day: key, ...usageOf(state!.days[key]) };
      }
    );
    return {
      generatedAt: now.toISOString(),
      day,
      budget: {
        dailyTokens: state!.dailyTokens,
        weeklyTokens: limitOf("week"),
        monthlyTokens: limitOf("month"),
        remainingTokens: Math.min(
          ...periods.flatMap((status) => status.remaining ?? [])
        ),
        paused: !!blocked,
        resetsAt: (blocked ?? periods[0]!).resetsAt,
        periods,
        thresholds: activeThresholds,
        notifiedThresholds: row?.notifiedThresholds
          ? [...row.notifiedThresholds]
          : [],
        ...(blocked
          ? {
              pausedPeriod: blocked.period,
              pausedNotice: pausedNotice(blocked),
            }
          : {}),
      },
      usage: usageOf(row),
      history,
      ...(state!.suggestion
        ? { suggestion: publicSuggestion(state!.suggestion) }
        : {}),
    };
  }

  async function prune(): Promise<void> {
    const oldest = addDays(currentDay(), -STORED_DAYS);
    for (const day of Object.keys(state!.days)) {
      if (day < oldest) delete state!.days[day];
    }
    for (const key of Object.keys(state!.periodNotices ?? {})) {
      if (key.slice(key.indexOf(":") + 1) < oldest)
        delete state!.periodNotices![key];
    }
  }

  async function recordUsage(
    input: RecordBackgroundUsageInput
  ): Promise<boolean> {
    return serial(async () => {
      const at = input.at ?? options.now().toISOString();
      const day = localDay(new Date(at));
      const row = dayState(day);
      if (row.recordedIds.includes(input.id)) return false;
      const inputTokens = tokenCount(input.input);
      const outputTokens = tokenCount(input.output);
      const cacheWrite = tokenCount(input.cacheWrite);
      const cacheRead = tokenCount(input.cacheRead);
      row.input += inputTokens;
      row.output += outputTokens;
      row.cacheWrite += cacheWrite;
      row.cacheRead += cacheRead;
      row.counted += inputTokens + outputTokens + cacheWrite;
      row.cost += finiteNonNegative(input.cost);
      row.recordedIds.push(input.id);
      if (row.recordedIds.length > MAX_RECORDED_IDS_PER_DAY) {
        row.recordedIds.splice(
          0,
          row.recordedIds.length - MAX_RECORDED_IDS_PER_DAY
        );
      }
      await prune();
      await persist();
      const notices = await thresholdNoticesIfNeeded(day);
      await notifyAll(notices);
      return true;
    });
  }

  return {
    async exhausted() {
      return serial(async () => {
        const notices = await thresholdNoticesIfNeeded(currentDay());
        await notifyAll(notices);
        return periodStatuses().some((status) => status.paused);
      });
    },

    record: recordUsage,

    async recordSession(input) {
      const stats = input.context.sessionStats;
      if (!stats) return false;
      return recordUsage({
        id: input.id,
        ...(input.at ? { at: input.at } : {}),
        input: stats.tokens.input,
        output: stats.tokens.output,
        cacheWrite: stats.tokens.cacheWrite,
        cacheRead: stats.tokens.cacheRead,
        cost: stats.cost ?? input.context.estimatedCost?.amount,
      });
    },

    async summary() {
      return serial(async () => {
        await ensureSuggestion();
        await prune();
        await persist();
        const notices = await thresholdNoticesIfNeeded(currentDay());
        await notifyAll(notices);
        return summary();
      });
    },

    async setLimits(update) {
      const next = parseBudgetUpdate(update);
      return serial(async () => {
        if (next.dailyTokens !== undefined) {
          state!.dailyTokens = next.dailyTokens;
        }
        if (next.weeklyTokens !== undefined) {
          state!.weeklyTokens = next.weeklyTokens ?? undefined;
        }
        if (next.monthlyTokens !== undefined) {
          state!.monthlyTokens = next.monthlyTokens ?? undefined;
        }
        if (next.thresholds !== undefined) {
          state!.thresholds = next.thresholds;
        }
        if (
          state!.suggestion &&
          state!.suggestion.status === "pending" &&
          next.dailyTokens === state!.suggestion.dailyTokens
        ) {
          state!.suggestion.status = "accepted";
          state!.suggestion.resolvedAt = options.now().toISOString();
        }
        await persist();
        const notices = await thresholdNoticesIfNeeded(currentDay());
        await notifyAll(notices);
        return summary();
      });
    },

    async resolveSuggestion(action) {
      return serial(async () => {
        await ensureSuggestion();
        const suggestion = state!.suggestion;
        if (!suggestion) {
          throw httpError(
            409,
            "a budget suggestion is not available yet",
            "budget_suggestion_unavailable"
          );
        }
        if (suggestion.status !== "pending") {
          throw httpError(
            409,
            "the budget suggestion has already been resolved",
            "budget_suggestion_resolved"
          );
        }
        suggestion.status = action === "accept" ? "accepted" : "ignored";
        suggestion.resolvedAt = options.now().toISOString();
        if (action === "accept") {
          state!.dailyTokens = suggestion.dailyTokens;
        }
        await persist();
        const notices = await thresholdNoticesIfNeeded(currentDay());
        await notifyAll(notices);
        return summary();
      });
    },
  };
}

function parseState(
  value: unknown,
  fallbackDailyTokens: number,
  fallbackThresholds?: number[]
): LedgerState {
  const input = value as Partial<LedgerState> | null;
  if (
    !input ||
    input.version !== 1 ||
    typeof input.startedAt !== "string" ||
    Number.isNaN(Date.parse(input.startedAt)) ||
    !input.days ||
    typeof input.days !== "object" ||
    Array.isArray(input.days)
  ) {
    throw new Error("invalid usage ledger");
  }
  const days: Record<string, StoredDay> = {};
  for (const [day, raw] of Object.entries(input.days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const row = raw as Partial<StoredDay> | null;
    if (!row || typeof row !== "object") continue;
    const usage = {
      input: tokenCount(row.input),
      output: tokenCount(row.output),
      cacheWrite: tokenCount(row.cacheWrite),
      cacheRead: tokenCount(row.cacheRead),
      counted: tokenCount(row.counted),
      cost: finiteNonNegative(row.cost),
    };
    days[day] = {
      ...usage,
      // Older or hand-edited rows may disagree. The counted definition is authoritative.
      counted: usage.input + usage.output + usage.cacheWrite,
      recordedIds: Array.isArray(row.recordedIds)
        ? row.recordedIds.filter(
            (id): id is string => typeof id === "string" && id.length > 0
          )
        : [],
      ...(typeof row.notifiedAt === "string"
        ? { notifiedAt: row.notifiedAt }
        : {}),
      notifiedThresholds: Array.isArray(row.notifiedThresholds)
        ? row.notifiedThresholds.filter(
            (t): t is number => typeof t === "number" && Number.isFinite(t)
          )
        : typeof row.notifiedAt === "string"
          ? [1.0]
          : [],
    };
  }
  const suggestion = parseSuggestion(input.suggestion);
  const periodNotices = Object.fromEntries(
    Object.entries(input.periodNotices ?? {}).flatMap(([key, sent]) =>
      /^(week|month):\d{4}-\d{2}-\d{2}$/.test(key) && Array.isArray(sent)
        ? [[key, sent.filter((t) => typeof t === "number")]]
        : []
    )
  );
  const thresholds = Array.isArray(input.thresholds)
    ? normalizeThresholds(input.thresholds)
    : fallbackThresholds;
  return {
    version: 1,
    startedAt: input.startedAt,
    dailyTokens:
      input.dailyTokens === undefined
        ? fallbackDailyTokens
        : normalizeDailyTokens(input.dailyTokens),
    ...(isTokenLimit(input.weeklyTokens)
      ? { weeklyTokens: input.weeklyTokens }
      : {}),
    ...(isTokenLimit(input.monthlyTokens)
      ? { monthlyTokens: input.monthlyTokens }
      : {}),
    thresholds,
    days,
    periodNotices,
    ...(suggestion ? { suggestion } : {}),
  };
}

function parseSuggestion(value: unknown): StoredSuggestion | undefined {
  const row = value as Partial<StoredSuggestion> | null;
  if (
    !row ||
    typeof row.id !== "string" ||
    !["pending", "accepted", "ignored"].includes(row.status ?? "") ||
    typeof row.basedOnDays !== "number" ||
    !Number.isSafeInteger(row.basedOnDays) ||
    typeof row.p95Tokens !== "number" ||
    !Number.isSafeInteger(row.p95Tokens) ||
    typeof row.dailyTokens !== "number" ||
    !Number.isSafeInteger(row.dailyTokens) ||
    row.dailyTokens < 1 ||
    typeof row.createdAt !== "string" ||
    typeof row.createdDay !== "string"
  ) {
    return undefined;
  }
  return {
    id: row.id,
    status: row.status as StoredSuggestion["status"],
    basedOnDays: row.basedOnDays,
    p95Tokens: row.p95Tokens,
    dailyTokens: row.dailyTokens,
    createdAt: row.createdAt,
    createdDay: row.createdDay,
    ...(typeof row.resolvedAt === "string"
      ? { resolvedAt: row.resolvedAt }
      : {}),
  };
}

function publicSuggestion(input: StoredSuggestion): BackgroundBudgetSuggestion {
  const { createdDay: _createdDay, ...suggestion } = input;
  return { ...suggestion };
}

function usageOf(row: StoredDay | undefined): BackgroundUsageTokens {
  if (!row) {
    return {
      input: 0,
      output: 0,
      cacheWrite: 0,
      cacheRead: 0,
      counted: 0,
      cost: 0,
    };
  }
  return {
    input: row.input,
    output: row.output,
    cacheWrite: row.cacheWrite,
    cacheRead: row.cacheRead,
    counted: row.input + row.output + row.cacheWrite,
    cost: Math.round(row.cost * 1e6) / 1e6,
  };
}

/** Validates an owner's budget change from any entry point. */
export function parseBudgetUpdate(input: unknown): BackgroundBudgetUpdate {
  const body = (input ?? {}) as Record<string, unknown>;
  const update: BackgroundBudgetUpdate = {};
  if (body.dailyTokens !== undefined) {
    update.dailyTokens = normalizeDailyTokens(body.dailyTokens);
  }
  for (const key of ["weeklyTokens", "monthlyTokens"] as const) {
    const value = body[key];
    if (value === undefined) continue;
    if (value !== null && !isTokenLimit(value)) {
      throw httpError(
        400,
        `${key} must be a non-negative integer or null`,
        "invalid_body"
      );
    }
    update[key] = value;
  }
  if (body.thresholds !== undefined) {
    update.thresholds = normalizeThresholds(body.thresholds);
  }
  if (Object.keys(update).length === 0) {
    throw httpError(
      400,
      "dailyTokens, weeklyTokens, monthlyTokens or thresholds required",
      "invalid_body"
    );
  }
  return update;
}

export function normalizeThresholds(value: unknown): number[] {
  if (!Array.isArray(value)) {
    throw httpError(
      400,
      "thresholds must be an array of numbers greater than 0 and at most 1",
      "invalid_body"
    );
  }
  const thresholds: number[] = [];
  for (const item of value) {
    if (
      typeof item !== "number" ||
      !Number.isFinite(item) ||
      item <= 0 ||
      item > 1
    ) {
      throw httpError(
        400,
        "threshold items must be numbers greater than 0 and at most 1",
        "invalid_body"
      );
    }
    thresholds.push(Math.round(item * 1000) / 1000);
  }
  return [...new Set(thresholds)].sort((left, right) => left - right);
}

function isTokenLimit(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function normalizeDailyTokens(value: unknown): number {
  if (!isTokenLimit(value)) {
    throw httpError(
      400,
      "dailyTokens must be a non-negative integer",
      "invalid_body"
    );
  }
  return value;
}

function periodRange(period: BackgroundBudgetPeriod, day: string) {
  if (period === "day") return { start: day, end: addDays(day, 1) };
  const date = new Date(`${day}T00:00:00.000Z`);
  if (period === "week") {
    const start = addDays(day, -((date.getUTCDay() + 6) % 7));
    return { start, end: addDays(start, 7) };
  }
  const next = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  return {
    start: `${day.slice(0, 7)}-01`,
    end: new Date(next).toISOString().slice(0, 10),
  };
}

/** A zero limit never resets by itself; otherwise the latest reset decides when work resumes. */
function blockingPeriod(
  periods: BackgroundBudgetPeriodStatus[]
): BackgroundBudgetPeriodStatus | undefined {
  let blocked: BackgroundBudgetPeriodStatus | undefined;
  for (const status of periods) {
    if (!status.paused) continue;
    if (
      !blocked ||
      status.limit === 0 ||
      (blocked.limit !== 0 && status.resetsAt >= blocked.resetsAt)
    ) {
      blocked = status;
    }
  }
  return blocked;
}

function resumesAt(status: BackgroundBudgetPeriodStatus): string {
  if (status.period === "day") return "tomorrow";
  const day = localDay(status.resetsAt);
  return status.period === "week" ? `next Monday (${day})` : `on ${day}`;
}

function pausedNotice(blocked: BackgroundBudgetPeriodStatus): string {
  const { owner, adjective } = PERIOD_WORDS[blocked.period];
  if (blocked.limit === 0) {
    return `Automatic work is paused because the ${adjective} budget is 0. Your chat is not limited.`;
  }
  if (blocked.period === "day") {
    return "Automatic work is paused until tomorrow. Your chat is not limited.";
  }
  const until =
    blocked.period === "week" ? resumesAt(blocked) : localDay(blocked.resetsAt);
  return `Automatic work is paused until ${until} because ${owner} budget is spent. Your chat is not limited.`;
}

function budgetNotice(
  status: BackgroundBudgetPeriodStatus,
  threshold: number,
  context: {
    day: string;
    at: string;
    blocked: BackgroundBudgetPeriodStatus;
  }
): BackgroundBudgetNotice {
  const { period, used, start } = status;
  const { day, at, blocked } = context;
  const words = PERIOD_WORDS[period];
  const limit = status.limit!.toLocaleString("en-US");
  const prefix =
    period === "day" ? "background-budget" : `background-budget-${period}`;
  const key =
    period === "day" ? day : period === "week" ? start : start.slice(0, 7);
  const base = { day, period, at, threshold };
  if (threshold >= 1.0) {
    const spent = `Automatic work is paused because ${words.owner} ${limit}-token budget is spent.`;
    const other = PERIOD_WORDS[blocked.period];
    const resume =
      blocked.limit === 0
        ? `It stays paused while the ${other.adjective} budget is 0`
        : blocked.period === period
          ? `It resumes ${resumesAt(blocked)}`
          : `The ${other.adjective} budget is also spent, so it resumes ${resumesAt(blocked)}`;
    return {
      ...base,
      id: `${prefix}-paused-${key}`,
      title: "Background work paused",
      message: `${spent} ${resume}; your chat is not limited.`,
    };
  }
  const pct = Math.round(threshold * 100);
  return {
    ...base,
    id: `${prefix}-threshold-${key}-${pct}`,
    title: `${words.title} at ${pct}%`,
    message: `Automatic work has reached ${pct}% of ${words.owner} ${limit}-token budget (${used.toLocaleString(
      "en-US"
    )} tokens used${
      pct >= 90 ? `, approaching the ${words.adjective} limit` : ""
    }).`,
  };
}

function tokenCount(value: unknown): number {
  const number = typeof value === "number" ? value : 0;
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

function finiteNonNegative(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 0;
}

function nearestRank(values: number[], fraction: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  const rank = Math.max(1, Math.ceil(fraction * sorted.length));
  return sorted[rank - 1] ?? 0;
}

function addDays(day: string, amount: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + amount * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.floor(
    (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) /
      DAY_MS
  );
}

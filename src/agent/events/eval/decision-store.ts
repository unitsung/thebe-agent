import {
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { classifierComparison } from "./classifier-schema.ts";
import type { ClassifierComparison, Decision } from "./types.ts";

export const DEFAULT_DECISION_RETENTION = 500;

const ID_RE = /^[a-f0-9]{32}$/;

export type DecisionStore = {
  /** Stores a Decision once; the same id again returns the one already kept. */
  add(decision: Decision): Promise<Decision>;
  saveComparison(id: string, comparison: ClassifierComparison): Promise<void>;
  withComparisons<T extends Decision>(rows: T[]): Promise<T[]>;
  get(id: string): Promise<Decision | undefined>;
  list(query?: { thread?: string; limit?: number }): Promise<Decision[]>;
  /** Every Trigger id some Decision already covers, so a restart does not weigh the same one twice. */
  decidedTriggerIds(): Promise<Set<string>>;
  /** Every explicit requeue already answered by a fresh Decision. */
  decidedRequeueIds(): Promise<Set<string>>;
};

export function createDecisionStore(options: {
  dir?: string;
  maxItems?: number;
}): DecisionStore {
  const maxItems = options.maxItems ?? DEFAULT_DECISION_RETENTION;
  const memory = new Map<string, Decision>();
  const comparisons = new Map<string, ClassifierComparison>();
  const comparisonDir = options.dir
    ? join(options.dir, "comparisons")
    : undefined;
  let loaded: Promise<void> | undefined;
  let comparisonsLoaded: Promise<void> | undefined;

  function ensureLoaded(): Promise<void> {
    return (loaded ??= loadDecisions());
  }

  async function loadDecisions(): Promise<void> {
    if (!options.dir) return;
    let names: string[] = [];
    try {
      names = (await readdir(options.dir)).filter(
        (name) =>
          name.endsWith(".json") &&
          !name.endsWith(".tmp.json") &&
          name !== "policy.json"
      );
    } catch {
      return;
    }
    for (const name of names) {
      try {
        const row = JSON.parse(
          await readFile(join(options.dir, name), "utf8")
        ) as Decision;
        if (row && ID_RE.test(row.id)) memory.set(row.id, row);
      } catch {
        // A damaged file is skipped, not fatal.
      }
    }
  }

  async function loadComparisons(): Promise<void> {
    if (!comparisonDir) return;
    const names = await readdir(comparisonDir).catch(() => []);
    for (const name of names) {
      const id = name.slice(0, -5);
      if (!name.endsWith(".json") || !ID_RE.test(id) || !memory.has(id))
        continue;
      try {
        const row = classifierComparison.safeParse(
          JSON.parse(await readFile(join(comparisonDir, name), "utf8"))
        );
        if (memory.has(id) && !comparisons.has(id) && row.success)
          comparisons.set(id, row.data);
      } catch {
        // A missing or damaged comparison never hides its Decision.
      }
    }
  }

  async function prune(): Promise<void> {
    if (memory.size <= maxItems) return;
    const oldest = [...memory.values()].sort((a, b) =>
      a.decidedAt < b.decidedAt ? -1 : a.decidedAt > b.decidedAt ? 1 : 0
    );
    for (const old of oldest.slice(0, memory.size - maxItems)) {
      memory.delete(old.id);
      comparisons.delete(old.id);
      if (options.dir)
        await unlink(join(options.dir, `${old.id}.json`)).catch(() => {});
      if (comparisonDir)
        await unlink(join(comparisonDir, `${old.id}.json`)).catch(() => {});
    }
  }

  return {
    async add(decision) {
      await ensureLoaded();
      const existing = memory.get(decision.id);
      if (existing) return existing;
      memory.set(decision.id, decision);
      if (options.dir) await persist(options.dir, decision.id, decision);
      await prune();
      return decision;
    },
    async saveComparison(id, comparison) {
      if (!ID_RE.test(id)) return;
      await ensureLoaded();
      const decision = memory.get(id);
      if (!decision) return;
      if (comparisonDir) {
        await persist(comparisonDir, id, comparison);
        // Retention can prune the Decision while this independent write is in flight.
        if (memory.get(id) !== decision) {
          await unlink(join(comparisonDir, `${id}.json`)).catch(() => {});
          return;
        }
      }
      comparisons.set(id, comparison);
    },
    async withComparisons(rows) {
      await ensureLoaded();
      await (comparisonsLoaded ??= loadComparisons());
      return rows.map((row) => {
        const classifierComparison = comparisons.get(row.id);
        return classifierComparison ? { ...row, classifierComparison } : row;
      });
    },
    async get(id) {
      await ensureLoaded();
      return ID_RE.test(id) ? memory.get(id) : undefined;
    },
    async list(query) {
      await ensureLoaded();
      const rows = [...memory.values()]
        .filter((row) => !query?.thread || row.thread === query.thread)
        .sort((a, b) =>
          a.decidedAt < b.decidedAt ? 1 : a.decidedAt > b.decidedAt ? -1 : 0
        );
      return query?.limit ? rows.slice(0, query.limit) : rows;
    },
    async decidedTriggerIds() {
      await ensureLoaded();
      const ids = new Set<string>();
      for (const row of memory.values())
        for (const id of row.triggerIds) ids.add(id);
      return ids;
    },
    async decidedRequeueIds() {
      await ensureLoaded();
      const ids = new Set<string>();
      for (const row of memory.values())
        for (const id of row.requeueIds ?? []) ids.add(id);
      return ids;
    },
  };
}

async function persist(
  dir: string,
  id: string,
  value: Decision | ClassifierComparison
): Promise<void> {
  await mkdir(dir, { recursive: true });
  const temp = join(dir, `${id}.${process.pid}.tmp.json`);
  await writeFile(temp, `${JSON.stringify(value)}\n`, "utf8");
  await rename(temp, join(dir, `${id}.json`));
}

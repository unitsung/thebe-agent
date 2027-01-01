import {
  hashParameters,
  type createAuditLog,
} from "../../security/audit-log.ts";
import type { AgentMemoryStore } from "./store.ts";
import {
  applyMemoryOperations,
  emptyMemory,
  memoryBytes,
  MEMORY_CONFLICT,
  MEMORY_LIMIT_BYTES,
  MEMORY_TARGETS,
  type MemoryOperation,
  type MemorySnapshot,
  type MemoryTarget,
  type MemoryView,
} from "./entries.ts";

function targetView(snapshot: MemorySnapshot, target: MemoryTarget) {
  const entries = snapshot[target];
  const sources = entries.map(
    (_, i) => snapshot.sources?.[target]?.[i] ?? "unknown"
  );
  return {
    entries,
    sources,
    revision: hashParameters({ target, entries, sources }),
    usedBytes: memoryBytes(entries),
    limitBytes: MEMORY_LIMIT_BYTES[target],
  };
}

export function createMemoryService(
  store: AgentMemoryStore | undefined,
  audit?: ReturnType<typeof createAuditLog>
) {
  function memoryView(): MemoryView {
    const snapshot = store?.load() ?? emptyMemory();
    const view = {} as MemoryView;
    for (const target of MEMORY_TARGETS) {
      view[target] = targetView(snapshot, target);
    }
    return view;
  }

  // One write at a time: the model's tool and the owner's edits both read, change and save.
  let memoryQueue: Promise<unknown> = Promise.resolve();
  function applyMemory(
    target: MemoryTarget,
    operations: MemoryOperation[],
    source: "tool" | "owner"
  ) {
    const run = async () => {
      if (!store) {
        return {
          ok: false as const,
          error: "memory is not enabled on this Core",
          entries: [] as string[],
          view: memoryView(),
        };
      }
      const startedAt = Date.now();
      const snapshot = store.load();
      const before = targetView(snapshot, target);
      // Compare inside the serialized write, including changes made by the model.
      const conflict = operations.some(
        ({ ifRevision }) =>
          ifRevision !== undefined && ifRevision !== before.revision
      );
      const result = conflict
        ? {
            ok: false as const,
            error: MEMORY_CONFLICT,
            entries: before.entries,
          }
        : applyMemoryOperations(snapshot[target], target, operations);
      if (result.ok && result.changed) {
        const sources = result.entries.map((entry) => {
          const index = before.entries.indexOf(entry);
          return index < 0 ? source : before.sources[index]!;
        });
        await store.save({
          ...snapshot,
          [target]: result.entries,
          sources: { ...snapshot.sources, [target]: sources },
        });
      }
      await audit?.append({
        method: source === "tool" ? "memory.tool" : "memory.edit",
        parameterHash: hashParameters({ target, operations }),
        responseBytes: result.ok ? memoryBytes(result.entries) : 0,
        budgetConsumed: 0,
        redactionFired: false,
        result: result.ok ? "ok" : "denied",
        durationMs: Date.now() - startedAt,
      });
      return { ...result, view: memoryView() };
    };
    const next = memoryQueue.then(run, run);
    memoryQueue = next.catch(() => undefined);
    return next;
  }

  return { memoryView, applyMemory };
}

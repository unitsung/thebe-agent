import {
  MEMORY_TARGETS,
  METHOD_TOPICS,
  memoryBytes,
  memoryThreat,
  normalizeMemoryEntry,
  type MemoryTarget,
  type MemoryView,
  type MemorySource,
} from "../../../../src/agent/conversation/memory/entries.ts";
import type { AdminApi } from "../../shared/types.ts";

export const categories = [
  "preference",
  "environment",
  "habit",
  "method",
] as const;
export type Category = (typeof categories)[number];
export type MemoryItem = {
  target: MemoryTarget;
  raw: string;
  category: Category;
  topic?: string;
  text: string;
  source: MemorySource;
  hidden: boolean;
};
export type Edit = {
  category: Category;
  topic?: string;
  text: string;
  previous?: MemoryItem;
  deleting?: boolean;
};

function store(value: unknown): value is MemoryView[MemoryTarget] {
  if (!value || typeof value !== "object") return false;
  const { entries, usedBytes, limitBytes, sources, revision } =
    value as Partial<MemoryView[MemoryTarget]>;
  return (
    Array.isArray(entries) &&
    entries.every(
      (text) =>
        typeof text === "string" &&
        !!text &&
        text === normalizeMemoryEntry(text)
    ) &&
    new Set(entries).size === entries.length &&
    typeof limitBytes === "number" &&
    Number.isSafeInteger(limitBytes) &&
    limitBytes > 0 &&
    usedBytes === memoryBytes(entries) &&
    usedBytes <= limitBytes &&
    (revision === undefined ||
      (typeof revision === "string" && /^[a-f0-9]{64}$/.test(revision))) &&
    (sources === undefined ||
      (Array.isArray(sources) &&
        sources.length === entries.length &&
        sources.every((source) =>
          ["owner", "tool", "unknown"].includes(source)
        )))
  );
}

function view(value: unknown): MemoryView {
  if (
    !value ||
    typeof value !== "object" ||
    !("user" in value) ||
    !store(value.user) ||
    !("notes" in value) ||
    !store(value.notes)
  )
    throw new Error("Incompatible response");
  return { user: value.user, notes: value.notes };
}

export async function loadMemory(api: AdminApi) {
  const result = await api("/v1/memory");
  if (result.enabled === false) return null;
  if (result.enabled !== true) throw new Error("Incompatible response");
  return view(result.memory);
}

export function memoryItems(
  memory: MemoryView,
  query = "",
  category = "",
  source = ""
) {
  const term = query.trim().toLowerCase();
  return MEMORY_TARGETS.flatMap((target) =>
    memory[target].entries.map((raw, i): MemoryItem => {
      const method =
        target === "notes" && /^\[method:([^\]]+)\] (.+)$/.exec(raw);
      const habit = target === "notes" && raw.startsWith("[habit] ");
      const hidden = !!memoryThreat(raw);
      return {
        target,
        raw,
        hidden,
        category:
          target === "user"
            ? "preference"
            : method
              ? "method"
              : habit
                ? "habit"
                : "environment",
        topic:
          method && METHOD_TOPICS.includes(method[1]!) ? method[1] : undefined,
        text: hidden ? "" : method ? method[2]! : habit ? raw.slice(8) : raw,
        source: memory[target].sources?.[i] ?? "unknown",
      };
    })
  ).filter(
    (item) =>
      (!category || item.category === category) &&
      (!source || item.source === source) &&
      item.text.toLowerCase().includes(term)
  );
}

export function prepareEdit(memory: MemoryView, edit: Edit) {
  const target = edit.category === "preference" ? "user" : "notes";
  const { entries, revision, limitBytes } = memory[target];
  const text = normalizeMemoryEntry(edit.text);
  const previous = edit.previous;
  if (
    !revision ||
    (previous &&
      (previous.target !== target || !entries.includes(previous.raw)))
  )
    return { error: "changed" } as const;
  if (edit.deleting) {
    if (!previous) return { error: "changed" } as const;
    return {
      target,
      operation: { action: "remove", old_text: previous.raw },
      ifRevision: revision,
    } as const;
  }
  if (!text) return { error: "empty" } as const;
  if (edit.category === "method" && !METHOD_TOPICS.includes(edit.topic ?? ""))
    return { error: "topic" } as const;
  if (edit.category === "environment" && /^\[(?:method:|habit\])/.test(text))
    return { error: "tag" } as const;
  const content =
    edit.category === "method"
      ? `[method:${edit.topic}] ${text}`
      : edit.category === "habit"
        ? "[habit] " + text
        : text;
  if (content === previous?.raw) return { error: "unchanged" } as const;
  if (entries.includes(content)) return { error: "duplicate" } as const;
  const projected = memoryBytes([
    ...entries.filter((entry) => entry !== previous?.raw),
    content,
  ]);
  if (projected > limitBytes) return { error: "full", projected } as const;
  if (
    edit.text.includes("\0") ||
    memoryThreat(content) ||
    memoryThreat(edit.text)
  )
    return { error: "blocked" } as const;
  const operation = previous
    ? { action: "patch", old_text: previous.raw, content }
    : { action: "add", content };
  return { target, operation, ifRevision: revision, projected } as const;
}

export async function saveMemory(
  api: AdminApi,
  memory: MemoryView,
  edit: Edit
) {
  const change = prepareEdit(memory, edit);
  if (change.error) throw new Error(change.error);
  const { target, operation, ifRevision } = change;
  const response = await api("/v1/memory/operations", "POST", {
    target,
    ifRevision,
    operations: [operation],
  });
  if (response.ok !== true) throw new Error("Incompatible response");
  const next = view(response.memory);
  if (
    next[target].revision === ifRevision ||
    !next[target].revision ||
    (edit.previous && next[target].entries.includes(edit.previous.raw)) ||
    ("content" in operation &&
      !next[target].entries.includes(operation.content))
  )
    throw new Error("Incompatible response");
  return next;
}

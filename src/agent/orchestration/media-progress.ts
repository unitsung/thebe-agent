import type { RuntimeMediaJournal } from "../runtime/interface.ts";
import { z } from "zod";
import { hashParameters } from "../security/audit-log.ts";
import { mediaRef, mountedFile, request } from "./media-resume-contract.ts";

const history = "mcp__openstrm__sync_history";
const sync = "mcp__openstrm__sync_status";
const file = "mcp__openlist__fs_get";
const order = "mcp__mediary__movie_status";
export const progressTools = [history, sync, file] as const;
const n = z.int().nonnegative();
const time = z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
const run = z.object({ executionId: mediaRef, startedAt: time });
const snapshot = run.extend({
  task: z.object({ id: mediaRef }),
  status: z.string().regex(/^[a-z_]{1,36}$/),
  total: n,
  done: n,
  failed: n,
  deletedLocal: n,
});
const row = run.extend({ taskId: mediaRef });
const page = z.object({ executions: z.array(row).max(20), total: n });
const target = z.object({
  name: z.string(),
  is_dir: z.literal(false),
  size: n,
  modified: z.string().min(1).max(128),
});
const progress = z.literal("progress");
const lookup = z.discriminatedUnion("provider", [
  z.strictObject({
    intent: progress,
    provider: z.literal("openlist"),
    path: mountedFile,
  }),
  z.strictObject({
    intent: progress,
    provider: z.literal("openstrm"),
    executionId: mediaRef.optional(),
  }),
  z.strictObject({
    intent: progress,
    provider: z.literal("mediary"),
    tmdbId: z.int().positive(),
  }),
]);
export const movieState = z.enum([
  "transferring",
  "publishing",
  "indexed",
  "review_source",
  "review_entry",
  "review_required",
  "transfer_pending",
  "index_pending",
  "submission_unconfirmed",
  "resume_required",
]);
const movie = z.object({
  tmdbId: z.int().positive(),
  year: z.int().positive(),
  status: movieState,
  itemId: mediaRef.optional(),
  size: n.optional(),
});

// Capture only a successfully returned reference, even if the parent script
// stops before its follow-up receipt read. Never journal the write arguments.
export function submittedMediaRead(
  tool: string,
  input: Record<string, unknown>,
  raw: unknown
) {
  if (!raw || typeof raw !== "object" || "error" in raw) return;
  const result = raw as Record<string, unknown>;
  let read: unknown;
  if (tool === "mcp__mediary__acquire" && result.status === "requested")
    read = { intent: "progress", provider: "mediary", runId: result.runId };
  if (
    tool === "mcp__mediary__movie_order" &&
    movieState.safeParse(result.status).success &&
    result.tmdbId === input.tmdbId &&
    result.query === input.query &&
    result.year === input.year
  )
    read = {
      intent: "receipt",
      type: "movie",
      tmdbId: input.tmdbId,
      query: input.query,
      year: input.year,
    };
  if (
    tool === "mcp__episodes__apply" &&
    result.status === "accepted" &&
    result.episode === input.episode
  )
    read = {
      intent: "receipt",
      query: input.title,
      season: input.season,
      episode: input.episode,
    };
  if (
    tool === "mcp__openstrm__sync_start" &&
    result.executionId &&
    ["accepted", "started", "queued", "running", "completed"].includes(
      String(result.status)
    )
  )
    read = {
      intent: "progress",
      provider: "openstrm",
      executionId: result.executionId,
    };
  if (read) return request.safeParse(read).data;
}
export async function serviceProgress(
  args: unknown,
  available: ReadonlySet<string>,
  read: (name: string, params: Record<string, unknown>) => Promise<unknown>,
  results: Record<string, unknown>,
  journal?: Pick<RuntimeMediaJournal, "save">,
  original?: string
) {
  const q = lookup.safeParse(args).data;
  if (!q) return "invalid_request";
  const provider = q.provider;
  function observed(task: unknown, evidence: unknown, identity: unknown) {
    const stamp = hashParameters(identity);
    if (original && stamp !== original) return "target_changed";
    results[provider] = evidence;
    const complete =
      provider === "openlist" ||
      (typeof evidence === "object" &&
        evidence &&
        "status" in evidence &&
        ["indexed", "completed"].includes(String(evidence.status)));
    if (journal && !journal.save(task, stamp, complete ? "checked" : "pending"))
      results.checkpoint = "unavailable";
    return "observed";
  }
  if (q.provider === "openlist") {
    if (!available.has(file)) return "unavailable";
    const item = target.parse(await read(file, { path: q.path }));
    if (item.name !== q.path.split("/").at(-1)) return "target_changed";
    return observed(
      q,
      { filePresent: true, bytes: item.size, playback: "unverified" },
      item
    );
  }
  if (q.provider === "mediary") {
    if (!available.has(order)) return "unavailable";
    const raw = await read(order, { tmdbId: q.tmdbId });
    const stopped = z
      .object({ status: z.enum(["no_order", "configuration_changed"]) })
      .safeParse(raw);
    if (stopped.success) return stopped.data.status;
    const r = movie.parse(raw);
    if (r.tmdbId !== q.tmdbId) return "target_changed";
    if (r.status === "indexed" && (!r.itemId || !r.size)) return "incomplete";
    return observed(
      q,
      { status: r.status, year: r.year, bytes: r.size, playback: "unverified" },
      [r.tmdbId, r.year]
    );
  }
  if (!available.has(sync)) return "unavailable";
  let executionId = q.executionId;
  let latest: z.infer<typeof row> | undefined;
  if (!executionId) {
    if (!available.has(history)) return "unavailable";
    const h = page.parse(await read(history, { limit: 20 }));
    if (h.total !== h.executions.length) return "partial";
    const sorted = h.executions.sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt)
    );
    latest = sorted[0];
    if (!latest) return "empty";
    if (sorted[1]?.startedAt === latest.startedAt)
      return "need_one_matching_reference";
    executionId = latest.executionId;
  }
  const s = snapshot.parse(await read(sync, { executionId, waitSeconds: 0 }));
  if (
    s.executionId !== executionId ||
    (latest &&
      (s.task.id !== latest.taskId || s.startedAt !== latest.startedAt))
  )
    return "target_changed";
  return observed(
    { ...q, executionId },
    {
      status: s.status,
      total: s.total,
      done: s.done,
      failed: s.failed,
      deletedLocal: s.deletedLocal,
    },
    [s.executionId, s.task.id, s.startedAt]
  );
}

import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { McpRegistry } from "../extensions/mcp.ts";
import { service, type MediaEntry } from "./media-resume-contract.ts";
import type { MediaJournal } from "./media-resume.ts";
import { serviceProgress } from "./media-progress.ts";
import { hashParameters, type createAuditLog } from "../security/audit-log.ts";
type Audit = Pick<ReturnType<typeof createAuditLog>, "append">;

// Only status reads may run unattended. In particular, movie_resume is a write.
const reads = new Set([
  "mediary/evidence",
  "mediary/movie_status",
  "episodes/status",
  "episodes/subtitle_status",
  "openlist/fs_get",
  "openstrm/sync_status",
  "cue/status",
]);
type State = NonNullable<MediaEntry["recovery"]>;
const stage = (value: unknown): State => {
  if (["completed", "indexed", "subtitle_indexed"].includes(String(value)))
    return "checked";
  if (
    [
      "queued",
      "claimed",
      "started",
      "running",
      "transferring",
      "publishing",
      "source_ready",
      "index_pending",
      "transfer_pending",
      "subtitle_saved",
    ].includes(String(value))
  )
    return "pending";
  return "review";
};

async function check(
  row: MediaEntry,
  mcp: McpRegistry,
  signal: AbortSignal,
  audit?: Audit
): Promise<State> {
  const q = row.request;
  const provider = service(q);
  const server = mcp.runtimeServers?.().find((s) => s.name === provider);
  if (!server?.enabled || server.exposure === "hidden" || !mcp.invokeToolResult)
    return "pending";
  async function read(tool: string, args: Record<string, unknown>) {
    signal.throwIfAborted();
    const prefix = "mcp__" + provider + "__";
    const name = tool.slice(prefix.length);
    const route = provider + "/" + name;
    if (
      !tool.startsWith(prefix) ||
      !reads.has(route) ||
      server?.disabledTools?.includes(name) ||
      (server?.permission
        ? server.permission !== "read"
        : !server?.readTools?.includes(name))
    )
      throw Error("Read not permitted");
    const started = Date.now();
    // Discovery also discards a failed transport, so the next pass can reconnect.
    const reply = await (async () => {
      if (
        mcp.checkServer &&
        !(await mcp.checkServer(provider))?.some((t) => t.originalName === name)
      )
        return;
      signal.throwIfAborted();
      return mcp.invokeToolResult!("mcp:" + route, args, signal);
    })().catch(() => undefined);
    await audit?.append({
      method: tool,
      source: "media-recovery",
      parameterHash: hashParameters(args),
      responseBytes: reply ? Buffer.byteLength(JSON.stringify(reply)) : 0,
      budgetConsumed: 0,
      redactionFired: false,
      result: !reply || reply.isError ? "error" : "ok",
      durationMs: Date.now() - started,
    });
    if (!reply) throw Error("Unavailable");
    if (reply.isError) throw Error("Status unavailable");
    if (reply.structuredContent) return reply.structuredContent;
    const text = z
      .tuple([
        z.object({ type: z.literal("text"), text: z.string().max(65536) }),
      ])
      .parse(reply.content);
    return z.record(z.string(), z.unknown()).parse(JSON.parse(text[0].text));
  }
  if ("episode" in q) {
    const subtitle = q.intent === "subtitle_receipt";
    const r = await read(
      subtitle ? "mcp__episodes__subtitle_status" : "mcp__episodes__status",
      {
        title: q.query,
        season: q.season,
        episode: q.episode,
        ...(subtitle ? { sourceId: q.sourceId } : {}),
      }
    );
    if (subtitle && r.sourceId !== q.sourceId) return "review";
    if (r.status === "indexed" && !r.sourceId) return "review";
    return stage(r.status);
  }
  if ("runId" in q) {
    const r = await read("mcp__mediary__evidence", { runId: q.runId });
    return r.retained === true &&
      Number.isSafeInteger(r.kept) &&
      Number(r.kept) > 0 &&
      Number.isSafeInteger(r.attempts) &&
      Number(r.attempts) > 0
      ? "checked"
      : "pending";
  }
  if ("ref" in q) {
    const r = await read("mcp__cue__status", { ref: q.ref });
    if (r.ref !== q.ref) return "review";
    return r.verified === true ? "checked" : "pending";
  }
  const results: Record<string, unknown> = {};
  const query =
    "tmdbId" in q
      ? { intent: "progress", provider: "mediary", tmdbId: q.tmdbId }
      : q;
  const status = await serviceProgress(
    query,
    new Set([...reads].map((t) => "mcp__" + t.replace("/", "__"))),
    read,
    results,
    undefined,
    row.identity
  );
  if (status !== "observed") return "review";
  const evidence = z.record(z.string(), z.unknown()).parse(results[provider]);
  if ("year" in q && q.year !== evidence.year) return "review";
  if (provider === "openlist") return row.identity ? "checked" : "review";
  if (
    evidence.failed ||
    (evidence.status === "completed" && evidence.done !== evidence.total)
  )
    return "review";
  return stage(evidence.status);
}

export function startMediaRecovery(
  journal: MediaJournal,
  mcp: McpRegistry,
  audit?: Audit
) {
  const stop = new AbortController();
  async function run() {
    // The pipeline has its own persistent advancer. Do not race it or pick up new turns.
    let pending = journal
      .pending()
      .filter((row) => service(row.request) !== "pipeline");
    for (const ms of [0, 5000, 30000]) {
      if (!pending.length) return;
      if (ms) await delay(ms, undefined, { signal: stop.signal, ref: false });
      const next: MediaEntry[] = [];
      for (const row of pending) {
        stop.signal.throwIfAborted();
        if (
          !journal
            .pending()
            .some((r) => hashParameters(r) === hashParameters(row))
        )
          continue;
        const signal = AbortSignal.any([
          stop.signal,
          AbortSignal.timeout(15000),
        ]);
        const state = await check(row, mcp, signal, audit).catch(
          () => "pending" as const
        );
        stop.signal.throwIfAborted();
        const updated = journal.finish(row, signal.aborted ? "pending" : state);
        if (updated?.recovery === "pending") next.push(updated);
      }
      pending = next;
    }
  }
  const done = run().catch(() => {
    /* A corrupt journal cannot authorize work or block startup. */
  });
  return {
    done,
    async stop() {
      stop.abort();
      await done;
    },
  };
}

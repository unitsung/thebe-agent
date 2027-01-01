import type { NormalizedEvent, RuntimeSession } from "../../runtime/index.ts";
import type { SubagentProfile } from "./catalog.ts";
import type { PublishListing } from "../../capabilities/inspections/listing-cards.ts";
import { appendActivity, type ActivityRun } from "./activity.ts";

export type SubagentExecutionRun = ActivityRun & {
  publishListing?: PublishListing;
  cancelRequested: boolean;
  profile: SubagentProfile;
  background: boolean;
  nextActivityId: number;
};

export type SubagentSessionFactory = (input: {
  background: boolean;
  canContinue: () => boolean;
  publishListing?: PublishListing;
  runId: string;
  parentSessionId: string;
  profile: SubagentProfile;
}) => Promise<RuntimeSession>;

export type SubagentExecutionDeps = {
  now: () => Date;
  createSession: SubagentSessionFactory;
  emitToParent?: (parentSessionId: string, event: NormalizedEvent) => void;
  rejectPendingPermission?: (permissionId: string) => boolean;
  sessions: Map<string, RuntimeSession>;
  pendingByRun: Map<string, Set<string>>;
  appendActivity: (
    run: SubagentExecutionRun,
    activity: Parameters<typeof appendActivity>[1],
    merge?: boolean
  ) => void;
  recordEvent: (run: SubagentExecutionRun, event: NormalizedEvent) => void;
  notify: (run: SubagentExecutionRun, event?: NormalizedEvent) => void;
  onSnapshot?: (run: SubagentExecutionRun) => void | Promise<void>;
  captureUsage?: (
    run: SubagentExecutionRun,
    session: RuntimeSession
  ) => Promise<void> | void;
  finish: (run: SubagentExecutionRun) => Promise<void>;
  onFinished: (run: SubagentExecutionRun) => void;
};

/** Executes exactly one ephemeral child and returns only its retained record. */
export async function executeSubagentRun(
  run: SubagentExecutionRun,
  deps: SubagentExecutionDeps
): Promise<void> {
  let session: RuntimeSession | undefined;
  let unsubscribe: (() => void) | undefined;
  let maxTurnsReached = false;
  const tokenLimit = run.profile.maxTokens;
  let budgetError: string | undefined;
  const pending = new Set<string>();
  deps.pendingByRun.set(run.runId, pending);
  try {
    run.status = "running";
    run.startedAt = deps.now().toISOString();
    deps.appendActivity(run, { kind: "status", title: "running" });
    await deps.onSnapshot?.(run);
    deps.notify(run);
    session = await deps.createSession({
      background: run.background,
      canContinue: () =>
        !run.cancelRequested && !budgetError && run.turns < run.maxTurns,
      publishListing: run.publishListing,
      runId: run.runId,
      parentSessionId: run.parentSessionId,
      profile: run.profile,
    });
    deps.sessions.set(run.runId, session);
    if (run.cancelRequested) {
      await session.abort();
      run.status = "cancelled";
      return;
    }
    const usage = session.usage;
    if (tokenLimit && !usage)
      throw new Error("Expert token accounting unavailable");
    let cursor = tokenLimit ? usage?.cursor() : undefined;
    let consumed = 0;
    unsubscribe = session.subscribe((event) => {
      if (event.type === "turn_end") {
        run.turns += 1;
        if (tokenLimit && usage && !budgetError) {
          // The provider reports actual usage after each turn. Cache reads
          // do not consume the budget, matching background accounting.
          try {
            const entries = usage.since(cursor);
            cursor = usage.cursor();
            if (!entries.length) throw new Error("Missing usage");
            for (const { tokens } of entries) {
              if (
                ![tokens.input, tokens.output, tokens.cacheWrite].every(
                  (count) => Number.isSafeInteger(count) && count >= 0
                )
              )
                throw new Error("Invalid usage");
              consumed += tokens.input + tokens.output + tokens.cacheWrite;
            }
            if (!Number.isSafeInteger(consumed) || consumed < 0)
              throw new Error("Invalid usage");
            deps.appendActivity(run, {
              kind: "status",
              title: "token_budget",
              detail: `${consumed} / ${tokenLimit}`,
            });
            if (consumed >= tokenLimit)
              budgetError = `Expert reached its ${tokenLimit}-token budget`;
          } catch {
            budgetError = "Expert token accounting unavailable";
          }
          if (budgetError) void session?.abort().catch(() => {});
        }
        if (!budgetError && run.turns >= run.maxTurns && !maxTurnsReached) {
          maxTurnsReached = true;
          run.turnLimitReached = true;
          void session?.abort().catch(() => {});
        }
      }
      if (event.type === "permission_requested") {
        pending.add(event.permissionId);
        deps.emitToParent?.(run.parentSessionId, event);
      }
      deps.recordEvent(run, event);
      deps.notify(run, event);
    });
    await session.prompt(run.task);
    if (tokenLimit && !run.turns)
      budgetError = "Expert token accounting unavailable";
    if (budgetError) throw new Error(budgetError);
    run.result = session.lastAssistantText().trim();
    run.responseText = run.responseText || run.result || undefined;
    run.status = run.cancelRequested ? "cancelled" : "completed";
    if (maxTurnsReached && !run.result && !run.cancelRequested) {
      run.status = "failed";
      run.error = `subagent reached its ${run.maxTurns}-turn limit`;
    }
  } catch (error) {
    if (run.cancelRequested) run.status = "cancelled";
    else if (budgetError) {
      run.status = "failed";
      run.error = budgetError;
    } else if (maxTurnsReached) {
      run.turnLimitReached = true;
      run.status = "failed";
      run.result = session?.lastAssistantText().trim() || undefined;
      run.error = `subagent reached its ${run.maxTurns}-turn limit`;
    } else {
      run.status = "failed";
      run.error = error instanceof Error ? error.message : String(error);
    }
  } finally {
    unsubscribe?.();
    for (const permissionId of pending)
      deps.rejectPendingPermission?.(permissionId);
    deps.pendingByRun.delete(run.runId);
    deps.sessions.delete(run.runId);
    if (session) {
      try {
        await deps.captureUsage?.(run, session);
      } catch {
        // Usage accounting must not change a child's terminal result.
      }
    }
    session?.dispose();
    run.finishedAt = deps.now().toISOString();
    deps.appendActivity(run, { kind: "status", title: run.status });
    await deps.finish(run);
    deps.notify(run);
    deps.onFinished(run);
  }
}

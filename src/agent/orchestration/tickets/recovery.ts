import type { createGoalApi } from "../executors/service.ts";
import type { JobBook } from "../../capabilities/pipeline/job-runner.ts";
import type { GoalRun } from "../../types.ts";
import type { StoredGoalEvent } from "../../store.ts";
import type { MandateRevalidation } from "./mandate.ts";
import type { TicketStore } from "./store.ts";
import type { Ticket } from "./types.ts";

type GoalLookup = Pick<
  ReturnType<typeof createGoalApi>,
  "getGoal" | "listGoals"
>;

export async function findTicketGoal(
  ticket: Ticket,
  goals: GoalLookup
): Promise<GoalRun | undefined> {
  const id = ticket.links.legacyGoalId;
  if (!id) return undefined;
  return (
    goals.getGoal(id) ??
    (await goals.listGoals()).find((run) => run.thebeSessionId === id)
  );
}

export async function isTicketLive(
  ticket: Ticket,
  goals: GoalLookup
): Promise<boolean> {
  const goal = await findTicketGoal(ticket, goals);
  return (
    goal?.status === "running" ||
    goal?.status === "pausing" ||
    goal?.status === "paused"
  );
}

type TicketRecoveryLookup = (goalId: string) => Promise<{
  goalRun?: GoalRun;
  goalEvents?: StoredGoalEvent[];
}>;

export async function recoverTicketExecution({
  tickets,
  pipeline,
  goals,
  lookup,
  revalidateMandate,
  now,
}: {
  tickets: Pick<
    TicketStore,
    "list" | "getByGoal" | "recoverAssignment" | "updateAssignment"
  >;
  pipeline?: Pick<JobBook, "recoverPlacements" | "status">;
  goals: Pick<ReturnType<typeof createGoalApi>, "restoreGoal" | "resumeGoal">;
  lookup: TicketRecoveryLookup;
  revalidateMandate: (goalId: string) => Promise<MandateRevalidation>;
  now: () => Date;
}): Promise<void> {
  try {
    // Reconcile external writes before allowing an interrupted checkpoint to run again.
    await pipeline?.recoverPlacements();
  } catch {
    // The persisted dispatch marker still prevents an uncertain placement from being sent twice.
  }
  await recoverInterruptedTicketGoals({
    tickets,
    lookup,
    restore: goals.restoreGoal,
    revalidate: async (goalId) => {
      const ticket = await tickets.getByGoal(goalId);
      const waitingForPlacement = pipeline
        ?.status()
        .some(
          (job) =>
            job.ticketId === ticket?.id &&
            job.placement &&
            (job.placement.stoppedAt ||
              ["pending", "dispatching", "uncertain", "denied"].includes(
                job.placement.state
              ))
        );
      if (waitingForPlacement) {
        return { allowed: false, reason: "Placement is awaiting an operator" };
      }
      return revalidateMandate(goalId);
    },
    resume: async (goalId, goal, ticketId) => {
      const assignment = await tickets.recoverAssignment(ticketId, {
        executorId: goalId,
        executorCreatedAt: goal.createdAt,
        acceptedAssignmentId: goal.recoveryAssignmentId,
        at: now().toISOString(),
      });
      if (!assignment) throw new Error("Ticket disappeared during recovery");
      const resumed = await goals.resumeGoal(goalId, assignment.id);
      if (resumed.recoveryAssignmentId === assignment.id) {
        await tickets.updateAssignment(ticketId, assignment.id, {
          state: "running",
          startedAt: assignment.createdAt,
        });
      }
    },
  }).catch(() => {
    // A store failure must not prevent Core from serving the operator.
  });
}

type RecoverableTicketGoal = {
  ticketId: string;
  goalId: string;
};

/**
 * Resumes Ticket Goals that were mid-checkpoint when the previous Core process ended. It never
 * resumes work that a person paused, stopped, or that is waiting for an answer or review; those are
 * deliberate states, not an interruption. A Goal whose Mandate no longer revalidates stays paused.
 * A `pausing` Goal is restored into its paused state but is never resumed.
 */
export async function recoverInterruptedTicketGoals(options: {
  tickets: Pick<TicketStore, "list">;
  lookup: TicketRecoveryLookup;
  restore: (goal: GoalRun, events?: StoredGoalEvent[]) => void;
  revalidate: (goalId: string) => Promise<MandateRevalidation>;
  resume: (goalId: string, goal: GoalRun, ticketId: string) => Promise<unknown>;
  onError?: (goalId: string, error: unknown) => void;
}): Promise<RecoverableTicketGoal[]> {
  const recovered: RecoverableTicketGoal[] = [];
  for (const ticket of await options.tickets.list()) {
    const goalId = ticket.links.legacyGoalId;
    if (!goalId) continue;
    let meta: Awaited<ReturnType<typeof options.lookup>>;
    try {
      meta = await options.lookup(goalId);
    } catch (error) {
      options.onError?.(goalId, error);
      continue;
    }
    const goal = meta.goalRun;
    if (!goal || goal.executor !== "ticket") continue;
    if (goal.status !== "running" && goal.status !== "pausing") continue;
    // `pausing` is a person's (or Watchdog's) deliberate pause in flight, not an interruption.
    // Restoring it keeps the Goal paused where the view can show it; resuming would undo the pause.
    const interrupted =
      goal.status === "running" && !goal.stopRequested && !goal.attention;
    try {
      options.restore(goal, meta.goalEvents);
      if (!interrupted) continue;
      const revalidation = await options.revalidate(goalId);
      if (!revalidation.allowed) continue;
      await options.resume(goalId, goal, ticket.id);
      recovered.push({ ticketId: ticket.id, goalId });
    } catch (error) {
      // A resumed run that cannot start stays paused; the Ticket view shows why instead of
      // silently retrying forever.
      options.onError?.(goalId, error);
    }
  }
  return recovered;
}

import type { CreateSessionInput } from "../../interface.ts";
import type { createGoalApi } from "../../orchestration/executors/service.ts";
import { ticketIdFor } from "../../orchestration/tickets/helpers.ts";
import { inferScope } from "../../orchestration/tickets/mandate.ts";
import { findTicketGoal } from "../../orchestration/tickets/recovery.ts";
import type { TicketStore } from "../../orchestration/tickets/store.ts";
import { executorTask, EXECUTOR_CRITERION } from "./executor-task.ts";
import { DEFAULT_BACKLOG_AGE_MS, type AcceptEval } from "./service.ts";

function resourceThread(thread: string) {
  return thread.startsWith("resource:") ? thread : "resource:" + thread;
}

export function createEvalTickets({
  tickets,
  goals,
  createSession,
  servicesForResource,
  now,
}: {
  tickets: Pick<TicketStore, "get" | "list" | "recordAccepted">;
  goals: Pick<
    ReturnType<typeof createGoalApi>,
    "getGoal" | "listGoals" | "startGoal"
  >;
  createSession(input: CreateSessionInput): Promise<{ thebeSessionId: string }>;
  servicesForResource(kind: string): readonly string[];
  now(): Date;
}) {
  async function threadTickets(thread: string) {
    const since = now().getTime() - DEFAULT_BACKLOG_AGE_MS;
    const resource = resourceThread(thread);
    const rows = (await tickets.list()).filter(
      (ticket) =>
        ticket.subscriptions.some(
          (subscription) => resourceThread(subscription) === resource
        ) && Date.parse(ticket.createdAt) >= since
    );
    return rows.map((ticket) => ({
      title: ticket.title,
      at: ticket.createdAt,
      state:
        (ticket.links.legacyGoalId
          ? goals.getGoal(ticket.links.legacyGoalId)?.status
          : undefined) ?? "unknown",
    }));
  }

  const accept: AcceptEval = async (input) => {
    const ticketId = ticketIdFor(input.evalId);
    const intent = input.assessment.intent ?? `Handle ${input.thread}`;
    const scope = inferScope(input.triggers, servicesForResource);
    const existing = await tickets.get(ticketId);
    let goalId = existing?.links.legacyGoalId;
    if (existing && goalId) {
      // A crash after recording the Ticket may have left its executor unstarted.
      if (await findTicketGoal(existing, goals)) return { ticketId, goalId };
    } else {
      // Persist the Ticket before starting its executor so the first write sees the Mandate.
      const { thebeSessionId } = await createSession({
        title: intent,
        labels: { kind: "goal", ticketId },
        setActive: false,
      });
      goalId = thebeSessionId;
      await tickets.recordAccepted({
        evalId: input.evalId,
        decisionId: input.decisionId,
        thread: input.thread,
        at: input.at,
        title: intent,
        requester: input.triggers[0]?.source ?? input.thread,
        policyVersion: input.policyVersion,
        matchedRuleIds: input.assessment.matchedRuleIds,
        scope,
        triggers: input.triggers,
        intent,
        goalId,
      });
    }
    await goals.startGoal({
      thebeSessionId: goalId,
      goal: executorTask({
        intent,
        rules: input.policy.rules.filter((rule) =>
          input.assessment.matchedRuleIds.includes(rule.id)
        ),
        triggers: input.triggers,
        scope,
        ...(input.preparation ? { preparation: input.preparation } : {}),
      }),
      criteria: [EXECUTOR_CRITERION],
      executor: "ticket",
    });
    return { ticketId, goalId };
  };

  return { threadTickets, accept };
}

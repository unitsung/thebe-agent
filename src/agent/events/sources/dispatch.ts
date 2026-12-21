import type { CorrelationStore } from "../correlations.ts";
import type { EvalDispositionStore } from "../eval/disposition-store.ts";
import type { EvalService } from "../eval/service.ts";
import type { TriggerStore } from "./store.ts";
import type { Trigger } from "./types.ts";

export function createTriggerDispatch(options: {
  triggers: Pick<TriggerStore, "get" | "list">;
  correlations: Pick<CorrelationStore, "record">;
  dispositions: Pick<EvalDispositionStore, "listTriggerRequeues">;
  eval: Pick<EvalService, "enqueue" | "recover" | "requeue">;
  ticketsReady(): Promise<void>;
  attachTrigger(trigger: Trigger): Promise<string[]>;
  enqueueResident(triggers: readonly Trigger[]): Promise<void>;
}) {
  async function dispatch(batch: readonly Trigger[] | "replay"): Promise<void> {
    // Restored executors must be visible before matching live Ticket subscriptions.
    await options.ticketsReady().catch(() => {});
    const triggers = batch === "replay" ? await options.triggers.list() : batch;
    await options.correlations.record(triggers);
    const unattached: Trigger[] = [];
    const explicit: Trigger[] = [];
    for (const trigger of triggers) {
      if (trigger.admission === "ignore") continue;
      // An addressed request belongs to the Main Session even on a subscribed Thread.
      if (trigger.admission === "explicit") {
        explicit.push(trigger);
      } else if ((await options.attachTrigger(trigger)).length === 0) {
        unattached.push(trigger);
      }
    }
    const resident = [...unattached, ...explicit].sort((a, b) =>
      a.at.localeCompare(b.at)
    );
    if (batch === "replay") {
      await options.eval.recover(unattached);
      await options.enqueueResident(resident);
    } else {
      if (unattached.length) options.eval.enqueue(unattached);
      if (resident.length)
        await options.enqueueResident(resident).catch(() => {});
    }
  }

  async function recoverRequeues(): Promise<void> {
    const requeues = await options.dispositions.listTriggerRequeues();
    for (const requeue of requeues) {
      const trigger = await options.triggers.get(requeue.triggerId);
      if (trigger) {
        await options.correlations.record([trigger]);
        options.eval.requeue(trigger, requeue.id);
      }
    }
  }

  return { dispatch, recoverRequeues };
}

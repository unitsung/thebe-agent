import type {
  ExtensionAPI,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import type { ThebeSessionContext } from "../../../agent/runtime/interface.ts";

type ProviderActivity = NonNullable<ThebeSessionContext["providerActivity"]>;
const activity = new WeakMap<SessionManager, ProviderActivity>();

export function providerActivityFor(manager: SessionManager) {
  const current = activity.get(manager);
  return current && { ...current };
}

export function createProviderObserver(manager: SessionManager) {
  const stats: ProviderActivity = { responses: 0, errors: 0, rateLimited: 0 };
  activity.set(manager, stats);
  return (pi: ExtensionAPI) => {
    let started: number | undefined;
    pi.on("after_provider_response", ({ status }) => {
      stats.responses++;
      stats.lastStatus = status;
      if (status >= 400) stats.errors++;
      if (status === 429) stats.rateLimited++;
    });
    pi.on("turn_start", () => {
      started = performance.now();
      delete stats.lastFirstTextMs;
    });
    pi.on("message_update", ({ assistantMessageEvent: part }) => {
      if (
        started === undefined ||
        part.type !== "text_delta" ||
        !part.delta.trim()
      )
        return;
      stats.lastFirstTextMs = Math.round(performance.now() - started);
      started = undefined;
    });
    pi.on("turn_end", () => {
      started = undefined;
    });
  };
}

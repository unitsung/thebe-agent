import type { AdminApi, Json } from "../../shared/types.ts";
import { sessionPath } from "./sessions/core.ts";

function record(value: unknown): Json | undefined {
  if (value && typeof value === "object" && !Array.isArray(value))
    return value as Json;
}

export function count(value: unknown) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
    return value;
}

// Project only the counters used by SessionTools. The runtime ID, file path and
// session name are private metadata and are never part of the view state.
export async function readSessionUsage(api: AdminApi, sessionId: string) {
  const data = await api(sessionPath(sessionId) + "/context");
  const context = record(data.contextUsage);
  const used = count(context?.usedTokens);
  const max = count(context?.maxTokens);
  if (
    used === undefined ||
    !max ||
    (data.thebeSessionId !== undefined && data.thebeSessionId !== sessionId)
  )
    throw new Error("Incompatible response");

  const stats = record(data.sessionStats);
  const tokens = record(stats?.tokens);
  const price = record(data.estimatedCost);
  const amount = price?.amount;
  const currency = price?.currency;
  // Core also returns zero when the runtime provides no price.
  const cost =
    typeof amount === "number" &&
    Number.isFinite(amount) &&
    amount > 0 &&
    typeof currency === "string" &&
    /^[A-Z]{3}$/.test(currency)
      ? { amount, currency }
      : undefined;
  return {
    used,
    max,
    percent: Math.min(100, Math.round((used / max) * 100)),
    nearThreshold: record(data.compaction)?.nearThreshold === true,
    firstTextMs: count(record(data.providerActivity)?.lastFirstTextMs),
    messages: count(stats?.totalMessages),
    tools: count(stats?.toolCalls),
    total: count(tokens?.total),
    input: count(tokens?.input),
    output: count(tokens?.output),
    cacheRead: count(tokens?.cacheRead),
    cacheWrite: count(tokens?.cacheWrite),
    cost,
  };
}

export type SessionUsage = Awaited<ReturnType<typeof readSessionUsage>>;

import {
  eventSource,
  matchesEvent,
  type EventKind,
} from "../../../../src/agent/events/eval/event-rules.ts";
import { memoryThreat } from "../../../../src/agent/conversation/memory/entries.ts";
import type {
  AcceptMode,
  PolicyRule,
} from "../../../../src/agent/events/eval/types.ts";
import type { Json, AdminApi } from "../../shared/types.ts";
import { budgetPeriods } from "../../shared/budget.ts";
import { field } from "../tasks/catalog.ts";

export type Copy = (zh: string, en: string) => string;
export type Policy = {
  acceptMode: AcceptMode;
  revision: number;
  rules: PolicyRule[];
  editable: boolean;
};

function valid(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
}

export function policy(json: Json): Policy {
  const { acceptMode, revision, rules } = json;
  if (
    !valid(revision) ||
    !Array.isArray(rules) ||
    (acceptMode !== "off" && acceptMode !== "auto" && acceptMode !== "observe")
  )
    throw new Error("Incompatible response");
  const rows = rules.map((item) => {
    const { id, text } = field(item);
    if (
      typeof id !== "string" ||
      !id ||
      typeof text !== "string" ||
      !text.trim()
    )
      throw new Error("Incompatible response");
    return { id, text };
  });
  return {
    acceptMode,
    revision,
    rules: rows,
    editable:
      json.eventConditions === 1 &&
      !rows.some((rule) => memoryThreat(rule.text)),
  };
}

export function validateRule(current: Policy, text: string, id?: string) {
  if (!text.trim() || text.length > 500 || memoryThreat(text)) return "invalid";
  if (!id && current.rules.length >= 20) return "limit";
  if (current.rules.some((rule) => rule.id !== id && rule.text === text))
    return "duplicate";
  if (current.rules.some((rule) => rule.id === id && rule.text === text))
    return "unchanged";
}

export async function saveRules(
  api: AdminApi,
  current: Policy,
  change: { id?: string; text?: string }
) {
  const { id, text } = change;
  if (
    !current.editable ||
    (id && !current.rules.some((r) => r.id === id)) ||
    (!id && !text) ||
    (text !== undefined && validateRule(current, text, id))
  )
    throw new Error("Invalid rule");
  const rules = current.rules.flatMap((r) =>
    r.id !== id ? [r.text] : text ? [text] : []
  );
  if (!id && text) rules.push(text);
  const next = policy(
    await api("/v1/policy", "PUT", {
      rules,
      expectedRevision: current.revision,
    })
  );
  if (
    next.revision !== current.revision + 1 ||
    next.acceptMode !== current.acceptMode ||
    next.rules.length !== rules.length ||
    next.rules.some((r, i) => r.text !== rules[i])
  )
    throw new Error("Incompatible response");
  return next;
}

function budget(json: Json): {
  dailyTokens: number;
  remainingTokens: number;
  paused: boolean;
  periods?: ReturnType<typeof budgetPeriods>;
} {
  const { dailyTokens, remainingTokens, paused, periods } = field(json.budget);
  if (
    !valid(dailyTokens) ||
    !valid(remainingTokens) ||
    remainingTokens > dailyTokens ||
    paused !== (remainingTokens === 0)
  )
    throw new Error("Incompatible response");
  return {
    dailyTokens,
    remainingTokens,
    paused,
    periods: budgetPeriods(periods),
  };
}

function sources(json: Json) {
  if (
    json.ok === true &&
    json.sources === undefined &&
    Array.isArray(json.capabilities) &&
    !json.capabilities.includes("sources")
  )
    return new Map<string, never>();
  if (!Array.isArray(json.sources)) throw new Error("Incompatible response");
  return new Map(
    json.sources.map((item) => {
      const { id, state } = field(item);
      if (
        typeof id !== "string" ||
        (state !== "healthy" && state !== "starting" && state !== "failing")
      )
        throw new Error("Incompatible response");
      return [id, state] as const;
    })
  );
}

// Adapted from the Web Next decision inbox. Historical text belongs to the
// decision, even if the same rule was subsequently edited or removed.
type DecisionView = {
  id: string;
  intent?: string;
  reason: string;
  at: string;
  outcome: string;
  candidate?: boolean;
  dismissed?: boolean;
  wouldAccept?: boolean;
  ticketId?: string;
  acceptedTicketId?: string;
  attachedTicketId?: string;
  matchedRules?: PolicyRule[];
  matchedRuleIds?: string[];
};

export function decisionTitle(item: DecisionView): string {
  return item.intent || item.reason || item.id;
}
export function matchedRuleTexts(item: DecisionView): string[] {
  return (
    item.matchedRules?.map((rule) => rule.text.trim()).filter(Boolean) ?? []
  );
}

function history(json: Json) {
  if (!Array.isArray(json.decisions)) throw new Error("Incompatible response");
  return json.decisions.map((item) => {
    const row = field(item) as DecisionView;
    if (
      typeof row.id !== "string" ||
      typeof row.reason !== "string" ||
      typeof row.at !== "string" ||
      !Number.isFinite(Date.parse(row.at)) ||
      !["accept", "unavailable", "stop", "ignore"].includes(row.outcome) ||
      [
        row.intent,
        row.ticketId,
        row.acceptedTicketId,
        row.attachedTicketId,
      ].some((x) => x !== undefined && typeof x !== "string") ||
      (row.matchedRules !== undefined &&
        (!Array.isArray(row.matchedRules) ||
          row.matchedRules.some((r) => typeof r?.text !== "string"))) ||
      (row.matchedRuleIds !== undefined &&
        (!Array.isArray(row.matchedRuleIds) ||
          row.matchedRuleIds.some((id) => typeof id !== "string")))
    )
      throw new Error("Incompatible response");
    return row;
  });
}

export async function readEvents(api: AdminApi) {
  const [policyData, limits, health, decisions] = await Promise.all([
    api("/v1/policy").then(policy),
    api("/v1/usage/summary")
      .then(budget)
      .catch(() => undefined),
    api("/v1/health")
      .then(sources)
      .catch(() => undefined),
    api("/v1/decisions?limit=100")
      .then(history)
      .catch(() => undefined),
  ]);
  return { policy: policyData, limits, health, decisions };
}
export type EventsData = Awaited<ReturnType<typeof readEvents>>;

export function dryRun(
  data: EventsData,
  paused: boolean,
  text: string,
  kind: EventKind,
  name: string
) {
  const download = kind === "download.completed";
  const source = eventSource(kind);
  const matches = matchesEvent(text, {
    source,
    kind,
    resource: {
      kind: download ? "download" : "container",
      id: download ? name + ":sample" : name,
    },
  });
  if (!matches) return "miss";
  if (paused) return "paused";
  if (data.policy.acceptMode === "off") return "off";
  if (!data.health || !data.limits) return "unknown";
  if (data.health.get(source) !== "healthy") return "source";
  if (data.limits.paused) return "budget";
  return data.policy.acceptMode;
}

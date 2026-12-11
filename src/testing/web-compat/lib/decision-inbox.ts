/** Types and pure helpers for the proactive inbox (Eval policy and Decisions). */

export type AcceptMode = "off" | "observe" | "auto";

export type PolicyRule = { id?: string; text: string };

export type PolicyModel = { providerId: string; modelId: string };

export type PolicyView = {
  rules: PolicyRule[];
  acceptMode: AcceptMode;
  model?: PolicyModel;
  revision: number;
  updatedAt?: string;
  modes?: string[];
};

export type DecisionView = {
  id: string;
  intent?: string;
  reason: string;
  at: string;
  outcome: string;
  wouldAccept?: boolean;
  matchedRules?: PolicyRule[];
  matchedRuleIds?: string[];
  candidate?: boolean;
  dismissed?: boolean;
  dismissedAt?: string;
  acceptedTicketId?: string;
  attachedTicketId?: string;
  notTakenOn?: string;
  unavailableReason?: string;
};

/** The Decisions that still need a person: positive, not yet taken on, not dismissed. */
export function pendingDecisions(
  decisions: readonly DecisionView[]
): DecisionView[] {
  return decisions.filter(
    (item) => item.candidate === true && item.dismissed !== true
  );
}

/** The one line that best says what a Decision proposes. */
export function decisionTitle(item: DecisionView): string {
  return item.intent || item.reason || item.id;
}

/** The rule texts a Decision matched, in the order Core recorded them. */
export function matchedRuleTexts(item: DecisionView): string[] {
  if (item.matchedRules?.length) {
    return item.matchedRules.map((rule) => rule.text.trim()).filter(Boolean);
  }
  return [];
}

/** `default` (or an empty choice) means Core's default model. */
export function parsePolicyModel(choice: string): PolicyModel | null {
  if (!choice || choice === "default") return null;
  const index = choice.indexOf("/");
  if (index <= 0 || index === choice.length - 1) return null;
  return {
    providerId: choice.slice(0, index),
    modelId: choice.slice(index + 1),
  };
}

export function policyModelChoice(model?: PolicyModel): string {
  return model ? `${model.providerId}/${model.modelId}` : "default";
}

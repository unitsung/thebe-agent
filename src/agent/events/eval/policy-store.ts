import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeFileAtomic } from "../../../atomic-write.ts";
import { parseEventRule } from "./event-rules.ts";
import { key } from "../../orchestration/tickets/helpers.ts";
import { classifierModel } from "./classifier-schema.ts";
import type { AcceptMode, Policy, PolicyRule } from "./types.ts";

export const MAX_RULES = 20;
export const MAX_RULE_LENGTH = 500;

export type PolicyInput = {
  expectedRevision?: unknown;
  rules?: unknown;
  acceptMode?: unknown;
  model?: unknown;
  classifier?: unknown;
};

export class PolicyError extends Error {}
export class PolicyConflict extends PolicyError {}

export type PolicyStore = {
  get(): Promise<Policy>;
  set(input: PolicyInput): Promise<Policy>;
};

export function createPolicyStore(options: {
  dir?: string;
  now: () => Date;
}): PolicyStore {
  let current: Policy | undefined;
  const file = options.dir ? join(options.dir, "policy.json") : undefined;

  let initial: Promise<Policy> | undefined;
  function load() {
    return current ? Promise.resolve(current) : (initial ??= readInitial());
  }
  async function readInitial(): Promise<Policy> {
    if (file) {
      try {
        current = JSON.parse(await readFile(file, "utf8")) as Policy;
        if (current.classifier !== undefined) {
          const parsed = classifierModel.safeParse(current.classifier);
          if (parsed.success) current.classifier = parsed.data;
          else delete current.classifier;
        }
        return current;
      } catch {
        // No saved policy yet, or it is unreadable: start from the default.
      }
    }
    current = {
      rules: [],
      acceptMode: "observe",
      revision: 0,
      updatedAt: options.now().toISOString(),
    };
    return current;
  }

  async function save(input: PolicyInput) {
    const before = await load();
    if (
      input.expectedRevision !== undefined &&
      input.expectedRevision !== before.revision
    )
      throw new PolicyConflict("Policy changed. Reload before editing.");
    let classifier = before.classifier;
    if (input.classifier === null) classifier = undefined;
    else if (input.classifier !== undefined) {
      const parsed = classifierModel.safeParse(input.classifier);
      if (!parsed.success)
        throw new PolicyError(
          "classifier needs providerId and modelId (or null to disable)"
        );
      classifier = parsed.data;
    }
    const next: Policy = {
      ...(classifier ? { classifier } : {}),
      rules: input.rules === undefined ? before.rules : parseRules(input.rules),
      acceptMode:
        input.acceptMode === undefined
          ? before.acceptMode
          : parseMode(input.acceptMode),
      ...(input.model === undefined
        ? before.model
          ? { model: before.model }
          : {}
        : input.model === null
          ? {}
          : { model: parseModel(input.model) }),
      revision: before.revision + 1,
      updatedAt: options.now().toISOString(),
    };
    if (file && options.dir) {
      await mkdir(options.dir, { recursive: true });
      await writeFileAtomic(file, JSON.stringify(next) + "\n", { mode: 0o600 });
    }
    current = next;
    return next;
  }

  let queued = Promise.resolve();
  return {
    get: () => queued.then(load),
    set(input) {
      const operation = queued.then(() => save(input));
      queued = operation.then(
        () => undefined,
        () => undefined
      );
      return operation;
    },
  };
}

/**
 * What a Decision records as the policy it was made under: the rules, the mode, the model and which
 * Sources were on. Changing only the shadow classifier must not change a Mandate or deduplication key.
 */
export function policyVersion(policy: Policy, sources: string): string {
  return key(
    "policy",
    JSON.stringify({
      rules: policy.rules.map((rule) => rule.text),
      mode: policy.acceptMode,
      model: policy.model ?? null,
      sources,
    })
  );
}

function parseRules(value: unknown): PolicyRule[] {
  if (!Array.isArray(value))
    throw new PolicyError("rules must be a list of strings");
  if (value.length > MAX_RULES)
    throw new PolicyError(`at most ${MAX_RULES} rules`);
  const rules: PolicyRule[] = [];
  for (const entry of value) {
    const text =
      typeof entry === "string" ? entry : (entry as { text?: unknown })?.text;
    if (typeof text !== "string" || !text.trim()) {
      throw new PolicyError("each rule must be a non-empty string");
    }
    const trimmed = text.trim();
    if (trimmed.startsWith("[event ") && !parseEventRule(trimmed))
      throw new PolicyError("Invalid event condition.");
    if (trimmed.length > MAX_RULE_LENGTH) {
      throw new PolicyError(`a rule is at most ${MAX_RULE_LENGTH} characters`);
    }
    if (rules.some((rule) => rule.text === trimmed)) continue;
    rules.push({ id: key("rule", trimmed).slice(0, 12), text: trimmed });
  }
  return rules;
}

function parseMode(value: unknown): AcceptMode {
  if (value === "off" || value === "observe" || value === "auto") return value;
  throw new PolicyError("acceptMode must be off, observe or auto");
}

function parseModel(value: unknown): { providerId: string; modelId: string } {
  const row = value as { providerId?: unknown; modelId?: unknown } | null;
  if (
    !row ||
    typeof row.providerId !== "string" ||
    typeof row.modelId !== "string" ||
    !row.providerId ||
    !row.modelId
  ) {
    throw new PolicyError(
      "model needs providerId and modelId (or null for Core's default)"
    );
  }
  return { providerId: row.providerId, modelId: row.modelId };
}

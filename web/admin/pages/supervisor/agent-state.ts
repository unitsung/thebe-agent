import type { AdminApi, Json } from "../../shared/types.ts";
import { MAX_AGENT_INSTRUCTIONS_BYTES } from "../../../../src/agent/settings/instructions.ts";
import {
  parseIdentity,
  type AgentIdentity,
} from "../../../../src/agent/settings/identity.ts";
import { memoryThreat } from "../../../../src/agent/conversation/memory/entries.ts";
import type { RuntimeModel } from "../../../../src/agent/runtime/interface.ts";
import { inspectChat, mainId } from "../chat/sessions/core.ts";
import { modelKey } from "../models/model-settings.ts";
import { loadPending } from "../operations/pending.ts";
import { field, loadTasks } from "../tasks/catalog.ts";

const paths = {
  instructions: "/v1/settings/agent",
  policy: "/v1/policy",
  budget: "/v1/usage/summary",
  model: "/v1/main-session/model",
};
export type Setting = keyof typeof paths;
export const modes = ["off", "observe", "auto"] as const;
export type Mode = (typeof modes)[number];
const validMode = (mode: unknown): mode is Mode =>
  modes.some((value) => value === mode);
const count = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const incompatible = () => {
  throw new Error("Incompatible response");
};

function profile(data: Json) {
  const { instructions, permissionMode, sandboxEnabled } = data;
  if (
    typeof instructions !== "string" ||
    typeof permissionMode !== "string" ||
    typeof sandboxEnabled !== "boolean"
  )
    return incompatible();
  return {
    instructions,
    identity: parseIdentity(data.identity),
    identityMutable:
      Array.isArray(data.mutable) && data.mutable.includes("identity"),
    permissionMode,
    sandboxEnabled,
    mutable:
      Array.isArray(data.mutable) && data.mutable.includes("instructions"),
    persistent: field(data.persistence).enabled === true,
  };
}

function budget(data: Json) {
  const { dailyTokens, remainingTokens, resetsAt, paused } = field(data.budget);
  const { counted } = field(data.usage);
  if (
    !count(dailyTokens) ||
    !count(remainingTokens) ||
    !count(counted) ||
    typeof paused !== "boolean" ||
    typeof resetsAt !== "string" ||
    !Number.isFinite(Date.parse(resetsAt)) ||
    remainingTokens !== Math.max(0, dailyTokens - counted) ||
    paused !== (remainingTokens === 0)
  )
    return incompatible();
  return { dailyTokens, remainingTokens, resetsAt, paused, counted };
}

function policy(data: Json) {
  const { rules, revision, acceptMode, modes } = data;
  if (!Array.isArray(rules) || !count(revision) || !validMode(acceptMode))
    return incompatible();
  return {
    rules: rules.map((row) => {
      const text = field(row).text;
      return typeof text === "string" ? text : incompatible();
    }),
    revision,
    acceptMode,
    modes: Array.isArray(modes) ? modes.filter(validMode) : [],
  };
}

function model(value: unknown): RuntimeModel {
  const { providerId, modelId, displayName, available } = field(value);
  if (
    typeof providerId !== "string" ||
    !providerId ||
    typeof modelId !== "string" ||
    !modelId
  )
    return incompatible();
  return {
    providerId,
    modelId,
    displayName: typeof displayName === "string" ? displayName : undefined,
    available: available !== false,
  };
}

async function selection(api: AdminApi) {
  const [current, choices] = await Promise.all([
    api(paths.model),
    api("/v1/model"),
  ]);
  if (!Array.isArray(choices.models)) return incompatible();
  const selected = current.model === null ? undefined : model(current.model);
  return {
    selected,
    models: choices.models.map(model).filter((item) => item.available),
  };
}

async function optional<T>(reading: Promise<T>) {
  try {
    return await reading;
  } catch {
    return undefined;
  }
}

// The Web Next supervisor groups active work and upcoming runs. Use the same
// projections as the task center and inbox so each target has one review path.
export async function loadSupervisor(api: AdminApi) {
  const reads = new Map<string, Promise<Json>>();
  const read = (path: string) => {
    const value = reads.get(path) ?? api(path);
    reads.set(path, value);
    return value;
  };
  const [instructions, limits, evaluation, models, work, pending] =
    await Promise.all([
      optional(read(paths.instructions).then(profile)),
      optional(read(paths.budget).then(budget)),
      optional(read(paths.policy).then(policy)),
      optional(selection(read)),
      loadTasks(read),
      loadPending(read),
    ]);
  const active = work.tasks.filter(
    (task) =>
      ["running", "queued", "pausing", "dispatching"].includes(task.stage) &&
      !task.question &&
      !task.pending &&
      task.placement?.state !== "pending"
  );
  const upcoming = work.tasks
    .filter(
      (task) =>
        task.stage === "scheduled" &&
        task.next &&
        Number.isFinite(Date.parse(task.next))
    )
    .sort((a, b) => Date.parse(a.next!) - Date.parse(b.next!));
  return {
    instructions,
    budget: limits,
    policy: evaluation,
    model: models,
    active,
    upcoming,
    pending: pending.rows,
    partial: !!(
      work.problems.length ||
      pending.failed.length ||
      pending.truncated.length
    ),
  };
}
export type SupervisorState = Awaited<ReturnType<typeof loadSupervisor>>;
export class Changed extends Error {}
function sameIdentity(a?: AgentIdentity, b?: AgentIdentity) {
  return (
    !!a &&
    !!b &&
    a.displayName === b.displayName &&
    a.avatar === b.avatar &&
    a.responseLanguage === b.responseLanguage
  );
}
export function validIdentity(state: SupervisorState, draft: AgentIdentity) {
  const current = state.instructions;
  const identity = parseIdentity(draft);
  return (
    !!current?.identity &&
    current.identityMutable &&
    !!identity &&
    !sameIdentity(current.identity, identity)
  );
}
export async function saveIdentity(
  api: AdminApi,
  state: SupervisorState,
  draft: AgentIdentity,
  signal: AbortSignal
) {
  const identity = parseIdentity(draft);
  if (!identity || !validIdentity(state, draft)) throw new Changed();
  signal.throwIfAborted();
  const old = profile(await api(paths.instructions));
  signal.throwIfAborted();
  if (
    !old.identityMutable ||
    !sameIdentity(old.identity, state.instructions?.identity)
  )
    throw new Changed();
  const updated = profile(await api(paths.instructions, "PATCH", { identity }));
  if (!sameIdentity(updated.identity, identity)) return incompatible();
  return { ...state, instructions: updated };
}
export function valueFor(state: SupervisorState, key: Setting) {
  switch (key) {
    case "model":
      return state.model?.selected ? modelKey(state.model.selected) : "";
    case "instructions":
      return state.instructions?.instructions ?? "";
    case "policy":
      return state.policy?.acceptMode ?? "";
    case "budget":
      return String(state.budget?.dailyTokens ?? "");
  }
}
export function instructionDraft(value: string) {
  const text = value.replace(/\r\n?/g, "\n").trim();
  const size = new TextEncoder().encode(text).length;
  return {
    text,
    size,
    valid:
      size <= MAX_AGENT_INSTRUCTIONS_BYTES &&
      !text.includes("\0") &&
      !memoryThreat(text),
  };
}
export function validChange(
  state: SupervisorState,
  key: Setting,
  value: string
) {
  if (!state[key] || value === valueFor(state, key)) return false;
  switch (key) {
    case "instructions": {
      const draft = instructionDraft(value);
      return (
        !!state.instructions?.mutable &&
        draft.valid &&
        draft.text !== state.instructions.instructions
      );
    }
    case "budget":
      return /^(0|[1-9]\d*)$/.test(value) && count(Number(value));
    case "policy":
      return (
        !!state.policy?.modes.some((mode) => mode === value) &&
        (value !== "auto" ||
          state.policy.rules.every((rule) => !memoryThreat(rule)))
      );
    case "model":
      return !!state.model?.models.some((item) => modelKey(item) === value);
  }
}

export async function saveSetting(
  api: AdminApi,
  state: SupervisorState,
  key: Setting,
  value: string,
  signal: AbortSignal
) {
  if (!validChange(state, key, value)) throw new Changed();
  const path = paths[key];
  signal.throwIfAborted();
  const current = await api(path);
  signal.throwIfAborted();
  switch (key) {
    case "instructions": {
      const old = profile(current);
      if (!old.mutable || old.instructions !== state.instructions?.instructions)
        throw new Changed();
      const instructions = instructionDraft(value).text;
      const updated = profile(await api(path, "PATCH", { instructions }));
      if (updated.instructions !== instructions) return incompatible();
      return { ...state, instructions: updated };
    }
    case "budget": {
      const old = budget(current);
      if (
        old.dailyTokens !== state.budget?.dailyTokens ||
        old.paused !== state.budget.paused
      )
        throw new Changed();
      const dailyTokens = Number(value);
      const updated = budget(
        await api("/v1/usage/budget", "PUT", { dailyTokens })
      );
      if (updated.dailyTokens !== dailyTokens) return incompatible();
      return { ...state, budget: updated };
    }
    case "policy": {
      const old = policy(current);
      if (
        old.revision !== state.policy?.revision ||
        old.acceptMode !== state.policy.acceptMode ||
        !old.modes.some((mode) => mode === value)
      )
        throw new Changed();
      const updated = policy(await api(path, "PUT", { acceptMode: value }));
      if (updated.acceptMode !== value || updated.revision <= old.revision)
        return incompatible();
      return { ...state, policy: updated };
    }
    case "model": {
      const selected = state.model?.models.find((m) => modelKey(m) === value);
      if (
        !selected ||
        !state.model ||
        (current.model === null ? "" : modelKey(model(current.model))) !==
          valueFor(state, key)
      )
        throw new Changed();
      const session = await inspectChat(api, mainId, false);
      if (session.busy) throw new Changed();
      signal.throwIfAborted();
      const { providerId, modelId } = selected;
      const updated = await api(path, "PUT", { providerId, modelId });
      if (modelKey(model(updated.model)) !== value) return incompatible();
      return { ...state, model: { ...state.model, selected } };
    }
  }
}

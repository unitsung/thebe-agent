import type {
  ProductWorker,
  ProductSubagentProfile,
} from "../../../../src/agent/orchestration/subagents/product.ts";
import type { RuntimeModel } from "../../../../src/agent/runtime/interface.ts";
import {
  expertName,
  validExpertLimit,
  validExpertModel,
  validExpertTools,
} from "../../../../src/agent/orchestration/subagents/expert-settings.ts";
import { modelKey } from "../models/model-settings.ts";
import type { Json } from "../../shared/types.ts";

export type Profile = ProductSubagentProfile;
export type ExpertDraft = Partial<Profile> & { systemPrompt?: string };
export type Worker = ProductWorker;
export type Listing = {
  id: string;
  label: string;
  description: string;
  slug: string;
  installed: boolean;
};
export const root = "/v1/subagents";
export const profilesPath = root + "/profiles";

export const activeRun = (run: Worker) =>
  run.status === "queued" || run.status === "running";

function record(value: unknown): value is Json {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function invalid(): never {
  throw new Error("Incompatible response");
}

export function catalog(result: Json) {
  if (!Array.isArray(result.profiles)) invalid();
  const profiles = result.profiles.map((row: unknown): Profile => {
    if (
      !record(row) ||
      typeof row.name !== "string" ||
      typeof row.description !== "string" ||
      !["project", "global", "builtin"].includes(String(row.scope)) ||
      (row.tools !== undefined &&
        (!Array.isArray(row.tools) ||
          row.tools.some((t) => typeof t !== "string"))) ||
      (row.maxTurns !== undefined && !validExpertLimit(row.maxTurns)) ||
      (row.maxTokens !== undefined && !validExpertLimit(row.maxTokens)) ||
      (row.model !== undefined && !validExpertModel(row.model)) ||
      (result.expertSettings === 1 && typeof row.readOnly !== "boolean")
    )
      invalid();
    return row as Profile;
  });
  return { profiles, supported: result.expertSettings === 1 };
}

export function listings(result: Json): Listing[] {
  if (result.degraded) throw new Error("Unavailable");
  if (!Array.isArray(result.items)) invalid();
  return result.items.map((row: unknown) => {
    if (
      !record(row) ||
      typeof row.id !== "string" ||
      typeof row.label !== "string" ||
      typeof row.description !== "string" ||
      typeof row.slug !== "string" ||
      typeof row.installed !== "boolean"
    )
      invalid();
    return row as Listing;
  });
}

export function worker(result: Json, expectedId?: string): Worker {
  if (
    !result.runId ||
    typeof result.runId !== "string" ||
    (expectedId && result.runId !== expectedId) ||
    typeof result.profileName !== "string" ||
    typeof result.parentSessionId !== "string" ||
    typeof result.task !== "string" ||
    typeof result.status !== "string" ||
    ![
      "queued",
      "running",
      "completed",
      "failed",
      "cancelled",
      "interrupted",
    ].includes(result.status) ||
    !Number.isSafeInteger(result.turns) ||
    !validExpertLimit(result.maxTurns)
  )
    invalid();
  const text = (key: string) =>
    typeof result[key] === "string" ? result[key] : undefined;
  // No tool payloads, private reasoning or parent transcript are used by this view.
  const activity = Array.isArray(result.activity)
    ? result.activity.flatMap((item: unknown) => {
        if (
          !record(item) ||
          typeof item.title !== "string" ||
          typeof item.at !== "string" ||
          typeof item.id !== "number" ||
          (item.kind !== "status" &&
            item.kind !== "tool" &&
            item.kind !== "approval" &&
            item.kind !== "error")
        )
          return [];
        return [
          {
            id: item.id,
            kind: item.kind,
            title: item.title,
            at: item.at,
            ...(item.kind === "status" &&
            item.title === "token_budget" &&
            typeof item.detail === "string" &&
            /^\d+ \/ \d+$/.test(item.detail)
              ? { detail: item.detail }
              : {}),
          },
        ];
      })
    : [];
  return {
    runId: result.runId,
    profileName: result.profileName,
    parentSessionId: result.parentSessionId,
    task: result.task,
    status: result.status as Worker["status"],
    turns: Number(result.turns),
    maxTurns: result.maxTurns,
    createdAt: text("createdAt") ?? "",
    finishedAt: text("finishedAt"),
    artifactId: text("artifactId"),
    result: text("result"),
    responseText: text("responseText"),
    error: text("error"),
    activity: activity as Worker["activity"],
  };
}

export function sessions(result: Json) {
  if (!Array.isArray(result.sessions)) invalid();
  return result.sessions.flatMap((item: unknown) => {
    if (
      !record(item) ||
      typeof item.thebeSessionId !== "string" ||
      !item.thebeSessionId
    )
      return [];
    const value = item.thebeSessionId;
    return [
      {
        value,
        label:
          typeof item.title === "string" && item.title
            ? item.title + " · " + value
            : value,
      },
    ];
  });
}

export function availableModels(result: Json): RuntimeModel[] {
  if (!Array.isArray(result.models)) invalid();
  return result.models.filter(
    (item) =>
      validExpertModel(item) &&
      ("available" in item ? item.available !== false : true)
  );
}

export function profileInput(
  values: Json,
  models: RuntimeModel[],
  original?: string
) {
  const name = original ?? String(values.name ?? "").trim();
  const description = String(values.description ?? "").trim();
  const systemPrompt = String(values.systemPrompt ?? "").trim();
  const tools = values.tools ?? [];
  const allowWrites = values.allowWrites === true;
  const model = models.find((item) => modelKey(item) === values.model);
  const maxTurns = Number(values.maxTurns);
  const maxTokens =
    values.maxTokens === undefined ||
    values.maxTokens === null ||
    values.maxTokens === ""
      ? undefined
      : Number(values.maxTokens);
  if (
    !expertName.test(name) ||
    !systemPrompt ||
    !validExpertTools(tools, allowWrites) ||
    !validExpertLimit(maxTurns) ||
    (maxTokens !== undefined && !validExpertLimit(maxTokens)) ||
    (values.model && !model)
  )
    return;
  return {
    name,
    description,
    systemPrompt,
    tools,
    maxTurns,
    maxTokens,
    allowWrites,
    createOnly: !original,
    ...(model
      ? { model: { providerId: model.providerId, modelId: model.modelId } }
      : {}),
  };
}

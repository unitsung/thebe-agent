import { httpUrl } from "../../shared/validation.ts";
import type {
  RuntimeModel,
  RuntimeProvider,
  RuntimeModelRef,
  RuntimeProviderConfiguration,
} from "../../../../src/agent/runtime/interface.ts";

export function modelKey(model: RuntimeModelRef) {
  return JSON.stringify([model.providerId, model.modelId]);
}

export function distinctBy<T>(rows: readonly T[], key: (row: T) => string) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const id = key(row);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function modelChoices(
  models: RuntimeModel[],
  providers: RuntimeProvider[] = []
) {
  const names = new Map(providers.map((p) => [p.id, p.displayName || p.id]));
  const counts = new Map<string, number>();
  const rows = distinctBy(models, modelKey).map((model) => {
    const label =
      (names.get(model.providerId) ?? model.providerId) +
      " / " +
      (model.displayName || model.modelId);
    counts.set(label, (counts.get(label) ?? 0) + 1);
    return { model, label };
  });
  return rows.map(({ model, label }) => ({
    model,
    label:
      counts.get(label) === 1
        ? label
        : label + " · " + model.providerId + "/" + model.modelId,
  }));
}

export type ProviderDraft = {
  providerId?: string;
  name?: string;
  api: RuntimeProviderConfiguration["api"];
  baseUrl: string;
  modelIds: string[];
  apiKey?: string;
};

export function providerModelIds(input: string[] = []) {
  const ids = input.map((line) => line.trim()).filter(Boolean);
  if (!ids.length || ids.length > 500 || new Set(ids).size !== ids.length)
    throw new Error("Enter 1–500 unique model IDs.");
  return ids;
}
export function providerUrl(value: string) {
  const url = httpUrl(value);
  if (!url || url.search || url.hash)
    throw new Error(
      "Enter an HTTP or HTTPS base URL without credentials or query parameters."
    );
  return url;
}

export function providerPayload(
  draft: ProviderDraft,
  previous?: RuntimeProviderConfiguration,
  discovered: RuntimeModel[] = []
) {
  const ids = providerModelIds(draft.modelIds);
  const url = providerUrl(draft.baseUrl);
  const apiKey = draft.apiKey?.trim();
  if (previous && new URL(previous.baseUrl).origin !== url.origin && !apiKey)
    throw new Error("Enter a new API key when changing hosts.");
  const existing = new Map(previous?.models.map((model) => [model.id, model]));
  return {
    name: draft.name?.trim() || undefined,
    baseUrl: url.href.replace(/\/$/, ""),
    api: draft.api,
    models: ids.map((id) => {
      const saved = existing.get(id);
      if (saved) return saved;
      const found = discovered.find((m) => m.modelId === id);
      if (!found) return { id };
      return {
        id,
        name: found.displayName,
        contextWindow: found.contextWindow,
        maxTokens: found.maxOutputTokens,
      };
    }),
    ...(apiKey ? { apiKey } : {}),
  };
}

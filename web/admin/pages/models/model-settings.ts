import { httpUrl } from "../../shared/validation.ts";
import type {
  RuntimeModelRef,
  RuntimeProviderConfiguration,
} from "../../../../src/agent/runtime/interface.ts";

export function modelKey(model: RuntimeModelRef) {
  return JSON.stringify([model.providerId, model.modelId]);
}

export type ProviderDraft = {
  providerId?: string;
  name?: string;
  api: RuntimeProviderConfiguration["api"];
  baseUrl: string;
  modelIds: string;
  apiKey?: string;
};

export function providerModelIds(text = "") {
  const ids = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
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
  previous?: RuntimeProviderConfiguration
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
    models: ids.map((id) => existing.get(id) ?? { id }),
    ...(apiKey ? { apiKey } : {}),
  };
}

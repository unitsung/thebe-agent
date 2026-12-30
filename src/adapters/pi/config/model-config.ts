import type { RuntimeModel } from "../../../agent/runtime/interface.ts";
import type { RuntimeProviderConfiguration } from "../../../agent/runtime/interface.ts";

// --- model-limits.ts ---

/**
 * The size limits a service reports about a model in its own model list.
 *
 * Services disagree on the field names (OpenRouter nests them under `top_provider`, Gemini says
 * `inputTokenLimit`, vLLM says `max_model_len`, models.dev-style catalogues use `limit`). Only
 * a positive whole number counts; nothing is guessed when a service reports none, because an
 * invented window would be used for compaction and for how much the model is asked to write.
 */
export type ReportedLimits = { contextWindow?: number; maxTokens?: number };

const CONTEXT_KEYS = [
  "context_length",
  "context_window",
  "contextWindow",
  "max_context_length",
  "max_model_len",
  "inputTokenLimit",
  "max_input_tokens",
] as const;
const OUTPUT_KEYS = [
  "max_completion_tokens",
  "max_output_tokens",
  "outputTokenLimit",
  "max_tokens",
] as const;

function positiveInteger(value: unknown): number | undefined {
  const number =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^\d+$/.test(value.trim())
        ? Number(value)
        : NaN;
  return Number.isFinite(number) && number > 0 ? Math.trunc(number) : undefined;
}

function objectAt(
  value: unknown,
  key: string
): Record<string, unknown> | undefined {
  const child = (value as Record<string, unknown> | null | undefined)?.[key];
  return child && typeof child === "object" && !Array.isArray(child)
    ? (child as Record<string, unknown>)
    : undefined;
}

function firstNumber(
  sources: Array<Record<string, unknown> | undefined>,
  keys: readonly string[]
): number | undefined {
  for (const source of sources) {
    if (!source) continue;
    for (const key of keys) {
      const found = positiveInteger(source[key]);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

export function reportedLimits(row: unknown): ReportedLimits {
  if (!row || typeof row !== "object") return {};
  const record = row as Record<string, unknown>;
  const topProvider = objectAt(record, "top_provider");
  const limit = objectAt(record, "limit");
  // A nested provider entry describes what that provider will actually accept, so it goes first.
  const contextWindow =
    firstNumber([topProvider], ["context_length"]) ??
    firstNumber([record], CONTEXT_KEYS) ??
    firstNumber([limit], ["context"]);
  const maxTokens =
    firstNumber([topProvider], ["max_completion_tokens"]) ??
    firstNumber([record], OUTPUT_KEYS) ??
    firstNumber([limit], ["output"]);
  return {
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    // An output limit larger than the window is a contradiction; keep the window.
    ...(maxTokens !== undefined &&
    (contextWindow === undefined || maxTokens <= contextWindow)
      ? { maxTokens }
      : {}),
  };
}

// --- model-shape.ts ---

export type PiModelShape = {
  id: string;
  provider: string;
  name?: string;
  contextWindow?: number;
  maxTokens?: number;
  reasoning?: boolean;
  input?: string[];
  thinkingLevelMap?: unknown;
};

export function toRuntimeModel(
  model: PiModelShape,
  availableIds?: Set<string>
): RuntimeModel {
  return {
    providerId: model.provider,
    modelId: model.id,
    displayName: model.name,
    contextWindow: model.contextWindow,
    maxOutputTokens: model.maxTokens,
    supportsThinking:
      model.reasoning === true || model.thinkingLevelMap != null || undefined,
    supportsImages: model.input?.includes("image"),
    available: availableIds ? availableIds.has(modelKey(model)) : undefined,
  };
}

export function modelKey(model: PiModelShape): string {
  return `${model.provider}/${model.id}`;
}

export function resolveModelRef<T extends PiModelShape>(
  getModel: (providerId: string, modelId: string) => T | undefined,
  providerId: string,
  modelId: string
): T | undefined {
  return getModel(providerId, modelId);
}

/**
 * Pi fills a model that has no size in `models.json` with 128000 / 16384. After one discovery round
 * trip those invented numbers sit in the saved configuration next to real ones, so a client could not
 * tell a reported window from a placeholder. The exact default pair is therefore reported as unknown.
 */
const PI_DEFAULT_CONTEXT_WINDOW = 128_000;
const PI_DEFAULT_MAX_TOKENS = 16_384;

export function withoutPlaceholderLimits<
  T extends { contextWindow?: number; maxOutputTokens?: number },
>(model: T): T {
  if (
    model.contextWindow === PI_DEFAULT_CONTEXT_WINDOW &&
    model.maxOutputTokens === PI_DEFAULT_MAX_TOKENS
  ) {
    return { ...model, contextWindow: undefined, maxOutputTokens: undefined };
  }
  return model;
}

// --- provider-discovery.ts ---

/** Discovery uses the configured service origin, never a shared catalogue. */
export async function discoverProviderModels(
  configuration: RuntimeProviderConfiguration,
  auth: { apiKey?: string; headers?: Record<string, string | null> },
  request: typeof fetch = fetch
): Promise<RuntimeProviderConfiguration["models"]> {
  const base = configuration.baseUrl.replace(/\/+$/, "");
  const isClinePass =
    new URL(base).hostname === "api.cline.bot" &&
    configuration.models.some((model) => model.id.startsWith("cline-pass/"));
  const candidates = isClinePass
    ? [`${base}/ai/cline/recommended-models`]
    : base.endsWith("/v1") || configuration.api === "google-generative-ai"
      ? [`${base}/models`]
      : configuration.api === "anthropic-messages"
        ? [`${base}/v1/models`, `${base}/models`]
        : [`${base}/models`, `${base}/v1/models`];
  const headers: Record<string, string> = { Accept: "application/json" };
  for (const [name, value] of Object.entries(auth.headers ?? {})) {
    if (value === null) delete headers[name];
    else headers[name] = value;
  }
  if (auth.apiKey) {
    if (configuration.api === "anthropic-messages") {
      headers["x-api-key"] = auth.apiKey;
      headers["anthropic-version"] = "2023-06-01";
    } else if (configuration.api === "google-generative-ai")
      headers["x-goog-api-key"] = auth.apiKey;
    else headers.Authorization = `Bearer ${auth.apiKey}`;
  }
  for (const [index, endpoint] of candidates.entries()) {
    const response = await request(endpoint, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      if (
        (response.status === 404 || response.status === 405) &&
        index < candidates.length - 1
      )
        continue;
      // Service bodies can echo credentials. Keep the error deliberately bounded.
      throw new Error(`Model discovery failed: HTTP ${response.status}`);
    }
    const payload = await response.json();
    const object =
      payload && typeof payload === "object"
        ? (payload as Record<string, unknown>)
        : {};
    const rows = isClinePass
      ? Array.isArray(object.clinePass)
        ? [
            ...object.clinePass,
            ...(Array.isArray(object.free) ? object.free : []),
          ]
        : undefined
      : Array.isArray(payload)
        ? payload
        : (object.data ?? object.models);
    if (!Array.isArray(rows))
      throw new Error("Service returned an invalid model list");
    const seen = new Set<string>();
    return rows.flatMap((row: any) => {
      const raw =
        typeof row === "string" ? row : (row?.id ?? row?.name ?? row?.model);
      if (typeof raw !== "string" || !raw.trim()) return [];
      const id = raw.trim().replace(/^models\//, "");
      if (seen.has(id)) return [];
      seen.add(id);
      const previous = configuration.models.find((model) => model.id === id);
      // What the service says about this model wins over what was saved or catalogued before;
      // a service that reports nothing leaves the earlier values in place.
      return [
        {
          ...previous,
          id,
          name:
            row.displayName ??
            row.display_name ??
            row.name ??
            previous?.name ??
            id,
          ...reportedLimits(row),
        },
      ];
    });
  }
  throw new Error("Model discovery endpoint is unavailable");
}

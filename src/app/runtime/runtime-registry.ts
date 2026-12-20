export const AGENT_RUNTIME_NAMES = ["pi", "dsh"] as const;
export type AgentRuntimeName = (typeof AGENT_RUNTIME_NAMES)[number];
type RuntimeModelRef = { providerId: string; modelId: string };
export const DEFAULT_RUNTIME: AgentRuntimeName = "pi";
const DEFAULT_DSH_MODEL = "deepseek-flash";

export type RuntimeBootstrapSelection = {
  model?: RuntimeModelRef;
  primaryApiKey?: { providerId: "openai" | "anthropic"; key: string };
};

/**
 * An explicit environment choice overrides the saved preference.
 * DSH requires an explicit selection. Unknown names fail at
 * startup instead of silently selecting a different reasoning loop.
 */
export function selectRuntimeName(
  env: NodeJS.ProcessEnv = process.env,
  configured?: unknown
): AgentRuntimeName {
  const envValue = env.THEBE_RUNTIME?.trim().toLowerCase();
  if (envValue) {
    if ((AGENT_RUNTIME_NAMES as readonly string[]).includes(envValue)) {
      return envValue as AgentRuntimeName;
    }
    throw new Error(
      `Unsupported THEBE_RUNTIME "${env.THEBE_RUNTIME}". Use "dsh" or "pi".`
    );
  }
  if (configured != null && typeof configured !== "string") {
    throw new Error("Invalid runtime in config.json. Expected a string.");
  }
  const configValue = configured?.trim().toLowerCase();
  if (!configValue) return DEFAULT_RUNTIME;
  if ((AGENT_RUNTIME_NAMES as readonly string[]).includes(configValue)) {
    return configValue as AgentRuntimeName;
  }
  throw new Error(
    `Unsupported runtime "${configured}" in config.json. Use "dsh" or "pi".`
  );
}

/**
 * Pi uses environment-based provider defaults. DSH owns its own
 * provider selection so unrelated OpenAI or Anthropic credentials cannot
 * accidentally select an incompatible model for DSH.
 */
export function selectRuntimeBootstrap(
  runtimeName: AgentRuntimeName,
  requestedModel: RuntimeModelRef | undefined,
  env: NodeJS.ProcessEnv
): RuntimeBootstrapSelection {
  let model = requestedModel;
  let primaryApiKey: RuntimeBootstrapSelection["primaryApiKey"];
  if (runtimeName !== "pi") return model ? { model } : {};

  const openaiKey = env.OPENAI_API_KEY;
  const anthropicKey = env.ANTHROPIC_API_KEY;
  if (openaiKey) {
    model ??= { providerId: "openai", modelId: "gpt-4o" };
    primaryApiKey = { providerId: "openai", key: openaiKey };
  } else if (anthropicKey) {
    model ??= { providerId: "anthropic", modelId: "claude-sonnet-4" };
    primaryApiKey = { providerId: "anthropic", key: anthropicKey };
  }
  return {
    ...(model ? { model } : {}),
    ...(primaryApiKey ? { primaryApiKey } : {}),
  };
}

export function selectDeepSeekHarnessModel(
  requestedModelId: string | undefined,
  env: NodeJS.ProcessEnv
): string {
  const explicit = requestedModelId?.trim() || env.THEBE_DSH_MODEL?.trim();
  if (explicit) return explicit;
  const configured = env.THEBE_DSH_MODELS?.split(",")
    .map((value) => value.trim())
    .find(Boolean);
  return configured ?? DEFAULT_DSH_MODEL;
}

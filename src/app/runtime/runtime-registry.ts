import type { RuntimeModelRef } from "../../agent/runtime/interface.ts";

export const AGENT_RUNTIME_NAMES = ["pi"] as const;
export type AgentRuntimeName = (typeof AGENT_RUNTIME_NAMES)[number];

export const DEFAULT_RUNTIME: AgentRuntimeName = "pi";

export type RuntimeBootstrapSelection = {
  model?: RuntimeModelRef;
  primaryApiKey?: { providerId: "openai" | "anthropic"; key: string };
};

/** Reject obsolete runtime choices before opening sessions or changing credentials. */
export function selectRuntimeName(
  env: NodeJS.ProcessEnv = process.env,
  configured?: unknown
): AgentRuntimeName {
  return resolveRuntime(env, configured).active;
}

export function resolveRuntime(env: NodeJS.ProcessEnv, configured?: unknown) {
  const override = env.THEBE_RUNTIME?.trim().toLowerCase();
  if (!override && configured != null && typeof configured !== "string") {
    throw new Error("Invalid runtime in config.json. Expected a string.");
  }
  const saved =
    typeof configured === "string"
      ? configured.trim().toLowerCase()
      : undefined;
  const name = override || saved;
  if (name && name !== DEFAULT_RUNTIME) {
    const source = override ? "THEBE_RUNTIME" : "runtime in config.json";
    throw new Error(
      `Unsupported ${source} "${name}". Remove the setting or use "pi".`
    );
  }
  return {
    active: DEFAULT_RUNTIME,
    configured: saved === DEFAULT_RUNTIME ? DEFAULT_RUNTIME : null,
    source: override ? "env" : saved ? "config" : "default",
  } as const;
}

export function selectRuntimeBootstrap(
  requestedModel: RuntimeModelRef | undefined,
  env: NodeJS.ProcessEnv
): RuntimeBootstrapSelection {
  let model = requestedModel;
  let primaryApiKey: RuntimeBootstrapSelection["primaryApiKey"];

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

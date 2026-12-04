import { readFileSync } from "node:fs";
import { DSH_RUNTIME_ID } from "../agent/runtime/interface.ts";
import { writeFileAtomicSync } from "../atomic-write.ts";
import {
  AGENT_RUNTIME_NAMES,
  type AgentRuntimeName,
} from "./runtime-registry.ts";

export type RuntimeSettingsView = {
  /** The runtime this Core process actually runs. */
  active: AgentRuntimeName;
  /** The runtime persisted in config.json, when one is set. */
  configured: AgentRuntimeName | null;
  /** Which input selected `active`; `THEBE_RUNTIME` wins over config.json. */
  source: "env" | "config" | "default";
};

export type RuntimeSettings = {
  get(): RuntimeSettingsView;
  /** Persists the next-start runtime; the active process keeps its runtime. */
  set(value: AgentRuntimeName | null): RuntimeSettingsView;
};

/** Persists the operator's runtime preference in config.json without touching other keys. */
export function createRuntimeSettings(input: {
  configPath: string;
  activeRuntimeId: string;
  env: NodeJS.ProcessEnv;
}): RuntimeSettings {
  const active = activeRuntimeName(input.activeRuntimeId);

  function readConfig(): Record<string, unknown> {
    try {
      const parsed = JSON.parse(
        readFileSync(input.configPath, "utf8")
      ) as unknown;
      return typeof parsed === "object" && parsed !== null
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }

  function configuredOf(
    config: Record<string, unknown>
  ): AgentRuntimeName | null {
    const value =
      typeof config.runtime === "string"
        ? config.runtime.trim().toLowerCase()
        : "";
    return (AGENT_RUNTIME_NAMES as readonly string[]).includes(value)
      ? (value as AgentRuntimeName)
      : null;
  }

  function get(): RuntimeSettingsView {
    const configured = configuredOf(readConfig());
    const envValue = input.env.THEBE_RUNTIME?.trim().toLowerCase();
    return {
      active,
      configured,
      source: envValue ? "env" : configured ? "config" : "default",
    };
  }

  return {
    get,
    set(value) {
      const config = readConfig();
      if (value === null) {
        delete config.runtime;
      } else {
        config.runtime = value;
      }
      writeFileAtomicSync(
        input.configPath,
        `${JSON.stringify(config, null, 2)}\n`,
        { encoding: "utf8", mode: 0o600 }
      );
      return get();
    },
  };
}

export function activeRuntimeName(runtimeId: string): AgentRuntimeName {
  return runtimeId === DSH_RUNTIME_ID ? "dsh" : "pi";
}

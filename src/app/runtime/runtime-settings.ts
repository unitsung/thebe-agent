import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DSH_RUNTIME_ID } from "../../agent/runtime/interface.ts";
import { readPiSdkVersion } from "../../adapters/pi/packages.ts";
import { writeFileAtomicSync } from "../../atomic-write.ts";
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
  /** Capabilities supported by the active runtime. */
  features?: {
    codemode: boolean;
    ptc: boolean;
    officeKit: boolean;
    fork: boolean;
    revert: boolean;
    packages: boolean;
    multiProvider: boolean;
  };
  /** Installed SDK version ranges / numbers. */
  versions?: {
    pi?: string;
    dsh?: string;
  };
};

export type RuntimeSettings = {
  get(): RuntimeSettingsView;
  /** Persists the runtime preference in config.json. */
  set(value: AgentRuntimeName | null): RuntimeSettingsView;
  /**
   * Switches the running process to `value` and persists it. Hosts that cannot
   * rebuild their agent leave this unset, so the change applies on restart.
   */
  apply?(value: AgentRuntimeName | null): Promise<RuntimeSettingsView>;
};

/** A runtime change that could not be applied in place. */
export class RuntimeSwitchError extends Error {
  readonly code: "restart_required" | "busy" | "runtime_switch_failed";

  constructor(
    message: string,
    code: RuntimeSwitchError["code"] = "runtime_switch_failed"
  ) {
    super(message);
    this.name = "RuntimeSwitchError";
    this.code = code;
  }
}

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
    const config = readConfig();
    const configured = configuredOf(config);
    const envValue = input.env.THEBE_RUNTIME?.trim().toLowerCase();
    const pluginsCfg =
      config.plugins && typeof config.plugins === "object"
        ? (config.plugins as { builtin?: Record<string, boolean> })
        : undefined;
    const codemodeEnabled = pluginsCfg?.builtin?.["nas-codemode"] !== false;
    const dshPtcEnabled = pluginsCfg?.builtin?.["dsh-ptc"] === true;
    const dshOfficeEnabled = pluginsCfg?.builtin?.["dsh-office-kit"] !== false;
    return {
      active,
      configured,
      source: envValue ? "env" : configured ? "config" : "default",
      features: {
        codemode: active === "pi" && codemodeEnabled,
        ptc: active === "dsh" && dshPtcEnabled,
        officeKit: active === "dsh" && dshOfficeEnabled,
        fork: active === "pi",
        revert: active === "pi",
        packages: true,
        multiProvider: true,
      },
      versions: readSdkVersions(),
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

let cachedSdkVersions: { pi?: string; dsh?: string } | undefined;

function readSdkVersions(): { pi?: string; dsh?: string } {
  if (cachedSdkVersions) return cachedSdkVersions;
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i += 1) {
    try {
      const pkg = JSON.parse(
        readFileSync(join(dir, "package.json"), "utf8")
      ) as {
        name?: string;
        dependencies?: Record<string, string>;
      };
      if (pkg.name === "thebe-core" && pkg.dependencies) {
        const piVersion = readPiSdkVersion(pkg.dependencies);
        cachedSdkVersions = {
          ...(piVersion ? { pi: piVersion } : {}),
          ...(pkg.dependencies["@deepseek-ai/dsh-sdk-client"]
            ? { dsh: pkg.dependencies["@deepseek-ai/dsh-sdk-client"] }
            : {}),
        };
        return cachedSdkVersions;
      }
    } catch {
      // walk up
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  cachedSdkVersions = {};
  return cachedSdkVersions;
}

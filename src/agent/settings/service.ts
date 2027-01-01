import { join, resolve } from "node:path";
import type { CreateThebeAgentOptions } from "../interface.ts";
import { PI_RUNTIME_ID, type PermissionMode } from "../runtime/interface.ts";
import type { AutoSummary } from "../conversation/auto-summary.ts";
import { hashParameters, type createAuditLog } from "../security/audit-log.ts";
import type { PermissionControl } from "../security/permission-control.ts";
import {
  createSandboxSettings,
  normalizeSandboxPatch,
} from "../security/sandbox-settings.ts";
import { httpError } from "../types.ts";
import {
  DEFAULT_IDENTITY,
  languagePreference,
  parseIdentity,
} from "./identity.ts";
import {
  checkAgentInstructions,
  clampStoredInstructions,
} from "./instructions.ts";
import {
  DEFAULT_AGENT_AUTO_COMPACT,
  DEFAULT_AGENT_MAX_SUBAGENT_CONCURRENCY,
  DEFAULT_AGENT_MAX_SUBAGENTS_PER_PARENT,
  normalizeAgentAutoSummaryDelay,
  normalizeAgentSubagentLimit,
  type AgentSettingKey,
  type AgentSettingSource,
  type AgentSettings,
  type AgentSettingsPatch,
} from "./product.ts";

export function loadAgentSettings(inputOptions: CreateThebeAgentOptions) {
  const storedSettings = inputOptions.settingsStore?.load() ?? {};
  const options: CreateThebeAgentOptions = {
    ...inputOptions,
    mainSessionModel:
      inputOptions.mainSessionModel ??
      (inputOptions.runtime.runtimeId === PI_RUNTIME_ID
        ? storedSettings.mainSessionModel
        : undefined),
    autoCompact: inputOptions.autoCompact ?? storedSettings.autoCompact,
    autoSummary: inputOptions.autoSummary ?? storedSettings.autoSummary,
    autoSummaryDelayMs:
      inputOptions.autoSummaryDelayMs ?? storedSettings.autoSummaryDelayMs,
    permissionMode:
      inputOptions.permissionMode ?? storedSettings.permissionMode,
    maxSubagentConcurrency:
      inputOptions.maxSubagentConcurrency ??
      storedSettings.maxSubagentConcurrency,
    maxSubagentsPerParent:
      inputOptions.maxSubagentsPerParent ??
      storedSettings.maxSubagentsPerParent,
    workspacePath: inputOptions.workspacePath ?? storedSettings.workspacePath,
    outputDirectory:
      inputOptions.outputDirectory ?? storedSettings.outputDirectory,
    instructions: inputOptions.instructions ?? storedSettings.instructions,
    enabledResources:
      inputOptions.enabledResources ?? storedSettings.enabledResources,
  };
  const workspacePath = (() => {
    const configured =
      options.workspacePath?.trim() || process.env.THEBE_WORKSPACE_DIR?.trim();
    return configured ? resolve(configured) : undefined;
  })();
  const outputDirectory = (() => {
    const configured =
      options.outputDirectory?.trim() || process.env.THEBE_OUTPUT_DIR?.trim();
    return configured
      ? resolve(configured)
      : workspacePath
        ? join(workspacePath, ".thebe", "outputs")
        : undefined;
  })();

  const sandbox = createSandboxSettings(storedSettings, options.settingsStore);
  const identity = parseIdentity(storedSettings.identity);
  const settingSources: Record<
    Exclude<AgentSettingKey, "sandboxEnabled">,
    AgentSettingSource
  > = {
    autoCompact: options.autoCompact === undefined ? "default" : "configured",
    autoSummary: options.autoSummary === undefined ? "default" : "configured",
    autoSummaryDelayMs:
      options.autoSummaryDelayMs === undefined ? "default" : "configured",
    permissionMode:
      options.permissionMode === undefined ? "default" : "configured",
    maxSubagentConcurrency:
      options.maxSubagentConcurrency === undefined ? "default" : "configured",
    maxSubagentsPerParent:
      options.maxSubagentsPerParent === undefined ? "default" : "configured",
    instructions: options.instructions === undefined ? "default" : "configured",
    identity: identity ? "configured" : "default",
    workspacePath:
      inputOptions.workspacePath || storedSettings.workspacePath
        ? "configured"
        : process.env.THEBE_WORKSPACE_DIR?.trim()
          ? "environment"
          : "default",
    outputDirectory:
      inputOptions.outputDirectory || storedSettings.outputDirectory
        ? "configured"
        : process.env.THEBE_OUTPUT_DIR?.trim()
          ? "environment"
          : workspacePath
            ? "derived"
            : "default",
  };
  return {
    options,
    workspacePath,
    outputDirectory,
    sandbox,
    settingSources,
    identity,
  };
}

export function createSettingsService(
  loaded: ReturnType<typeof loadAgentSettings>,
  dependencies: {
    autoSummary: Pick<
      AutoSummary,
      "enabled" | "delayMs" | "setEnabled" | "setDelayMs"
    >;
    permissions: Pick<
      PermissionControl,
      "permissionMode" | "setPermissionMode"
    >;
    audit?: Pick<ReturnType<typeof createAuditLog>, "append">;
    checkNotQuiesced(): void;
  }
) {
  const { options, workspacePath, outputDirectory, sandbox, settingSources } =
    loaded;
  const { autoSummary, permissions, audit, checkNotQuiesced } = dependencies;
  let instructions = clampStoredInstructions(options.instructions ?? "");
  let identity = loaded.identity ?? DEFAULT_IDENTITY;
  let autoCompactOverride = options.autoCompact;

  function getAgentSettings(): AgentSettings {
    const isolation = sandbox.read();
    const maxSubagentConcurrency = normalizeAgentSubagentLimit(
      options.maxSubagentConcurrency,
      DEFAULT_AGENT_MAX_SUBAGENT_CONCURRENCY
    );
    const maxSubagentsPerParent = Math.min(
      maxSubagentConcurrency,
      normalizeAgentSubagentLimit(
        options.maxSubagentsPerParent,
        DEFAULT_AGENT_MAX_SUBAGENTS_PER_PARENT
      )
    );
    return {
      autoCompact: autoCompactOverride ?? DEFAULT_AGENT_AUTO_COMPACT,
      autoSummary: autoSummary.enabled(),
      autoSummaryDelayMs: normalizeAgentAutoSummaryDelay(autoSummary.delayMs()),
      permissionMode: permissions.permissionMode(),
      maxSubagentConcurrency,
      maxSubagentsPerParent,
      workspacePath,
      outputDirectory,
      instructions,
      identity: { ...identity },
      sandboxEnabled: isolation.enabled,
      sandboxAllowedDomains: isolation.allowedDomains,
      sandboxDeniedDomains: isolation.deniedDomains,
      sources: { ...settingSources, sandboxEnabled: isolation.source },
      persistence: { enabled: Boolean(options.settingsStore) },
      mutable: [
        "autoCompact",
        "autoSummary",
        "autoSummaryDelayMs",
        "instructions",
        "identity",
        ...(isolation.mutable ? ["sandboxEnabled" as const] : []),
        "sandboxAllowedDomains",
        "sandboxDeniedDomains",
      ],
    };
  }

  function setAutoCompact(enabled: boolean) {
    autoCompactOverride = enabled;
    settingSources.autoCompact = "configured";
  }

  function setAutoSummaryEnabled(value: boolean): void {
    autoSummary.setEnabled(value);
    settingSources.autoSummary = "configured";
  }

  function setAutoSummaryDelayMs(value: number): void {
    autoSummary.setDelayMs(value);
    settingSources.autoSummaryDelayMs = "configured";
  }

  async function updateAgentSettings(
    patch: AgentSettingsPatch
  ): Promise<AgentSettings> {
    checkNotQuiesced();
    const normalized: AgentSettingsPatch = {};
    if (patch.autoCompact !== undefined)
      normalized.autoCompact = patch.autoCompact;
    if (patch.autoSummary !== undefined)
      normalized.autoSummary = patch.autoSummary;
    if (patch.autoSummaryDelayMs !== undefined) {
      normalized.autoSummaryDelayMs = normalizeAgentAutoSummaryDelay(
        patch.autoSummaryDelayMs
      );
    }
    if (patch.instructions !== undefined) {
      const checked = checkAgentInstructions(patch.instructions);
      if (!checked.ok) throw httpError(400, checked.message, "invalid_body");
      normalized.instructions = checked.value;
    }
    if (patch.identity !== undefined) {
      const checked = parseIdentity(patch.identity);
      if (!checked)
        throw httpError(400, "Invalid agent identity", "invalid_body");
      normalized.identity = checked;
    }
    const sandboxPatch = normalizeSandboxPatch(patch);
    await options.settingsStore?.save({ ...normalized, ...sandboxPatch });
    sandbox.apply(sandboxPatch);
    if (normalized.identity) {
      identity = normalized.identity;
      settingSources.identity = "configured";
      await audit?.append({
        method: "settings.identity",
        parameterHash: hashParameters({ identity }),
        responseBytes: Buffer.byteLength(JSON.stringify(identity), "utf8"),
        budgetConsumed: 0,
        redactionFired: false,
        result: "ok",
      });
    }
    const nextInstructions = normalized.instructions;
    if (nextInstructions !== undefined) {
      instructions = nextInstructions;
      settingSources.instructions = "configured";
      await audit?.append({
        method: "settings.instructions",
        parameterHash: hashParameters({ instructions: nextInstructions }),
        responseBytes: Buffer.byteLength(nextInstructions, "utf8"),
        budgetConsumed: 0,
        redactionFired: false,
        result: "ok",
      });
    }
    if (normalized.autoCompact !== undefined)
      setAutoCompact(normalized.autoCompact);
    if (normalized.autoSummary !== undefined) {
      setAutoSummaryEnabled(normalized.autoSummary);
    }
    if (normalized.autoSummaryDelayMs !== undefined) {
      setAutoSummaryDelayMs(normalized.autoSummaryDelayMs);
    }
    return getAgentSettings();
  }

  async function updatePermissionMode(
    value: PermissionMode
  ): Promise<PermissionMode> {
    checkNotQuiesced();
    if (value === "bypassPermissions")
      throw httpError(
        400,
        "Full access requires an interactive session.",
        "invalid_body"
      );
    await options.settingsStore?.save({ permissionMode: value });
    setPermissionMode(value);
    return permissions.permissionMode();
  }

  function setPermissionMode(value: PermissionMode): void {
    permissions.setPermissionMode(value);
    settingSources.permissionMode = "configured";
  }

  return {
    instructions: () => instructions,
    languagePreference: () => languagePreference(identity),
    autoCompactOverride: () => autoCompactOverride,
    setAutoCompact,
    setAutoSummaryEnabled,
    setAutoSummaryDelayMs,
    getAgentSettings,
    updateAgentSettings,
    setPermissionMode,
    updatePermissionMode,
  };
}

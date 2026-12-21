import type {
  AgentSettingSource,
  AgentSettingsPatch,
  AgentSettingsStore,
  AgentSettingsValues,
} from "../settings/product.ts";
import { httpError } from "../types.ts";
import {
  sandboxForcedOff,
  setConfiguredSandboxEnabled,
} from "./host-security.ts";
import {
  configureNetworkAllowlist,
  networkAllowedDomains,
  networkDeniedDomains,
  parseNetworkHostList,
  setNetworkAllowlist,
} from "./network-policy.ts";

type SandboxPatch = Pick<
  AgentSettingsPatch,
  "sandboxEnabled" | "sandboxAllowedDomains" | "sandboxDeniedDomains"
>;

export function normalizeSandboxPatch(patch: SandboxPatch): SandboxPatch {
  const normalized: SandboxPatch = {};
  if (patch.sandboxEnabled !== undefined) {
    const forced = sandboxForcedOff();
    if (forced) throw httpError(400, forced.message, "invalid_body");
    normalized.sandboxEnabled = patch.sandboxEnabled;
  }
  for (const key of [
    "sandboxAllowedDomains",
    "sandboxDeniedDomains",
  ] as const) {
    if (patch[key] === undefined) continue;
    const parsed = parseNetworkHostList(patch[key], key);
    if (!parsed.ok) throw httpError(400, parsed.message, "invalid_body");
    normalized[key] = parsed.hosts;
  }
  return normalized;
}

export function createSandboxSettings(
  stored: AgentSettingsValues,
  store?: AgentSettingsStore
) {
  let enabled = stored.sandboxEnabled;
  setConfiguredSandboxEnabled(enabled);
  configureNetworkAllowlist({
    allowedDomains: stored.sandboxAllowedDomains ?? [],
    deniedDomains: stored.sandboxDeniedDomains ?? [],
    persist: (patch) => store?.save(patch),
  });
  return {
    read() {
      const forced = sandboxForcedOff();
      const source: AgentSettingSource =
        forced?.source ?? (enabled === undefined ? "default" : "configured");
      return {
        enabled: !forced && (enabled ?? true),
        source,
        mutable: !forced,
        allowedDomains: [...networkAllowedDomains()],
        deniedDomains: [...networkDeniedDomains()],
      };
    },
    apply(patch: SandboxPatch) {
      if (patch.sandboxEnabled !== undefined) {
        enabled = patch.sandboxEnabled;
        setConfiguredSandboxEnabled(enabled);
      }
      if (
        patch.sandboxAllowedDomains !== undefined ||
        patch.sandboxDeniedDomains !== undefined
      ) {
        setNetworkAllowlist({
          allowedDomains: patch.sandboxAllowedDomains,
          deniedDomains: patch.sandboxDeniedDomains,
        });
      }
    },
  };
}

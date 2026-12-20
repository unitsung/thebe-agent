import { join } from "node:path";
import { z } from "zod";
import { pickSettings, readConfig } from "./store.ts";

export function thebeUserConfigPath(): string {
  return join(
    process.env.THEBE_CONFIG_DIR ?? join(process.env.HOME ?? ".", ".thebe"),
    "config.json"
  );
}

// A malformed optional entry must not discard other providers or owner settings.
const optionalNumber = z.number().optional().catch(undefined);
const optionalString = z.string().optional().catch(undefined);
const startupPaths = z.object({
  workspacePath: z.string().nullish(),
  outputDirectory: z.string().nullish(),
});

const runtimePreferences = z.object({
  watchdog: z
    .object({
      intervalMs: optionalNumber,
      goalFirstMs: optionalNumber,
      goalSecondMs: optionalNumber,
      workerFirstMs: optionalNumber,
      workerSecondMs: optionalNumber,
    })
    .optional()
    .catch(undefined),
  providers: z
    .record(z.string(), z.object({ baseUrl: optionalString }).catch({}))
    .optional()
    .catch(undefined),
  plugins: z
    .object({
      builtin: z
        .record(z.string(), z.boolean().optional().catch(undefined))
        .optional()
        .catch(undefined),
      codemodeMode: optionalString,
    })
    .optional()
    .catch(undefined),
});

function preferences(raw: Record<string, unknown>) {
  return { ...pickSettings(raw), ...runtimePreferences.parse(raw) };
}

export function loadRuntimePreferences(configPath = thebeUserConfigPath()) {
  return preferences(readConfig(configPath));
}

export function loadThebeUserConfig(configPath = thebeUserConfigPath()) {
  const raw = readConfig(configPath);
  const paths = startupPaths.safeParse(raw);
  if (!paths.success) {
    const key = paths.error.issues[0]?.path.join(".");
    throw new Error(`Invalid ${key} in config.json. Expected a string.`);
  }
  // Runtime selection validates the persisted value only when THEBE_RUNTIME is unset.
  return { ...preferences(raw), runtime: raw.runtime };
}

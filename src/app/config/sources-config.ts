import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomicSync } from "../../atomic-write.ts";

export function defaultSourcesConfigDir(
  env: NodeJS.ProcessEnv = process.env
): string {
  return env.THEBE_CONFIG_DIR?.trim() || join(env.HOME ?? ".", ".thebe");
}

export type SourcesConfig = {
  containerHealth: boolean;
  downloadCompleted: boolean;
  intervalMs: number;
};

export type SourcesSettingsView = {
  sources: SourcesConfig;
  evalMaxPerHour: number;
  envOverridden: boolean;
};

export type SourcesSettingsPatch = {
  sources?: Partial<SourcesConfig>;
  evalMaxPerHour?: number;
};

const DEFAULT_INTERVAL_MS = 60_000;
const DEFAULT_EVAL_MAX_PER_HOUR = 60;

function readConfigObject(configDir: string): Record<string, unknown> {
  try {
    const raw = readFileSync(join(configDir, "config.json"), "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parseEnvSourcesList(env: NodeJS.ProcessEnv): {
  containerHealth: boolean;
  downloadCompleted: boolean;
} | null {
  const raw = env.THEBE_SOURCES?.trim();
  if (!raw) return null;
  const names = raw
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  if (names.length === 0) return null;
  return {
    containerHealth: names.includes("container-health"),
    downloadCompleted: names.includes("download-completed"),
  };
}

function parseWholeNumber(value: unknown, min: number): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const floored = Math.floor(value);
  return floored >= min ? floored : undefined;
}

/**
 * Loads event watcher (`sources`) and background eval rate-limit (`evalMaxPerHour`)
 * from `config.json`, with `THEBE_SOURCES`, `THEBE_SOURCE_INTERVAL_MS`, and
 * `THEBE_EVAL_MAX_PER_HOUR` environment variables taking precedence when set.
 */
export function loadSourcesConfig(
  configDir: string,
  env: NodeJS.ProcessEnv = process.env
): SourcesSettingsView {
  const root = readConfigObject(configDir);
  const storedSources =
    root.sources &&
    typeof root.sources === "object" &&
    !Array.isArray(root.sources)
      ? (root.sources as Record<string, unknown>)
      : {};

  const envSources = parseEnvSourcesList(env);
  const envIntervalRaw = env.THEBE_SOURCE_INTERVAL_MS?.trim();
  const envInterval = envIntervalRaw ? Number(envIntervalRaw) : Number.NaN;
  const hasEnvInterval = Number.isFinite(envInterval) && envInterval >= 1000;

  const envEvalRaw = env.THEBE_EVAL_MAX_PER_HOUR?.trim();
  const envEval = envEvalRaw ? Number(envEvalRaw) : Number.NaN;
  const hasEnvEval = Number.isInteger(envEval) && envEval >= 0;

  const intervalMs = hasEnvInterval
    ? Math.floor(envInterval)
    : (parseWholeNumber(storedSources.intervalMs, 1000) ?? DEFAULT_INTERVAL_MS);

  const evalMaxPerHour = hasEnvEval
    ? envEval
    : (parseWholeNumber(root.evalMaxPerHour, 0) ?? DEFAULT_EVAL_MAX_PER_HOUR);

  return {
    sources: {
      containerHealth: envSources
        ? envSources.containerHealth
        : storedSources.containerHealth === true,
      downloadCompleted: envSources
        ? envSources.downloadCompleted
        : storedSources.downloadCompleted === true,
      intervalMs,
    },
    evalMaxPerHour,
    envOverridden: Boolean(envSources || hasEnvInterval || hasEnvEval),
  };
}

/**
 * Persists event watcher (`sources`) and `evalMaxPerHour` settings to `config.json`.
 */
export function saveSourcesConfig(
  configDir: string,
  patch: SourcesSettingsPatch,
  env: NodeJS.ProcessEnv = process.env
): SourcesSettingsView {
  const root = readConfigObject(configDir);
  const current = loadSourcesConfig(configDir, {});

  const nextSources: SourcesConfig = {
    containerHealth:
      typeof patch.sources?.containerHealth === "boolean"
        ? patch.sources.containerHealth
        : current.sources.containerHealth,
    downloadCompleted:
      typeof patch.sources?.downloadCompleted === "boolean"
        ? patch.sources.downloadCompleted
        : current.sources.downloadCompleted,
    intervalMs:
      parseWholeNumber(patch.sources?.intervalMs, 1000) ??
      current.sources.intervalMs,
  };

  const nextEvalMaxPerHour =
    parseWholeNumber(patch.evalMaxPerHour, 0) ?? current.evalMaxPerHour;

  const nextRoot: Record<string, unknown> = {
    ...root,
    sources: nextSources,
    evalMaxPerHour: nextEvalMaxPerHour,
  };

  mkdirSync(configDir, { recursive: true });
  writeFileAtomicSync(
    join(configDir, "config.json"),
    `${JSON.stringify(nextRoot, null, 2)}\n`
  );
  return loadSourcesConfig(configDir, env);
}

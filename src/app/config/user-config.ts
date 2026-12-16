import { readFileSync } from "node:fs";
import { join } from "node:path";

export function thebeUserConfigPath(): string {
  return join(
    process.env.THEBE_CONFIG_DIR ?? join(process.env.HOME ?? ".", ".thebe"),
    "config.json"
  );
}

type UserConfig = {
  autoCompact?: boolean;
  autoSummary?: boolean;
  autoSummaryDelayMs?: number;
  /** "dsh" or "pi"; THEBE_RUNTIME wins when set. */
  runtime?: string;
  /** As written in config.json. */
  permissionMode?: string;
  maxSubagentConcurrency?: number;
  maxSubagentsPerParent?: number;
  watchdog?: {
    intervalMs?: number;
    goalFirstMs?: number;
    goalSecondMs?: number;
    workerFirstMs?: number;
    workerSecondMs?: number;
  };
  workspacePath?: string;
  outputDirectory?: string;
  providers?: Record<string, { baseUrl?: string }>;
};

export function loadThebeUserConfig(): UserConfig {
  try {
    const configPath = thebeUserConfigPath();
    const parsed = JSON.parse(readFileSync(configPath, "utf8")) as UserConfig;
    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

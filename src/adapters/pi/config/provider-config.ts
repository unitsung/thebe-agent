import { mkdirSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { writeFileAtomicSync } from "../../../atomic-write.ts";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { RuntimeProviderConfiguration } from "../../../agent/runtime/interface.ts";

// --- agent-dir.ts ---

/** Merge user/env base URLs into agentDir/models.json. */
export function syncAgentModelsFile(agentDir: string): void {
  mkdirSync(agentDir, { recursive: true });
  const modelsPath = `${agentDir}/models.json`;
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(readFileSync(modelsPath, "utf8")) as Record<
      string,
      unknown
    >;
  } catch (error) {
    // A corrupt models.json holds every provider definition; writing the
    // merged result over it would erase them. Leave the file for the owner.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new Error(
        `Refusing to overwrite ${modelsPath}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }
  const providers = (data.providers ?? {}) as Record<
    string,
    Record<string, unknown>
  >;
  try {
    const userConfig = loadThebeUserConfig();
    if (userConfig.providers) {
      for (const [pId, pCfg] of Object.entries(userConfig.providers)) {
        if (pCfg?.baseUrl) {
          providers[pId] = { ...providers[pId], baseUrl: pCfg.baseUrl };
        }
      }
    }
  } catch {}
  if (process.env.OPENAI_BASE_URL) {
    providers["openai"] = {
      ...providers["openai"],
      baseUrl: process.env.OPENAI_BASE_URL,
    };
  }
  if (process.env.ANTHROPIC_BASE_URL) {
    providers["anthropic"] = {
      ...providers["anthropic"],
      baseUrl: process.env.ANTHROPIC_BASE_URL,
    };
  }
  data.providers = providers;
  writeFileAtomicSync(modelsPath, JSON.stringify(data, null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
}

// --- provider-store.ts ---

/** Serialized, atomic updates preserve unrelated Pi configuration and never return credentials. */
export function createProviderConfigurationStore(
  agentDir: string,
  legacyConfigPath?: string
) {
  const path = join(agentDir, "models.json");
  let pending: Promise<unknown> = Promise.resolve();
  async function read(): Promise<Record<string, any>> {
    try {
      return JSON.parse(await readFile(path, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw error;
    }
  }
  function mutate(
    providerId: string,
    change: (data: Record<string, any>) => void
  ) {
    const operation = pending.then(async () => {
      const data = await read();
      change(data);
      if (legacyConfigPath)
        removeLegacyProviderOverride(legacyConfigPath, providerId);
      await mkdir(agentDir, { recursive: true });
      const temporary = `${path}.${randomUUID()}.tmp`;
      await writeFile(temporary, JSON.stringify(data, null, 2), {
        mode: 0o600,
      });
      await rename(temporary, path);
    });
    pending = operation.catch(() => {});
    return operation;
  }
  return {
    async get(
      providerId: string
    ): Promise<RuntimeProviderConfiguration | undefined> {
      await pending;
      const p = (await read()).providers?.[providerId];
      if (!p?.baseUrl || !p.api || !Array.isArray(p.models)) return undefined;
      return {
        providerId,
        name: p.name,
        baseUrl: p.baseUrl,
        api: p.api,
        models: p.models.map((m: any) => ({
          id: m.id,
          name: m.name,
          contextWindow: m.contextWindow,
          maxTokens: m.maxTokens,
          reasoning: m.reasoning,
          input: m.input,
          thinkingLevelMap: m.thinkingLevelMap,
        })),
      };
    },
    save(configuration: RuntimeProviderConfiguration) {
      return mutate(configuration.providerId, (data) => {
        const { providerId, ...configurationFields } = configuration;
        data.providers ??= {};
        const previous = data.providers[providerId];
        const models = configuration.models.map((model) => {
          const retained = previous?.models?.find(
            (item: any) => item.id === model.id
          );
          const merged = { ...retained, ...model };
          return merged;
        });
        data.providers[providerId] = {
          ...previous,
          ...configurationFields,
          models,
        };
      });
    },
    delete(providerId: string) {
      return mutate(providerId, (data) => {
        if (data.providers) delete data.providers[providerId];
      });
    },
  };
}

// --- user-config.ts ---

/** Official Pi default: compact when usage exceeds contextWindow - reserveTokens. */
export const DEFAULT_COMPACTION_RESERVE_TOKENS = 16_384;

export function thebeUserConfigPath(): string {
  return join(
    process.env.THEBE_CONFIG_DIR ?? join(process.env.HOME ?? ".", ".thebe"),
    "config.json"
  );
}

/** API-managed providers live in models.json. Remove the obsolete startup override. */
export function removeLegacyProviderOverride(
  path: string,
  providerId: string
): void {
  let config: Record<string, any>;
  try {
    config = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  if (!config.providers || !Object.hasOwn(config.providers, providerId)) return;
  delete config.providers[providerId];
  const temporary = `${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify(config, null, 2), { mode: 0o600 });
  renameSync(temporary, path);
}

export function loadThebeUserConfig(): {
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
} {
  try {
    const configPath = thebeUserConfigPath();
    const parsed = JSON.parse(readFileSync(configPath, "utf8")) as {
      autoCompact?: boolean;
      autoSummary?: boolean;
      autoSummaryDelayMs?: number;
      runtime?: string;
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
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

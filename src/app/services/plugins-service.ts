import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { CustomToolDefinition } from "../../agent/runtime/interface.ts";
import {
  BUILTIN_PLUGIN_CATALOG,
  CURATED_COMMUNITY_PLUGINS,
  RECOMMENDED_SKILL_PACKS,
  type BuiltinPluginId,
  type BuiltinPluginState,
  type InstalledCommunityPlugin,
  type PluginsOverview,
} from "../../agent/extensions/plugins.ts";
import { writeFileAtomicSync } from "../../atomic-write.ts";
import {
  createPiPackageAdapter,
  type PiPackageAdapter,
} from "../../adapters/pi/packages.ts";
import {
  installDshBundle,
  listDshBundles,
  removeDshBundle,
  toggleDshBundle,
} from "../../adapters/dsh/bundles.ts";
import type { RuntimeSettings } from "../runtime/runtime-settings.ts";

export type CommunitySearchHit = {
  name: string;
  source: string;
  version: string;
  description: string;
  url?: string;
};

/** Badge figures for a plugin card, fetched server-side and cached. */
export type PluginRepoMeta = {
  repo?: string;
  stars?: number;
  npm?: string;
  version?: string;
};

const REPO_META_TTL_MS = 10 * 60_000;
const REPO_META_FAILURE_TTL_MS = 60_000;
const REPO_META_CACHE_LIMIT = 200;
const REPO_SLUG_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const NPM_NAME_PATTERN =
  /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;

async function fetchGithubStars(
  repo: string,
  fetchFn: typeof fetch
): Promise<number | undefined> {
  const response = await fetchFn(`https://api.github.com/repos/${repo}`, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "thebe-core",
    },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) return undefined;
  const body = (await response.json()) as { stargazers_count?: unknown };
  return typeof body.stargazers_count === "number"
    ? body.stargazers_count
    : undefined;
}

async function fetchNpmVersion(
  packageName: string,
  fetchFn: typeof fetch
): Promise<string | undefined> {
  const response = await fetchFn(
    `https://registry.npmjs.org/${encodeURIComponent(packageName)}/latest`,
    { signal: AbortSignal.timeout(8_000) }
  );
  if (!response.ok) return undefined;
  const body = (await response.json()) as { version?: unknown };
  return typeof body.version === "string" ? body.version : undefined;
}

export interface PluginsService {
  overview(): Promise<PluginsOverview>;
  searchCommunityRegistry(query: string): Promise<CommunitySearchHit[]>;
  repoMeta(input: { repo?: string; npm?: string }): Promise<PluginRepoMeta>;
  setBuiltinEnabled(id: string, enabled: boolean): Promise<PluginsOverview>;
  setCodemodeMode(mode: "on" | "only"): Promise<PluginsOverview>;
  toggleDshBundle(
    packageName: string,
    enabled: boolean
  ): Promise<PluginsOverview>;
  installPackage(
    source: string,
    scope?: "user" | "project"
  ): Promise<PluginsOverview>;
  removePackage(
    source: string,
    scope?: "user" | "project"
  ): Promise<PluginsOverview>;
  updatePackages(source?: string): Promise<PluginsOverview>;
  activeTools(): CustomToolDefinition[];
}

function readRawConfigObject(configPath: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(readFileSync(configPath, "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Missing or unreadable config.json falls back to an empty object.
  }
  return {};
}

function readBuiltinOverrides(
  configPath: string
): Partial<Record<BuiltinPluginId, boolean>> {
  const raw = readRawConfigObject(configPath);
  const plugins = raw.plugins;
  if (!plugins || typeof plugins !== "object" || Array.isArray(plugins)) {
    return {};
  }
  const builtin = (plugins as Record<string, unknown>).builtin;
  if (!builtin || typeof builtin !== "object" || Array.isArray(builtin)) {
    return {};
  }
  const result: Partial<Record<BuiltinPluginId, boolean>> = {};
  for (const item of BUILTIN_PLUGIN_CATALOG) {
    const val = (builtin as Record<string, unknown>)[item.id];
    if (typeof val === "boolean") {
      result[item.id] = val;
    }
  }
  return result;
}

function readCodemodeMode(configPath: string): "on" | "only" {
  const raw = readRawConfigObject(configPath);
  const plugins = raw.plugins;
  if (!plugins || typeof plugins !== "object" || Array.isArray(plugins)) {
    return "on";
  }
  return (plugins as Record<string, unknown>).codemodeMode === "only"
    ? "only"
    : "on";
}

function updatePluginsConfig(
  configPath: string,
  updater: (plugins: Record<string, unknown>) => void
): void {
  mkdirSync(dirname(configPath), { recursive: true });
  const current = readRawConfigObject(configPath);
  const plugins =
    current.plugins &&
    typeof current.plugins === "object" &&
    !Array.isArray(current.plugins)
      ? { ...(current.plugins as Record<string, unknown>) }
      : {};
  updater(plugins);
  writeFileAtomicSync(
    configPath,
    `${JSON.stringify({ ...current, plugins }, null, 2)}\n`
  );
}

function writeCodemodeMode(configPath: string, mode: "on" | "only"): void {
  updatePluginsConfig(configPath, (plugins) => {
    plugins.codemodeMode = mode;
  });
}

function writeBuiltinOverride(
  configPath: string,
  id: BuiltinPluginId,
  enabled: boolean
): void {
  updatePluginsConfig(configPath, (plugins) => {
    const builtin =
      plugins.builtin &&
      typeof plugins.builtin === "object" &&
      !Array.isArray(plugins.builtin)
        ? { ...(plugins.builtin as Record<string, unknown>) }
        : {};
    builtin[id] = enabled;
    plugins.builtin = builtin;
  });
}

export function createPluginsService(options: {
  configPath: string;
  workspacePath: string;
  agentDir: string;
  outputDirectory: string;
  runtimeSettings?: () => RuntimeSettings | undefined;
  packages?: PiPackageAdapter;
  fetch?: typeof fetch;
}): PluginsService {
  const pkgAdapter =
    options.packages ??
    createPiPackageAdapter({
      cwd: options.workspacePath,
      agentDir: options.agentDir,
    });

  function buildBuiltinState(): BuiltinPluginState[] {
    const overrides = readBuiltinOverrides(options.configPath);
    return BUILTIN_PLUGIN_CATALOG.map((item) => ({
      ...item,
      enabled:
        typeof overrides[item.id] === "boolean"
          ? overrides[item.id]!
          : item.defaultEnabled,
    }));
  }

  function runtimeStatus(): {
    activeRuntimeId: string;
    configuredRuntime: string | null;
    isPiActive: boolean;
  } {
    const view = options.runtimeSettings?.()?.get();
    const activeRuntimeId = view?.active ?? "pi-coding-agent";
    const configuredRuntime = view?.configured ?? null;
    const isPiActive =
      activeRuntimeId === "pi" || activeRuntimeId === "pi-coding-agent";
    return { activeRuntimeId, configuredRuntime, isPiActive };
  }

  async function overview(): Promise<PluginsOverview> {
    const { activeRuntimeId, configuredRuntime, isPiActive } = runtimeStatus();
    const engine: "pi" | "dsh" = isPiActive ? "pi" : "dsh";
    let installed: InstalledCommunityPlugin[] = [];
    let dshBundles: PluginsOverview["community"]["dshBundles"];
    let reason: string | undefined;
    if (isPiActive) {
      try {
        installed = await pkgAdapter.listConfiguredPackages();
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
      }
    } else {
      try {
        dshBundles = await listDshBundles({
          configPath: options.configPath,
          agentDir: options.agentDir,
        });
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
      }
    }
    return {
      builtin: buildBuiltinState(),
      codemodeMode: readCodemodeMode(options.configPath),
      recommendedSkills: [...RECOMMENDED_SKILL_PACKS],
      community: {
        supported: true,
        engine,
        activeRuntimeId,
        configuredRuntime,
        ...(reason ? { reason } : {}),
        installed,
        suggestions: [...CURATED_COMMUNITY_PLUGINS],
        ...(dshBundles ? { dshBundles } : {}),
      },
    };
  }

  const repoMetaCache = new Map<
    string,
    { expiresAt: number; value: PluginRepoMeta }
  >();

  async function repoMeta(input: {
    repo?: string;
    npm?: string;
  }): Promise<PluginRepoMeta> {
    const repo = input.repo?.trim() || undefined;
    const npm = input.npm?.trim() || undefined;
    if (!repo && !npm) {
      throw new Error("repo or npm is required");
    }
    if (repo && !REPO_SLUG_PATTERN.test(repo)) {
      throw new Error("repo must look like owner/name");
    }
    if (npm && !NPM_NAME_PATTERN.test(npm)) {
      throw new Error("npm must be a package name");
    }
    const key = `${repo ?? ""}|${npm ?? ""}`;
    const now = Date.now();
    const cached = repoMetaCache.get(key);
    if (cached && cached.expiresAt > now) return cached.value;

    const fetchFn = options.fetch ?? fetch;
    // A network failure only omits that figure; the card renders without it.
    const [stars, version] = await Promise.all([
      repo
        ? fetchGithubStars(repo, fetchFn).catch(() => undefined)
        : Promise.resolve(undefined),
      npm
        ? fetchNpmVersion(npm, fetchFn).catch(() => undefined)
        : Promise.resolve(undefined),
    ]);
    const value: PluginRepoMeta = {
      ...(repo ? { repo } : {}),
      ...(stars === undefined ? {} : { stars }),
      ...(npm ? { npm } : {}),
      ...(version === undefined ? {} : { version }),
    };
    const ok = stars !== undefined || version !== undefined;
    if (repoMetaCache.size >= REPO_META_CACHE_LIMIT) {
      const oldest = repoMetaCache.keys().next().value;
      if (oldest !== undefined) repoMetaCache.delete(oldest);
    }
    repoMetaCache.set(key, {
      value,
      expiresAt: now + (ok ? REPO_META_TTL_MS : REPO_META_FAILURE_TTL_MS),
    });
    return value;
  }

  return {
    overview,
    repoMeta,
    async searchCommunityRegistry(
      query: string
    ): Promise<CommunitySearchHit[]> {
      const { isPiActive } = runtimeStatus();
      const q = query.trim();
      const searchText = isPiActive
        ? q
          ? `keywords:pi-package ${q}`
          : "keywords:pi-package"
        : q
          ? `@deepseek-ai/dsh ${q}`
          : "@deepseek-ai/dsh-";
      const fetchFn = options.fetch ?? fetch;
      const res = await fetchFn(
        `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(searchText)}&size=15`,
        { signal: AbortSignal.timeout(8_000) }
      );
      if (!res.ok) {
        throw new Error(`npm registry search failed (${res.status})`);
      }
      const data = (await res.json()) as {
        objects?: Array<{
          package?: {
            name?: string;
            version?: string;
            description?: string;
            links?: { npm?: string };
          };
        }>;
      };
      return (data.objects ?? [])
        .filter((o) => o.package?.name)
        .map((o) => {
          const pkg = o.package!;
          return {
            name: pkg.name!,
            source: isPiActive ? `npm:${pkg.name!}` : pkg.name!,
            version: pkg.version ?? "latest",
            description: pkg.description ?? "",
            ...(pkg.links?.npm ? { url: pkg.links.npm } : {}),
          };
        });
    },
    async setBuiltinEnabled(id: string, enabled: boolean) {
      const match = BUILTIN_PLUGIN_CATALOG.find((item) => item.id === id);
      if (!match) {
        throw new Error(`Unknown built-in plugin: ${id}`);
      }
      writeBuiltinOverride(options.configPath, match.id, enabled);
      return overview();
    },
    async setCodemodeMode(mode: "on" | "only") {
      writeCodemodeMode(options.configPath, mode);
      return overview();
    },
    async toggleDshBundle(packageName: string, enabled: boolean) {
      await toggleDshBundle({
        configPath: options.configPath,
        agentDir: options.agentDir,
        packageName,
        enabled,
      });
      return overview();
    },
    async installPackage(source: string, scope = "user") {
      const { isPiActive } = runtimeStatus();
      if (isPiActive) {
        await pkgAdapter.install(source, scope);
      } else {
        const clean = source.replace(/^npm:/i, "");
        await installDshBundle({
          configPath: options.configPath,
          agentDir: options.agentDir,
          spec: clean,
        });
      }
      return overview();
    },
    async removePackage(source: string, scope = "user") {
      const { isPiActive } = runtimeStatus();
      if (isPiActive) {
        await pkgAdapter.remove(source, scope);
      } else {
        const clean = source.replace(/^npm:/i, "");
        await removeDshBundle({
          configPath: options.configPath,
          agentDir: options.agentDir,
          packageName: clean,
        });
      }
      return overview();
    },
    async updatePackages(source?: string) {
      const { isPiActive } = runtimeStatus();
      if (!isPiActive) {
        throw new Error(
          "DSH official bundles track your installed DSH SDK version."
        );
      }
      await pkgAdapter.update(source);
      return overview();
    },
    activeTools(): CustomToolDefinition[] {
      return [];
    },
  };
}

import type { LoadExtensionsResult } from "@earendil-works/pi-coding-agent";
import { mkdirSync } from "node:fs";
import type { InstalledCommunityPlugin } from "../../agent/extensions/plugins.ts";
import { piDistUrl } from "./sdk/load-pi.ts";

export interface PiPackageAdapter {
  listConfiguredPackages(): Promise<InstalledCommunityPlugin[]>;
  install(source: string, scope?: "user" | "project"): Promise<void>;
  remove(source: string, scope?: "user" | "project"): Promise<boolean>;
  update(source?: string): Promise<void>;
}

const UNSAFE_CHARS_RE = /[\s"'`$;&|<>(){}\\]/;

export function validatePackageSource(raw: string): string {
  const source = raw.trim();
  if (!source) {
    throw new Error("Package source must not be empty");
  }
  if (source.length > 200) {
    throw new Error("Package source exceeds maximum length (200 characters)");
  }
  if (UNSAFE_CHARS_RE.test(source) || source.includes("..")) {
    throw new Error("Package source contains disallowed characters");
  }
  const npmSpecRe =
    /^npm:(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+(?:@[a-zA-Z0-9._^~-]+)?$/i;
  const bareNpmRe =
    /^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*(?:@[a-zA-Z0-9._^~-]+)?$/i;
  const gitSpecRe =
    /^(?:git:)?https:\/\/(?:github\.com|gitlab\.com|bitbucket\.org)\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+(?:\.git)?(?:#[a-zA-Z0-9._/-]+)?$/;
  const shortGitRe =
    /^git:[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9._-]+)?$/;

  if (
    npmSpecRe.test(source) ||
    bareNpmRe.test(source) ||
    gitSpecRe.test(source) ||
    shortGitRe.test(source)
  ) {
    return source;
  }
  throw new Error(
    "Unsupported package source format. Use npm:<pkg>, <@scope/pkg>, git:<owner/repo>, or https://github.com/<owner>/<repo>."
  );
}

async function openManager({
  cwd,
  agentDir,
}: {
  cwd: string;
  agentDir: string;
}) {
  mkdirSync(cwd, { recursive: true });
  mkdirSync(agentDir, { recursive: true });
  const { DefaultPackageManager, SettingsManager } =
    await import("@earendil-works/pi-coding-agent");
  return new DefaultPackageManager({
    cwd,
    agentDir,
    settingsManager: SettingsManager.create(cwd, agentDir),
    commandOutput: "capture",
  });
}

export function readPiSdkVersion(
  dependencies: Record<string, string>
): string | undefined {
  return dependencies["@earendil-works/pi-coding-agent"];
}

export function createPiPackageAdapter(options: {
  cwd: string;
  agentDir: string;
}): PiPackageAdapter {
  return {
    async listConfiguredPackages(): Promise<InstalledCommunityPlugin[]> {
      const manager = await openManager(options);
      return manager.listConfiguredPackages().map((pkg) => ({
        source: pkg.source,
        scope: pkg.scope,
        ...(pkg.filtered ? { filtered: true } : {}),
        ...(pkg.installedPath ? { installedPath: pkg.installedPath } : {}),
      }));
    },
    async install(source: string, scope = "user"): Promise<void> {
      const validated = validatePackageSource(source);
      const manager = await openManager(options);
      await manager.installAndPersist(validated, {
        local: scope === "project",
      });
    },
    async remove(source: string, scope = "user"): Promise<boolean> {
      const validated = validatePackageSource(source);
      const manager = await openManager(options);
      return manager.removeAndPersist(validated, {
        local: scope === "project",
      });
    },
    async update(source?: string): Promise<void> {
      const validated = source ? validatePackageSource(source) : undefined;
      const manager = await openManager(options);
      await manager.update(validated);
    },
  };
}

export async function resolveInstalledPackageResources(options: {
  cwd: string;
  agentDir: string;
}): Promise<{ extensionPaths: string[]; skillPaths: string[] }> {
  try {
    const manager = await openManager(options);
    if (manager.listConfiguredPackages().length === 0) {
      return { extensionPaths: [], skillPaths: [] };
    }
    const resolved = await manager.resolve(async () => "skip");
    return {
      extensionPaths: (resolved.extensions ?? [])
        .filter((e) => e.enabled && e.path)
        .map((e) => e.path),
      skillPaths: (resolved.skills ?? [])
        .filter((s) => s.enabled && s.path)
        .map((s) => s.path),
    };
  } catch (error) {
    console.warn(
      `pi-packages: failed resolving installed packages: ${error instanceof Error ? error.message : String(error)}`
    );
    return { extensionPaths: [], skillPaths: [] };
  }
}

export async function loadPiPackageExtensions(options: {
  paths: string[];
  cwd: string;
  eventBus: unknown;
  runtime: unknown;
}): Promise<LoadExtensionsResult["extensions"]> {
  if (options.paths.length === 0) return [];
  try {
    const loaderMod = (await import(
      piDistUrl("core/extensions/loader.js")
    )) as {
      loadExtensions: (
        paths: string[],
        cwd: string,
        eventBus?: unknown,
        runtime?: unknown
      ) => Promise<LoadExtensionsResult>;
    };
    const result = await loaderMod.loadExtensions(
      options.paths,
      options.cwd,
      options.eventBus,
      options.runtime
    );
    for (const err of result.errors ?? []) {
      console.warn(`pi-packages: extension error (${err.path}): ${err.error}`);
    }
    return result.extensions ?? [];
  } catch (error) {
    console.warn(
      `pi-packages: failed loading community extensions: ${error instanceof Error ? error.message : String(error)}`
    );
    return [];
  }
}

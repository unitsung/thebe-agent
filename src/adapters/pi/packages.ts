import { mkdirSync } from "node:fs";
import type { InstalledCommunityPlugin } from "../../agent/extensions/plugins.ts";
import { loadPiSdk, piDistUrl } from "./sdk/load-pi.ts";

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

type RawPackageManager = {
  listConfiguredPackages(): Array<{
    source: string;
    scope: "user" | "project";
    filtered?: boolean;
    installedPath?: string;
  }>;
  resolve(
    onMissing?: (source: string) => Promise<"install" | "skip" | "error">
  ): Promise<{
    extensions?: Array<{ path: string; enabled: boolean }>;
    skills?: Array<{ path: string; enabled: boolean }>;
  }>;
  installAndPersist(
    source: string,
    options?: { local?: boolean }
  ): Promise<void>;
  removeAndPersist(
    source: string,
    options?: { local?: boolean }
  ): Promise<boolean>;
  update(source?: string): Promise<void>;
};

export function readPiSdkVersion(
  dependencies: Record<string, string>
): string | undefined {
  return dependencies["@earendil-works/pi-coding-agent"];
}

export function createPiPackageAdapter(options: {
  cwd: string;
  agentDir: string;
}): PiPackageAdapter {
  async function openManager(): Promise<RawPackageManager> {
    mkdirSync(options.cwd, { recursive: true });
    mkdirSync(options.agentDir, { recursive: true });
    const sdk = await loadPiSdk();
    const settingsManager = sdk.SettingsManager.create(
      options.cwd,
      options.agentDir
    );
    const mod = (await import(piDistUrl("core/package-manager.js"))) as {
      DefaultPackageManager: new (opts: {
        cwd: string;
        agentDir: string;
        settingsManager: unknown;
        commandOutput?: "inherit" | "capture";
      }) => RawPackageManager;
    };
    return new mod.DefaultPackageManager({
      cwd: options.cwd,
      agentDir: options.agentDir,
      settingsManager,
      commandOutput: "capture",
    });
  }

  return {
    async listConfiguredPackages(): Promise<InstalledCommunityPlugin[]> {
      const manager = await openManager();
      return manager.listConfiguredPackages().map((pkg) => ({
        source: pkg.source,
        scope: pkg.scope,
        ...(pkg.filtered ? { filtered: true } : {}),
        ...(pkg.installedPath ? { installedPath: pkg.installedPath } : {}),
      }));
    },
    async install(source: string, scope = "user"): Promise<void> {
      const validated = validatePackageSource(source);
      const manager = await openManager();
      await manager.installAndPersist(validated, {
        local: scope === "project",
      });
    },
    async remove(source: string, scope = "user"): Promise<boolean> {
      const validated = validatePackageSource(source);
      const manager = await openManager();
      return manager.removeAndPersist(validated, {
        local: scope === "project",
      });
    },
    async update(source?: string): Promise<void> {
      const validated = source ? validatePackageSource(source) : undefined;
      const manager = await openManager();
      await manager.update(validated);
    },
  };
}

export async function resolveInstalledPackageResources(options: {
  cwd: string;
  agentDir: string;
}): Promise<{ extensionPaths: string[]; skillPaths: string[] }> {
  try {
    mkdirSync(options.cwd, { recursive: true });
    mkdirSync(options.agentDir, { recursive: true });
    const sdk = await loadPiSdk();
    const settingsManager = sdk.SettingsManager.create(
      options.cwd,
      options.agentDir
    );
    const mod = (await import(piDistUrl("core/package-manager.js"))) as {
      DefaultPackageManager: new (opts: {
        cwd: string;
        agentDir: string;
        settingsManager: unknown;
        commandOutput?: "inherit" | "capture";
      }) => RawPackageManager;
    };
    const manager = new mod.DefaultPackageManager({
      cwd: options.cwd,
      agentDir: options.agentDir,
      settingsManager,
      commandOutput: "capture",
    });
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
}): Promise<unknown[]> {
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
      ) => Promise<{
        extensions: unknown[];
        errors: Array<{ path: string; error: string }>;
      }>;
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

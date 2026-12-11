import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { writeFileAtomicSync } from "../../atomic-write.ts";

const execFileAsync = promisify(execFile);

export type DshBundleKind = "optional" | "connector" | "on-demand" | "custom";

export type DshBundleCatalogItem = {
  packageName: string;
  title: string;
  description: string;
  kind: DshBundleKind;
  installed: boolean;
  enabled: boolean;
  patchPath?: string;
};

type OfficialCatalogEntry = {
  packageName: string;
  meta?: {
    title?: Record<string, string>;
    description?: Record<string, string>;
  };
};

type OfficialBundlesMod = {
  OPTIONAL_BUNDLES: readonly string[];
  ON_DEMAND_BUNDLES: readonly string[];
  CONNECTOR_BUNDLES: readonly string[];
  OFFICIAL_CONNECTOR_CATALOG: readonly OfficialCatalogEntry[];
  OFFICIAL_ON_DEMAND_CATALOG: readonly OfficialCatalogEntry[];
};

const UNSAFE_SPEC_RE = /[\s"'`$;&|<>(){}\\]/;

export function validateDshBundleSpec(raw: string): string {
  const spec = raw.trim();
  if (!spec || spec.length > 200) {
    throw new Error("DSH bundle package spec must be 1-200 characters");
  }
  if (UNSAFE_SPEC_RE.test(spec) || spec.includes("..")) {
    throw new Error("DSH bundle spec contains disallowed characters");
  }
  const npmSpecRe =
    /^(?:@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*(?:@[a-zA-Z0-9._^~-]+)?$/i;
  if (!npmSpecRe.test(spec)) {
    throw new Error(
      "DSH bundle spec must be a valid npm package name (e.g. @deepseek-ai/dsh-timeline)"
    );
  }
  return spec;
}

function readRawConfig(configPath: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(readFileSync(configPath, "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Missing or invalid config.json defaults to empty object.
  }
  return {};
}

export function readEnabledDshBundles(configPath: string): string[] {
  const cfg = readRawConfig(configPath);
  const plugins = cfg.plugins;
  if (!plugins || typeof plugins !== "object" || Array.isArray(plugins)) {
    return [];
  }
  const list = (plugins as Record<string, unknown>).dshBundles;
  if (!Array.isArray(list)) return [];
  return [
    ...new Set(
      list.filter(
        (x): x is string => typeof x === "string" && x.trim().length > 0
      )
    ),
  ];
}

export function writeEnabledDshBundles(
  configPath: string,
  enabled: readonly string[]
): void {
  mkdirSync(dirname(configPath), { recursive: true });
  const cfg = readRawConfig(configPath);
  const plugins =
    cfg.plugins &&
    typeof cfg.plugins === "object" &&
    !Array.isArray(cfg.plugins)
      ? { ...(cfg.plugins as Record<string, unknown>) }
      : {};
  plugins.dshBundles = [...new Set(enabled)];
  writeFileAtomicSync(
    configPath,
    `${JSON.stringify({ ...cfg, plugins }, null, 2)}\n`,
    { encoding: "utf8", mode: 0o600 }
  );
}

function resolvePackageDir(
  pkgName: string,
  agentDir?: string
): string | undefined {
  if (agentDir) {
    const customCandidate = join(
      agentDir,
      "dsh-bundles",
      "node_modules",
      pkgName
    );
    if (existsSync(join(customCandidate, "package.json"))) {
      return customCandidate;
    }
  }
  try {
    const req = createRequire(import.meta.url);
    const pkgJsonPath = req.resolve(`${pkgName}/package.json`);
    return dirname(pkgJsonPath);
  } catch {
    return undefined;
  }
}

function readBundleMetadata(
  pkgDir: string,
  fallbackName: string
): { title: string; description: string; patchPath?: string } {
  let title = fallbackName.replace(/^@deepseek-ai\/dsh-/, "");
  let description = "";
  let patchPath: string | undefined;
  try {
    const pkg = JSON.parse(
      readFileSync(join(pkgDir, "package.json"), "utf8")
    ) as {
      description?: string;
      dsh?: { bundle?: { patch?: string } };
    };
    if (pkg.description) description = pkg.description;
    const relPatch = pkg.dsh?.bundle?.patch;
    if (typeof relPatch === "string" && relPatch.trim()) {
      const resolved = resolve(pkgDir, relPatch);
      if (existsSync(resolved)) patchPath = resolved;
    } else if (existsSync(join(pkgDir, "cordis.patch.yml"))) {
      patchPath = join(pkgDir, "cordis.patch.yml");
    }
  } catch {
    // ignore metadata read errors
  }
  for (const loc of ["zh-CN.json", "zh.json", "en-US.json", "en.json"]) {
    const locFile = join(pkgDir, "locale", loc);
    if (!existsSync(locFile)) continue;
    try {
      const parsed = JSON.parse(readFileSync(locFile, "utf8")) as {
        meta?: { title?: string; description?: string };
      };
      if (parsed.meta?.title) title = parsed.meta.title;
      if (parsed.meta?.description) description = parsed.meta.description;
      break;
    } catch {
      // ignore invalid locale file
    }
  }
  return { title, description, ...(patchPath ? { patchPath } : {}) };
}

async function loadOfficialBundles(): Promise<OfficialBundlesMod | undefined> {
  try {
    return (await import("@deepseek-ai/dsh-official-bundles")) as OfficialBundlesMod;
  } catch {
    return undefined;
  }
}

function localizedText(
  map: Record<string, string> | undefined,
  fallback: string
): string {
  if (!map) return fallback;
  return (
    map["zh-CN"] ||
    map.zh ||
    map["en-US"] ||
    map.en ||
    Object.values(map)[0] ||
    fallback
  );
}

export async function listDshBundles(options: {
  configPath: string;
  agentDir: string;
}): Promise<DshBundleCatalogItem[]> {
  const official = await loadOfficialBundles();
  const enabledSet = new Set(readEnabledDshBundles(options.configPath));
  const seen = new Set<string>();
  const items: DshBundleCatalogItem[] = [];

  const catalogMap = new Map<string, OfficialCatalogEntry>();
  for (const entry of [
    ...(official?.OFFICIAL_ON_DEMAND_CATALOG ?? []),
    ...(official?.OFFICIAL_CONNECTOR_CATALOG ?? []),
  ]) {
    catalogMap.set(entry.packageName, entry);
  }

  const groups: Array<{ kind: DshBundleKind; list: readonly string[] }> = [
    { kind: "optional", list: official?.OPTIONAL_BUNDLES ?? [] },
    { kind: "on-demand", list: official?.ON_DEMAND_BUNDLES ?? [] },
    { kind: "connector", list: official?.CONNECTOR_BUNDLES ?? [] },
  ];

  for (const group of groups) {
    for (const pkgName of group.list) {
      if (seen.has(pkgName)) continue;
      seen.add(pkgName);
      const pkgDir = resolvePackageDir(pkgName, options.agentDir);
      const cat = catalogMap.get(pkgName);
      const meta = pkgDir ? readBundleMetadata(pkgDir, pkgName) : undefined;
      items.push({
        packageName: pkgName,
        title:
          meta?.title ??
          localizedText(
            cat?.meta?.title,
            pkgName.replace(/^@deepseek-ai\/dsh-/, "")
          ),
        description:
          meta?.description || localizedText(cat?.meta?.description, ""),
        kind: group.kind,
        installed: Boolean(pkgDir),
        enabled: enabledSet.has(pkgName),
        ...(meta?.patchPath ? { patchPath: meta.patchPath } : {}),
      });
    }
  }

  for (const enabledName of enabledSet) {
    if (seen.has(enabledName)) continue;
    seen.add(enabledName);
    const pkgDir = resolvePackageDir(enabledName, options.agentDir);
    const meta = pkgDir ? readBundleMetadata(pkgDir, enabledName) : undefined;
    items.push({
      packageName: enabledName,
      title: meta?.title ?? enabledName,
      description: meta?.description ?? "",
      kind: "custom",
      installed: Boolean(pkgDir),
      enabled: true,
      ...(meta?.patchPath ? { patchPath: meta.patchPath } : {}),
    });
  }

  return items;
}

export async function toggleDshBundle(options: {
  configPath: string;
  agentDir: string;
  packageName: string;
  enabled: boolean;
}): Promise<DshBundleCatalogItem[]> {
  const pkgName = validateDshBundleSpec(options.packageName);
  const current = new Set(readEnabledDshBundles(options.configPath));
  if (options.enabled) {
    const pkgDir = resolvePackageDir(pkgName, options.agentDir);
    if (!pkgDir) {
      throw new Error(
        `DSH bundle "${pkgName}" is not installed yet. Install it first.`
      );
    }
    current.add(pkgName);
  } else {
    current.delete(pkgName);
  }
  writeEnabledDshBundles(options.configPath, [...current]);
  return listDshBundles({
    configPath: options.configPath,
    agentDir: options.agentDir,
  });
}

export async function installDshBundle(options: {
  configPath: string;
  agentDir: string;
  spec: string;
}): Promise<DshBundleCatalogItem[]> {
  const spec = validateDshBundleSpec(options.spec);
  const prefix = join(options.agentDir, "dsh-bundles");
  mkdirSync(prefix, { recursive: true });
  await execFileAsync(
    "npm",
    ["install", "--prefix", prefix, "--no-audit", "--no-fund", spec],
    { timeout: 120_000 }
  );
  const pkgName = spec.startsWith("@")
    ? spec.replace(/(@[^/]+\/[^@]+)(?:@.*)?$/, "$1")
    : spec.replace(/([^@]+)(?:@.*)?$/, "$1");
  const current = new Set(readEnabledDshBundles(options.configPath));
  current.add(pkgName);
  writeEnabledDshBundles(options.configPath, [...current]);
  return listDshBundles({
    configPath: options.configPath,
    agentDir: options.agentDir,
  });
}

export async function removeDshBundle(options: {
  configPath: string;
  agentDir: string;
  packageName: string;
}): Promise<DshBundleCatalogItem[]> {
  const pkgName = validateDshBundleSpec(options.packageName);
  const current = new Set(readEnabledDshBundles(options.configPath));
  current.delete(pkgName);
  writeEnabledDshBundles(options.configPath, [...current]);
  const prefix = join(options.agentDir, "dsh-bundles");
  if (existsSync(join(prefix, "node_modules", pkgName))) {
    await execFileAsync("npm", ["uninstall", "--prefix", prefix, pkgName], {
      timeout: 60_000,
    }).catch(() => {});
  }
  return listDshBundles({
    configPath: options.configPath,
    agentDir: options.agentDir,
  });
}

export function resolveActiveDshBundlePatches(
  configPath: string,
  agentDir?: string
): string[] {
  const enabled = readEnabledDshBundles(configPath);
  const patches: string[] = [];
  for (const pkgName of enabled) {
    const pkgDir = resolvePackageDir(pkgName, agentDir);
    if (!pkgDir) continue;
    const meta = readBundleMetadata(pkgDir, pkgName);
    if (meta.patchPath) patches.push(meta.patchPath);
  }
  return patches;
}

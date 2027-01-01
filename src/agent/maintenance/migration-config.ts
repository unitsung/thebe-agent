import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { httpError } from "../types.ts";
import { containsCredential } from "../security/redaction.ts";
import {
  checkedStat,
  inside,
  MigrationIssue,
  overlap,
  physical,
  readRegular,
  type Entry,
} from "./migration-files.ts";

export type ActivePaths = {
  workspacePath: string;
  outputDirectory: string;
  configDir: string;
};
export type MigrationContext = {
  env: NodeJS.ProcessEnv;
  configDir: string;
  active?: ActivePaths;
};
export type MigrationRequest = {
  root: "workspace" | "output";
  target: string;
  mode: "copy" | "empty" | "mount";
};
export function migrationContext(
  env: NodeJS.ProcessEnv,
  active?: ActivePaths
): MigrationContext {
  const configDir = resolve(
    env.THEBE_CONFIG_DIR ?? join(env.HOME ?? ".", ".thebe")
  );
  if (active && configDir !== resolve(active.configDir))
    throw httpError(409, "Core configuration changed", "config_changed");
  return { env, configDir, active };
}
function record(input: unknown): input is Record<string, unknown> {
  return !!input && typeof input === "object" && !Array.isArray(input);
}
export function requestOf(value: unknown): MigrationRequest {
  if (
    !record(value) ||
    (value.root !== "workspace" && value.root !== "output") ||
    (value.mode !== undefined &&
      value.mode !== "copy" &&
      value.mode !== "empty" &&
      value.mode !== "mount") ||
    typeof value.target !== "string" ||
    !isAbsolute(value.target) ||
    value.target.trim() !== value.target ||
    /[\p{C}\p{Zl}\p{Zp}]/u.test(value.target) ||
    value.target.split(/[\\/]/).includes("..") ||
    value.target.length > 4096 ||
    containsCredential(value.target) ||
    Object.keys(value).some((key) => !["target", "root", "mode"].includes(key))
  )
    throw httpError(400, "Invalid migration request", "invalid_body");
  return {
    root: value.root,
    mode: value.mode ?? "copy",
    target: resolve(value.target),
  };
}

export async function configuration(
  ctx: MigrationContext,
  previous?: { raw?: string }
) {
  const { env, configDir } = ctx;
  if (!(await checkedStat(configDir))?.isDirectory())
    throw new MigrationIssue("config_changed");
  const path = join(configDir, "config.json");
  const raw = previous ? previous.raw : await readRegular(path);
  let values: unknown;
  try {
    values = raw === undefined ? {} : JSON.parse(raw);
  } catch {
    throw new MigrationIssue("config_changed");
  }
  if (!record(values)) throw new MigrationIssue("config_changed");
  function setting(value: unknown, fallback?: string) {
    if (value != null && typeof value !== "string")
      throw new MigrationIssue("config_changed");
    return value?.trim() || fallback?.trim();
  }
  const workspace = setting(values.workspacePath, env.THEBE_WORKSPACE_DIR);
  const output = setting(values.outputDirectory, env.THEBE_OUTPUT_DIR);
  if (!workspace) throw new MigrationIssue("config_changed");
  const workspacePath = resolve(configDir, workspace);
  const outputDirectory = output
    ? resolve(configDir, output)
    : join(workspacePath, ".thebe", "outputs");
  const active = ctx.active;
  if (
    !previous &&
    active &&
    (resolve(active.workspacePath) !== workspacePath ||
      resolve(active.outputDirectory) !== outputDirectory)
  )
    throw new MigrationIssue("config_changed");
  return {
    path,
    raw,
    values,
    workspacePath,
    outputDirectory,
    derivedOutput: !output,
  };
}
export type MigrationConfig = Awaited<ReturnType<typeof configuration>>;

export function boundaries(
  ctx: MigrationContext,
  config: MigrationConfig,
  request: MigrationRequest
) {
  const home = resolve(ctx.env.HOME ?? ".");
  const dot = join(home, ".thebe");
  const { env } = ctx;
  const protectedRoots = [
    ctx.configDir,
    env.THEBE_AGENT_DIR ?? join(dot, "agent"),
    env.THEBE_SESSION_DIR ?? join(dot, "sessions"),
    env.THEBE_AGENT_STORE_DIR ?? join(dot, "sessions"),
    join(home, ".ssh"),
    join(home, ".gnupg"),
    join(home, ".aws"),
    join(home, ".config"),
    join(home, ".docker"),
    "/proc",
    "/dev",
    "/sys",
    "/etc",
    "/private/etc",
    ...(home === "/root" ? [] : ["/root"]),
  ].map(physical);
  const workspace = physical(config.workspacePath);
  const output = physical(config.outputDirectory);
  const source = request.root === "workspace" ? workspace : output;
  const target = physical(request.target);
  for (const path of [source, target]) {
    if (
      dirname(path) === path ||
      inside(path, physical(home)) ||
      protectedRoots.some((dir) => overlap(dir, path))
    )
      throw new MigrationIssue("protected_path");
  }
  if (
    overlap(source, target) ||
    overlap(workspace, target) ||
    overlap(output, target) ||
    (!config.derivedOutput && overlap(workspace, output))
  )
    throw new MigrationIssue("overlap");
  return protectedRoots;
}

// A configured skill is an allowlisted read. Retarget it only to the same
// verified bytes and never enable a new file at the destination.
export function skillPlan(
  config: MigrationConfig,
  source: string,
  request: MigrationRequest
) {
  const values = structuredClone(config.values);
  const root = physical(source);
  const refs = new Map<string, string>();
  if (
    values.enabledResources !== undefined &&
    !Array.isArray(values.enabledResources)
  )
    throw new MigrationIssue("skill_reference");
  for (const item of values.enabledResources ?? []) {
    if (
      record(item) &&
      item.kind === "skill" &&
      (typeof item.source !== "string" ||
        (!isAbsolute(item.source) &&
          !item.source.startsWith("thebe://skills/")))
    )
      throw new MigrationIssue("skill_reference");
    if (
      !record(item) ||
      typeof item.source !== "string" ||
      !isAbsolute(item.source)
    )
      continue;
    const path = physical(item.source);
    if (inside(physical(request.target), path))
      throw new MigrationIssue("skill_reference");
    if (!inside(root, path)) continue;
    if (
      item.kind !== "skill" ||
      typeof item.version !== "string" ||
      (refs.has(path) && refs.get(path) !== item.version)
    )
      throw new MigrationIssue("skill_reference");
    refs.set(path, item.version);
    if (request.mode === "copy")
      item.source = join(request.target, relative(root, path));
  }
  if (request.mode !== "mount")
    values[request.root === "workspace" ? "workspacePath" : "outputDirectory"] =
      request.target;
  return {
    refs,
    next:
      request.mode === "mount"
        ? config.raw
        : JSON.stringify(values, null, 2) + "\n",
    validate(entries: Entry[]) {
      if (!refs.size) return;
      const byPath = new Map(
        entries.map((file) => [join(root, file.path), file])
      );
      for (const [path, version] of refs) {
        const file = byPath.get(path);
        if (
          !file ||
          file.directory ||
          !version ||
          version !== file.digest ||
          request.mode === "empty"
        )
          throw new MigrationIssue("skill_reference");
      }
    },
  };
}

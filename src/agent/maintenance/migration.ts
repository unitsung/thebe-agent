import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  access,
  lstat,
  mkdir,
  readdir,
  rename,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeFileAtomic } from "../../atomic-write.ts";
import { httpError } from "../types.ts";
import {
  boundaries,
  configuration,
  requestOf,
  skillPlan,
  type MigrationContext,
  type MigrationRequest,
} from "./migration-config.ts";
import {
  blankDirectory,
  checkedStat,
  describe,
  issue,
  matches,
  MigrationIssue,
  mountPaths,
  physical,
  readRegular,
  scanDirectory,
  sha256,
  type DirectorySummary,
  type Entry,
} from "./migration-files.ts";
export {
  migrationContext,
  type MigrationContext,
  type MigrationRequest,
} from "./migration-config.ts";
export type { DirectorySummary } from "./migration-files.ts";

export type MigrationPreview = Pick<MigrationRequest, "mode" | "root"> & {
  source: DirectorySummary;
  target: DirectorySummary;
  issues: string[];
  warnings: string[];
  ready: boolean;
  skillReferences: number;
  derivedOutput: boolean;
};
export type MigrationVerification = MigrationRequest & {
  id: string;
  source: string;
  active: boolean;
  ok: boolean;
  issues: string[];
  files: number;
  bytes: number;
};
export type OfflineGuard = <T>(operation: () => Promise<T>) => Promise<T>;
type Receipt = MigrationRequest & {
  id: string;
  source: string;
  previous: string | null;
  switched: string | null;
  sourceIdentity: string;
  targetIdentity: string;
  workspacePath: string;
  outputDirectory: string;
  files: number;
  bytes: number;
  manifest: Entry[];
  sourceDigest: string;
};

function failure(error: unknown) {
  const code = issue(error);
  return httpError(409, "Migration check failed: " + code, code);
}

async function dirKey(path: string) {
  const info = await lstat(path, { bigint: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    }
  );
  return info ? info.dev + ":" + info.ino : "";
}
async function checkAliases(
  roots: string[],
  source: string,
  target: string,
  directories: Set<string>
) {
  const blocked = new Set(
    (await Promise.all(roots.map(dirKey))).filter(Boolean)
  );
  for (const key of directories)
    if (blocked.has(key)) throw new MigrationIssue("protected_path");
  for (const root of [physical(source), physical(target)]) {
    for (let p = root; dirname(p) !== p; p = dirname(p)) {
      const key = await dirKey(p);
      if (blocked.has(key)) throw new MigrationIssue("protected_path");
      if (root === physical(target) && directories.has(key))
        throw new MigrationIssue("overlap");
    }
  }
}

async function inspect(
  ctx: MigrationContext,
  request: MigrationRequest,
  apply: boolean
) {
  const { root, mode, target } = request;
  const config = await configuration(ctx).catch((error) => {
    throw failure(error);
  });
  const source =
    root === "workspace" ? config.workspacePath : config.outputDirectory;
  const result: MigrationPreview = {
    mode,
    root,
    source: blankDirectory(source),
    target: blankDirectory(target),
    ready: false,
    issues: [],
    warnings: ["approval_boundary"],
    skillReferences: 0,
    derivedOutput: config.derivedOutput,
  };
  if (mode === "mount") result.warnings.push("host_remount");
  if (config.derivedOutput && root === "workspace")
    result.warnings.push("derived_output");
  if (ctx.active) result.warnings.push("write_pending");
  try {
    const protectedRoots = boundaries(ctx, config, request);
    await access(ctx.configDir, constants.W_OK | constants.X_OK);
    const mounts = await mountPaths();
    const current = await describe(source, mounts);
    result.source = current.summary;
    if (!current.summary.exists) throw new MigrationIssue("source_missing");
    const planned = await describe(target, mounts);
    result.target = planned.summary;
    if (
      !current.summary.readable ||
      !planned.summary.writable ||
      planned.worldWritable ||
      (planned.summary.exists && !planned.summary.readable)
    )
      throw new MigrationIssue("permission");
    if (mode === "mount" && !planned.summary.exists)
      throw new MigrationIssue("target_missing");
    const skills = skillPlan(config, source, request);
    result.skillReferences = skills.refs.size;
    if (skills.refs.size && mode === "copy")
      result.warnings.push("skills_moved");
    const scan = await scanDirectory(current.summary, mounts, {
      hash: apply || mode === "mount",
      skills: new Set(skills.refs.keys()),
    });
    await checkAliases(protectedRoots, source, target, scan.directories);
    skills.validate(scan.entries);
    if (mode === "mount") {
      const staged = await scanDirectory(planned.summary, mounts, {
        hash: true,
      });
      for (const key of staged.directories)
        if (scan.directories.has(key)) throw new MigrationIssue("overlap");
      if (!matches(scan.entries, staged.entries))
        throw new MigrationIssue("content_mismatch");
    } else if (planned.summary.exists && (await readdir(target)).length) {
      throw new MigrationIssue("target_not_empty");
    }
    const block = planned.block;
    const required =
      mode === "copy"
        ? scan.entries.reduce(
            (sum, file) =>
              sum + block * Math.max(1, Math.ceil(file.bytes / block)),
            block
          )
        : block;
    if (planned.summary.freeBytes < required)
      throw new MigrationIssue("insufficient_space");
    result.ready = true;
    return { result, plan: { config, skills, scan, current, planned, mounts } };
  } catch (error) {
    result.issues.push(issue(error));
    return { result };
  }
}

export async function previewMigration(
  ctx: MigrationContext,
  input: unknown
): Promise<MigrationPreview> {
  return (await inspect(ctx, requestOf(input), false)).result;
}
function receiptPath(ctx: MigrationContext, id: string) {
  if (!/^[a-f0-9]{32}$/.test(id))
    throw httpError(400, "Invalid migration id", "invalid_body");
  return join(ctx.configDir, "migrations", id);
}
const fingerprint = (text?: string) =>
  text === undefined ? null : sha256(text);
const privateFile = { mode: 0o600, flag: "wx" } as const;
async function store(ctx: MigrationContext, record: Receipt, raw?: string) {
  const dir = receiptPath(ctx, record.id);
  const root = dirname(dir);
  const info = await checkedStat(root);
  if (!info) await mkdir(root, { mode: 0o700 });
  else if (!info.isDirectory() || (info.mode & 0o077n) !== 0n)
    throw new MigrationIssue("permission");
  await mkdir(dir, { mode: 0o700 });
  if (raw !== undefined)
    await writeFile(join(dir, "config.before"), raw, privateFile);
  await writeFile(
    join(dir, "receipt.json"),
    JSON.stringify(record) + "\n",
    privateFile
  );
}
async function load(ctx: MigrationContext, id: string) {
  const dir = receiptPath(ctx, id);
  try {
    const raw = await readRegular(join(dir, "receipt.json"));
    if (!raw) throw new Error();
    const record: Receipt = JSON.parse(raw);
    if (record.id !== id || !Array.isArray(record.manifest)) throw new Error();
    requestOf({ root: record.root, mode: record.mode, target: record.target });
    if (
      typeof record.source !== "string" ||
      typeof record.sourceIdentity !== "string" ||
      typeof record.targetIdentity !== "string" ||
      !Number.isSafeInteger(record.files) ||
      !Number.isSafeInteger(record.bytes) ||
      record.manifest.filter((item) => !item.directory).length !==
        record.files ||
      record.manifest.reduce((sum, item) => sum + item.bytes, 0) !==
        record.bytes ||
      (record.mode !== "empty" &&
        sha256(JSON.stringify(record.manifest)) !== record.sourceDigest)
    )
      throw new Error();
    return {
      record,
      dir,
      rolledBack: !!(await checkedStat(join(dir, "rolled-back"))),
    };
  } catch {
    throw httpError(404, "Migration receipt unavailable", "not_found");
  }
}

export async function applyMigration(
  ctx: MigrationContext,
  input: unknown,
  offline: OfflineGuard
) {
  const request = requestOf(input);
  const { mode, root, target } = request;
  return offline(async () => {
    const { result, plan } = await inspect(ctx, request, true);
    if (!plan) throw failure(new MigrationIssue(result.issues[0]));
    const { config, skills, scan, current, planned, mounts } = plan;
    const source = current.summary.path;
    try {
      if (!planned.summary.exists) await mkdir(target, { mode: 0o700 });
      const destination = await describe(target, mounts);
      if (
        !destination.identity ||
        (planned.identity && destination.identity !== planned.identity) ||
        destination.worldWritable
      )
        throw new MigrationIssue("unsafe_link");
      if (mode === "copy") {
        const copied = await scanDirectory(current.summary, mounts, {
          copyTo: target,
        });
        if (!matches(scan.entries, copied.entries))
          throw new MigrationIssue("content_mismatch");
      }
      const manifest = mode === "empty" ? [] : scan.entries;
      const verified = await scanDirectory(destination.summary, mounts, {
        hash: true,
      });
      const original = await scanDirectory(current.summary, mounts, {
        hash: true,
      });
      if (
        !matches(manifest, verified.entries) ||
        !matches(scan.entries, original.entries) ||
        (await dirKey(source)) !== current.identity ||
        (await dirKey(target)) !== destination.identity
      )
        throw new MigrationIssue("content_mismatch");
      const next = await configuration(ctx, { raw: skills.next });
      const id = randomUUID().replaceAll("-", "");
      const record: Receipt = {
        id,
        root,
        mode,
        source,
        target,
        sourceIdentity: current.identity,
        targetIdentity: destination.identity,
        previous: fingerprint(config.raw),
        switched: fingerprint(skills.next),
        workspacePath: next.workspacePath,
        outputDirectory: next.outputDirectory,
        files: destination.summary.files,
        bytes: destination.summary.bytes,
        manifest,
        sourceDigest: sha256(JSON.stringify(scan.entries)),
      };
      await store(ctx, record, config.raw);
      if ((await readRegular(config.path)) !== config.raw)
        throw new MigrationIssue("config_changed");
      if (mode !== "mount")
        await writeFileAtomic(config.path, skills.next!, privateFile);
      return {
        id,
        mode,
        root,
        source,
        target,
        files: record.files,
        bytes: record.bytes,
        next: mode === "mount" ? "remount_then_restart" : "restart_then_verify",
      };
    } catch (error) {
      throw failure(error);
    }
  });
}

export async function verifyMigration(
  ctx: MigrationContext,
  id: string
): Promise<MigrationVerification> {
  const { record, rolledBack } = await load(ctx, id);
  const { mode, root, source, target, files, bytes } = record;
  const issues: string[] = [];
  let active = false;
  try {
    if (rolledBack) throw new MigrationIssue("rolled_back");
    const config = await configuration(ctx);
    if (
      config.workspacePath !== record.workspacePath ||
      config.outputDirectory !== record.outputDirectory ||
      fingerprint(config.raw) !== record.switched
    )
      throw new MigrationIssue("config_changed");
    active = !!ctx.active;
    const mounts = await mountPaths();
    const path = mode === "mount" ? source : target;
    const current = await describe(path, mounts);
    if (!current.summary.exists) throw new MigrationIssue("target_missing");
    if (mode === "mount" && current.identity === record.sourceIdentity)
      throw new MigrationIssue("mount_unchanged");
    if (current.identity !== record.targetIdentity)
      throw new MigrationIssue("content_mismatch");
    if (
      !current.summary.readable ||
      !current.summary.writable ||
      current.worldWritable
    )
      throw new MigrationIssue("permission");
    const actual = await scanDirectory(current.summary, mounts, { hash: true });
    if (!matches(record.manifest, actual.entries, true))
      throw new MigrationIssue("content_mismatch");
  } catch (error) {
    issues.push(issue(error));
  }
  return {
    id,
    root,
    mode,
    source,
    target,
    files,
    bytes,
    active,
    ok: issues.length === 0,
    issues,
  };
}
export async function rollbackMigration(
  ctx: MigrationContext,
  id: string,
  offline: OfflineGuard
) {
  return offline(async () => {
    const { record, dir, rolledBack } = await load(ctx, id);
    try {
      if (rolledBack) throw new MigrationIssue("rolled_back");
      const previous = await readRegular(join(dir, "config.before"));
      if (fingerprint(previous) !== record.previous)
        throw new MigrationIssue("config_changed");
      const original = await configuration(ctx, { raw: previous });
      const source =
        record.root === "workspace"
          ? original.workspacePath
          : original.outputDirectory;
      if (source !== record.source) throw new MigrationIssue("config_changed");
      const mounts = await mountPaths();
      const restored = await describe(source, mounts);
      if (
        restored.identity !== record.sourceIdentity ||
        !restored.summary.writable
      )
        throw new MigrationIssue("source_missing");
      const scanned = await scanDirectory(restored.summary, mounts, {
        hash: true,
      });
      if (sha256(JSON.stringify(scanned.entries)) !== record.sourceDigest)
        throw new MigrationIssue("content_mismatch");
      const current = await configuration(ctx);
      if (fingerprint(current.raw) !== record.switched)
        throw new MigrationIssue("config_changed");
      if (record.mode !== "mount") {
        if (previous === undefined)
          await rename(current.path, join(dir, "config.applied"));
        else await writeFileAtomic(current.path, previous, privateFile);
      }
      await writeFile(join(dir, "rolled-back"), "1\n", privateFile);
      return { id, rolledBack: true, retained: record.target, next: "restart" };
    } catch (error) {
      throw failure(error);
    }
  });
}

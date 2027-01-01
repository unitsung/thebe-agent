import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  realpath,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import {
  BackupError,
  matches,
  requireSpace,
  snapshot,
  type Scope,
  type Snapshot,
} from "./backup-tree.ts";
import { restoreSnapshot } from "./backup-restore.ts";

export type BackupCommand = {
  action: "create" | "verify" | "restore";
  deployDir: string;
  backupDir: string;
  workspace?: string;
  confirm?: boolean;
};
export type Location = { scope: Scope; path: string };
export type Part = Location & { summary: Snapshot };
const format = "thebe-backup-v1";

async function directory(path: string) {
  if (!path.trim() || !(await lstat(resolve(path))).isDirectory())
    throw new BackupError("Expected a directory, not a link.");
  return realpath(resolve(path));
}
function contains(parent: string, path: string) {
  return (
    parent === path ||
    path.startsWith(parent.endsWith(sep) ? parent : parent + sep)
  );
}

async function outsideCheckout(path: string) {
  for (let parent = path; ; parent = dirname(parent)) {
    const git = await lstat(join(parent, ".git")).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      }
    );
    if (git) throw new BackupError("Keep backups outside the checkout.");
    if (dirname(parent) === parent) break;
  }
}

async function locations(command: BackupCommand) {
  const deploy = await directory(command.deployDir);
  const data = await directory(join(deploy, "data"));
  const targets: Location[] = [
    { scope: "data", path: data },
    { scope: ".env", path: join(deploy, ".env") },
  ];
  const resolved = resolve(command.backupDir);
  const parent = await directory(dirname(resolved));
  const backup = join(parent, basename(resolved));
  if (
    !command.backupDir.trim() ||
    contains(deploy, backup) ||
    contains(backup, deploy)
  )
    throw new BackupError(
      "Choose a backup directory separate from the deployment."
    );
  await outsideCheckout(parent);
  if (command.workspace !== undefined) {
    const path = await directory(command.workspace);
    if (
      contains(path, deploy) ||
      contains(data, path) ||
      contains(path, data) ||
      contains(path, backup) ||
      contains(backup, path)
    )
      throw new BackupError("Workspace, data and backup must not overlap.");
    targets.push({ scope: "workspace", path });
  }
  return { backup, targets };
}

async function inspect(backup: string): Promise<Part[]> {
  const root = await lstat(backup);
  if (
    !root.isDirectory() ||
    root.mode & 0o077 ||
    root.uid !== process.getuid?.()
  )
    throw new BackupError(
      "Require a trusted owner-only backup directory (0700)."
    );
  const entries = await readdir(backup);
  const scopes: Scope[] = [".env", "data"];
  if (entries.includes("workspace")) scopes.push("workspace");
  if (
    entries.length !== scopes.length + 1 ||
    !entries.includes("manifest.json") ||
    !scopes.every((scope) => entries.includes(scope))
  )
    throw new BackupError("Incomplete backup or unexpected files.");
  const file = await open(
    join(backup, "manifest.json"),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  let manifest: {
    format?: unknown;
    workspace?: unknown;
    parts?: Partial<Record<Scope, unknown>>;
  };
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 4096 || stat.nlink !== 1)
      throw new BackupError("Invalid backup manifest.");
    manifest = JSON.parse(await file.readFile("utf8"));
  } finally {
    await file.close();
  }
  if (
    manifest?.format !== format ||
    manifest.workspace !== scopes.includes("workspace")
  )
    throw new BackupError("Unsupported or incomplete backup.");
  const parts: Part[] = [];
  for (const scope of scopes) {
    const path = join(backup, scope);
    const summary = await snapshot(scope, path);
    matches(manifest.parts?.[scope], summary);
    parts.push({ scope, path, summary });
  }
  return parts;
}

// Publish the manifest last. An interrupted copy is never a restorable backup.
async function create(targets: Location[], backup: string) {
  const parts: Partial<Record<Scope, Snapshot>> = {};
  for (const { scope, path } of targets) {
    const before = await snapshot(scope, path, { live: true });
    await requireSpace(backup, before.bytes);
    const saved = await snapshot(scope, path, {
      live: true,
      copyTo: join(backup, scope),
    });
    matches(before, saved);
    parts[scope] = saved;
  }
  await writeFile(
    join(backup, "manifest.json"),
    JSON.stringify({ format, workspace: !!parts.workspace, parts }),
    { flag: "wx", mode: 0o600, flush: true }
  );
  return inspect(backup);
}

function receipt(
  action: BackupCommand["action"],
  parts: Part[],
  previous?: string
) {
  return {
    action,
    verified: true,
    workspace: parts.some((part) => part.scope === "workspace"),
    files: parts.reduce((n, part) => n + part.summary.files, 0),
    bytes: parts.reduce((n, part) => n + part.summary.bytes, 0),
    previous,
  };
}

/** Caller owns the offline service lock for the entire operation. */
export async function runBackup(command: BackupCommand) {
  if (command.action === "restore" && command.confirm !== true)
    throw new BackupError("Restore requires --confirm and a stopped Core.");
  const { backup, targets } = await locations(command);
  if (command.action === "create") {
    await mkdir(backup, { mode: 0o700 });
    return receipt("create", await create(targets, backup));
  }
  const parts = await inspect(backup);
  if (command.action === "verify") return receipt("verify", parts);
  if (command.action !== "restore") throw new BackupError("Unknown action.");
  const selected = targets.map((target) => {
    const saved = parts.find((part) => part.scope === target.scope);
    if (!saved) throw new BackupError("This backup excludes the workspace.");
    return { ...saved, destination: target.path };
  });
  const previous = await mkdtemp(join(dirname(backup), "thebe-previous-"));
  const before = await create(targets, previous);
  await restoreSnapshot(selected, before, previous);
  return receipt("restore", selected, previous);
}

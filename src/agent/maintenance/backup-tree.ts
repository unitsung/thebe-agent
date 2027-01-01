import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, statfs } from "node:fs/promises";
import { join } from "node:path";

export type Scope = "data" | ".env" | "workspace";
export type Snapshot = { files: number; bytes: number; sha256: string };
export class BackupError extends Error {}

const guard = /^\.thebe-maintenance\.sqlite(?:-journal|-wal|-shm)?$/;
export const stagePrefix = ".thebe-restore-";

// The running offline command holds this SQLite file open across the switch.
export function liveEntry(scope: Scope, name: string) {
  return scope !== "data" || !guard.test(name);
}

// Walk actual directory entries only. No path from the manifest is ever used.
export async function snapshot(
  scope: Scope,
  source: string,
  options: { live?: boolean; copyTo?: string; stage?: string } = {}
): Promise<Snapshot> {
  const digest = createHash("sha256");
  const buffer = Buffer.allocUnsafe(128 * 1024);
  const directories = new Set<string>();
  let device: number | undefined;
  let files = 0;
  let bytes = 0;
  async function visit(path: string, name: string, target?: string) {
    const info = await lstat(path);
    if (!name && (scope === ".env" ? !info.isFile() : !info.isDirectory()))
      throw new BackupError("Invalid deployment or backup layout.");
    if (info.isDirectory()) {
      device ??= info.dev;
      const key = info.dev + "/" + info.ino;
      if (info.dev !== device || directories.has(key))
        throw new BackupError(
          "Nested mounts and repeated directories are not supported."
        );
      directories.add(key);
      digest.update(JSON.stringify(["dir", name]));
      if (target) {
        await mkdir(target, { mode: 0o700 });
        if (!name) {
          // A second bind mount may alias the output inside the source.
          const output = await lstat(target);
          directories.add(output.dev + "/" + output.ino);
        }
      }
      const children = (await readdir(path)).sort();
      for (const child of children) {
        if (!name && options.stage === join(path, child)) continue;
        if (!name && !liveEntry(scope, child)) {
          if (!options.live)
            throw new BackupError("Unexpected lock in backup.");
          continue;
        }
        if (!name && child.startsWith(stagePrefix))
          throw new BackupError(
            "Unfinished restore detected. Keep Core stopped and inspect the staging directory."
          );
        await visit(
          join(path, child),
          join(name, child),
          target && join(target, child)
        );
      }
      const after = await lstat(path);
      if (
        after.dev !== info.dev ||
        after.ino !== info.ino ||
        after.mtimeMs !== info.mtimeMs
      )
        throw new BackupError("Directory changed during backup.");
      return;
    }
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      (device !== undefined && info.dev !== device)
    )
      throw new BackupError(
        "Links and special files cannot be backed up or restored."
      );
    const executable = scope !== ".env" && (info.mode & 0o100) !== 0;
    digest.update(JSON.stringify(["file", name, info.size, executable]));
    const input = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    );
    try {
      const opened = await input.stat();
      if (opened.dev !== info.dev || opened.ino !== info.ino)
        throw new BackupError("File changed during backup.");
      const output = target
        ? await open(target, "wx", executable ? 0o700 : 0o600)
        : undefined;
      try {
        let length = 0;
        while (true) {
          const { bytesRead } = await input.read(buffer);
          if (!bytesRead) break;
          const chunk = buffer.subarray(0, bytesRead);
          digest.update(chunk);
          if (output) await output.writeFile(chunk);
          length += bytesRead;
        }
        const after = await input.stat();
        if (
          length !== info.size ||
          after.mtimeMs !== info.mtimeMs ||
          after.ctimeMs !== info.ctimeMs
        )
          throw new BackupError("File changed during backup.");
        await output?.sync();
        files++;
        bytes += length;
      } finally {
        await output?.close();
      }
    } finally {
      await input.close();
    }
  }
  digest.update(scope);
  await visit(source, "", options.copyTo);
  return { files, bytes, sha256: digest.digest("hex") };
}

export function matches(expected: unknown, actual: Snapshot) {
  const saved = expected as Partial<Snapshot> | undefined;
  if (
    saved?.sha256 !== actual.sha256 ||
    saved.files !== actual.files ||
    saved.bytes !== actual.bytes
  )
    throw new BackupError("Backup integrity check failed.");
}

export async function requireSpace(directory: string, bytes: number) {
  const { bavail, bsize } = await statfs(directory);
  if (bavail * bsize < bytes)
    throw new BackupError("Insufficient space. Free space before retrying.");
}

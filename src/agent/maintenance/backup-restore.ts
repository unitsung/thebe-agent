import { lstat, mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Part } from "./backup.ts";
import {
  BackupError,
  liveEntry,
  matches,
  requireSpace,
  snapshot,
  stagePrefix,
} from "./backup-tree.ts";

type RestorePart = Part & { destination: string };
type Staged = RestorePart & { stage: string; old: string; next: string };

async function move(from: string, to: string) {
  const exists = await lstat(to).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  if (exists)
    throw new BackupError("Refusing to overwrite an unexpected file.");
  await rename(from, to);
}

export async function restoreSnapshot(
  parts: RestorePart[],
  before: Part[],
  previous: string
) {
  const stages: Staged[] = [];
  const moves: [string, string][] = [];
  async function switchPath(from: string, to: string) {
    await move(from, to);
    moves.push([to, from]);
  }
  let cleanup = true;
  try {
    for (const part of parts) {
      const { scope, path, destination, summary } = part;
      const base = scope === ".env" ? dirname(destination) : destination;
      await requireSpace(base, summary.bytes);
      const prefix = scope === ".env" ? ".env" + stagePrefix : stagePrefix;
      const stage = await mkdtemp(join(base, prefix));
      const old = join(stage, "old");
      const next = join(stage, "new");
      stages.push({ ...part, stage, old, next });
      matches(summary, await snapshot(scope, path, { copyTo: next }));
      matches(summary, await snapshot(scope, next));
    }

    // Keep mount roots and the SQLite guard in place. Recheck both generations
    // before releasing the original inodes held in the temporary directories.
    for (const { scope, destination, stage, old, next, summary } of stages) {
      if (scope === ".env") {
        await switchPath(destination, old);
        await switchPath(next, destination);
      } else {
        await mkdir(old, { mode: 0o700 });
        for (const child of await readdir(destination)) {
          const path = join(destination, child);
          if (path !== stage && liveEntry(scope, child))
            await switchPath(path, join(old, child));
        }
        for (const child of await readdir(next))
          await switchPath(join(next, child), join(destination, child));
      }
      matches(
        before.find((item) => item.scope === scope)?.summary,
        await snapshot(scope, old)
      );
      matches(
        summary,
        await snapshot(scope, destination, { live: true, stage })
      );
    }
  } catch (cause) {
    try {
      for (const [from, to] of moves.reverse()) await move(from, to);
    } catch {
      cleanup = false;
      throw new BackupError(
        "Rollback incomplete. Keep Core stopped and inspect staging. Verified previous backup: " +
          JSON.stringify(previous)
      );
    }
    if (moves.length)
      throw new BackupError(
        "Restore failed. Switch reversed. Verify before restart. Previous backup: " +
          JSON.stringify(previous)
      );
    throw cause;
  } finally {
    if (cleanup) {
      // Keep the data-directory marker until the other mounts are clean.
      for (const { stage } of stages.reverse())
        await rm(stage, { force: true, recursive: true }).catch(() => {
          throw new BackupError(
            "Staging cleanup incomplete. Keep Core stopped and inspect staging. Previous backup: " +
              JSON.stringify(previous)
          );
        });
    }
  }
}

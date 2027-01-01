import { lstatSync, mkdirSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Keep this inode outside directories switched by Compose restores. SQLite's
// shared transaction permits concurrent clients. An exclusive transaction
// blocks new clients and fails immediately while any live client is present.
function lockFile(configDir: string, create: boolean) {
  const config = resolve(configDir);
  const parent = dirname(config);
  const compose = basename(config) === "config" && basename(parent) === "data";
  const root = compose ? parent : config;
  if (create) mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!lstatSync(root).isDirectory())
    throw new Error("Invalid maintenance root");
  const path = join(root, ".thebe-maintenance.sqlite");
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const entry = lstatSync(path + suffix, { throwIfNoEntry: false });
    if (entry && (!entry.isFile() || entry.nlink !== 1))
      throw new Error("Unsafe maintenance lock");
  }
  return path;
}
function acquire(configDir: string, exclusive: boolean) {
  const db = new DatabaseSync(lockFile(configDir, !exclusive), { timeout: 0 });
  try {
    db.exec(exclusive ? "BEGIN EXCLUSIVE" : "BEGIN");
    db.prepare("SELECT count(*) FROM sqlite_schema").get();
    let released = false;
    return () => {
      if (!released) {
        db.close();
        released = true;
      }
    };
  } catch {
    db.close();
    throw new Error(
      exclusive
        ? "Stop Core and all Thebe clients before running offline maintenance."
        : "Maintenance in progress or guard unavailable. Retry after the operation finishes."
    );
  }
}
export function enterCore(configDir: string) {
  const release = acquire(configDir, false);
  try {
    const config = resolve(configDir);
    if (
      basename(config) === "config" &&
      basename(dirname(config)) === "data" &&
      readdirSync(dirname(config)).some((name) =>
        name.startsWith(".thebe-restore-")
      )
    )
      throw Error(
        "Incomplete restore. Inspect the restore staging directory before starting Core."
      );
    return release;
  } catch (reason) {
    release();
    throw reason;
  }
}
export async function withOffline<T>(
  configDir: string,
  operation: () => Promise<T>
): Promise<T> {
  const release = acquire(configDir, true);
  try {
    return await operation();
  } finally {
    release();
  }
}

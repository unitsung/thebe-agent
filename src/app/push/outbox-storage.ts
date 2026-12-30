import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { PushOutboxStatus } from "../../delivery/http/http-helpers.ts";

type StorageStatus = NonNullable<PushOutboxStatus["storage"]>;

function failureReason(error: unknown): StorageStatus["reason"] {
  const code =
    error instanceof Error && "code" in error ? error.code : undefined;
  switch (code) {
    case "ENOSPC":
    case "EDQUOT":
      return "disk_full";
    case "EROFS":
    case "EPERM":
    case "EACCES":
      return "permission_denied";
    default:
      return "io_error";
  }
}

export function openPushOutbox<T>(
  dir: string | undefined,
  now: () => Date,
  decode: (stored: unknown) => T,
  initial: T
) {
  const file = dir ? join(dir, "push-outbox.json") : undefined;
  const storage: StorageStatus = {
    state: file ? "saved" : "memory_only",
    unsavedChanges: 0,
  };
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = 5000;
  let closed = false;

  function load(): T {
    if (!file) return initial;
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT")
        return initial;
      storage.state = "read_error";
      storage.reason = failureReason(error);
      return initial;
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed === "object" &&
        "version" in parsed &&
        parsed.version !== 1
      ) {
        storage.state = "read_error";
        storage.reason = "unsupported_version";
        return initial;
      }
      return decode(parsed);
    } catch {
      storage.state = "read_error";
      storage.reason = "corrupt_file";
      try {
        renameSync(file, `${file}.corrupt-${randomUUID()}`);
        storage.quarantined = true;
      } catch {
        storage.quarantined = false;
      }
      return initial;
    }
  }

  const state = load();

  function save() {
    retry = undefined;
    if (
      !file ||
      !storage.unsavedChanges ||
      (storage.state === "read_error" && !storage.quarantined)
    )
      return;
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      mkdirSync(dirname(file), { recursive: true });
      const snapshot = JSON.stringify(state) + "\n";
      writeFileSync(temporary, snapshot, {
        encoding: "utf8",
        mode: 0o600,
        flag: "wx",
        flush: true,
      });
      if (
        storage.state !== "saved" &&
        readFileSync(temporary, "utf8") !== snapshot
      )
        throw new Error("snapshot mismatch");
      renameSync(temporary, file);
      if (storage.state !== "saved" && readFileSync(file, "utf8") !== snapshot)
        throw new Error("snapshot mismatch");
      storage.state = "saved";
      storage.unsavedChanges = 0;
      storage.lastSavedAt = now().toISOString();
      delete storage.reason;
      delay = 5000;
    } catch (error) {
      storage.state = "write_error";
      storage.reason = failureReason(error);
      try {
        rmSync(temporary, { force: true });
      } catch {}
      if (closed) return;
      retry = setTimeout(save, delay);
      retry.unref?.();
      delay = Math.min(300000, delay * 2);
    }
  }

  return {
    state,
    status: () => ({ ...storage }),
    persist() {
      if (!file) return;
      storage.unsavedChanges++;
      if (!retry) save();
    },
    close() {
      closed = true;
      clearTimeout(retry);
      retry = undefined;
      save();
    },
    resume() {
      closed = false;
      if (!retry) save();
    },
  };
}

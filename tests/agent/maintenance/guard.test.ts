import { it, expect } from "vitest";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  enterCore,
  withOffline,
} from "../../../src/agent/maintenance/guard.ts";

it("excludes offline operations until the last client closes, also across processes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "thebe-guard-"));
  const config = join(dir, "data", "config");
  const lock = join(dir, "data", ".thebe-maintenance.sqlite");
  const child = (mode: string) =>
    spawnSync(process.execPath, [
      "--input-type=module",
      "-e",
      `import {DatabaseSync} from "node:sqlite";const db=new DatabaseSync(process.argv[1]);db.exec("BEGIN "+process.argv[2]);db.prepare("SELECT count(*) FROM sqlite_schema").get();db.close()`,
      lock,
      mode,
    ]).status;
  try {
    const a = enterCore(config),
      b = enterCore(config);
    expect(child("EXCLUSIVE")).not.toBe(0);
    expect(child("DEFERRED")).toBe(0);
    a();
    await expect(withOffline(config, async () => true)).rejects.toThrow(
      "Stop Core"
    );
    b();
    await expect(
      withOffline(config, async () => {
        expect(child("DEFERRED")).not.toBe(0);
        expect(() => enterCore(config)).toThrow("Maintenance");
        throw Error("verification failed");
      })
    ).rejects.toThrow("verification failed");
    expect(child("EXCLUSIVE")).toBe(0);
    writeFileSync(join(dir, "data", ".thebe-restore-interrupted"), "");
    expect(() => enterCore(config)).toThrow("Incomplete restore");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("refuses a redirected guard file", () => {
  const dir = mkdtempSync(join(tmpdir(), "thebe-guard-"));
  try {
    writeFileSync(join(dir, "private"), "secret");
    symlinkSync(join(dir, "private"), join(dir, ".thebe-maintenance.sqlite"));
    expect(() => enterCore(dir)).toThrow("Unsafe");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

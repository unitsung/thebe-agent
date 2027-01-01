import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it, vi } from "vitest";
import { enterCore } from "../../../../src/agent/maintenance/guard.ts";
import { runMaintenance } from "../../../../src/delivery/cli/commands/maintenance.ts";

it("requires an offline deployment, redacts secrets and restores only on explicit confirmation", async () => {
  const root = await mkdtemp(join(tmpdir(), "thebe-backup-command-"));
  const deploy = join(root, "deploy");
  const backup = join(root, "private");
  const env = join(deploy, ".env");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const run = (action: string, ...flags: string[]) =>
    runMaintenance("backup", [action, deploy, backup, ...flags]);
  try {
    await mkdir(join(deploy, "data", "config"), { recursive: true });
    await writeFile(env, "PRIVATE_VALUE=fixture-secret");
    await writeFile(
      join(deploy, "data", "config", "private-file"),
      "fixture-secret"
    );
    const release = enterCore(join(deploy, "data", "config"));
    try {
      expect(await run("create")).toBe(1);
    } finally {
      release();
    }
    expect(await run("create")).toBe(0);
    expect(await run("verify")).toBe(0);
    await writeFile(env, "latest");
    expect(await run("restore")).toBe(2);
    expect(await readFile(env, "utf8")).toBe("latest");
    expect(await run("restore", "--confirm")).toBe(0);
    expect(await readFile(env, "utf8")).toBe("PRIVATE_VALUE=fixture-secret");
    const receipt = JSON.parse(log.mock.calls.at(-1)![0]);
    expect(receipt).toMatchObject({
      verified: true,
      action: "restore",
      workspace: false,
      files: 2,
    });
    expect(await readFile(join(receipt.previous, ".env"), "utf8")).toBe(
      "latest"
    );
    await writeFile(join(backup, "manifest.json"), "fixture-secret");
    expect(await run("verify")).toBe(1);
    expect(JSON.stringify([log.mock.calls, error.mock.calls])).not.toMatch(
      /fixture-secret|private-file/
    );
  } finally {
    vi.restoreAllMocks();
    await rm(root, { force: true, recursive: true });
  }
});

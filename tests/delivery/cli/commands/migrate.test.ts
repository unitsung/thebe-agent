import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { runMigrateCommand } from "../../../../src/delivery/cli/commands/migrate.ts";
import { withOffline } from "../../../../src/agent/maintenance/guard.ts";
import * as files from "../../../../src/agent/maintenance/migration-files.ts";

const dirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "thebe-migration-cli-"));
  dirs.push(dir);
  const config = join(dir, "config"),
    workspace = join(dir, "workspace"),
    target = join(dir, "new destination");
  await mkdir(config);
  await mkdir(workspace);
  const path = join(config, "config.json");
  const original = JSON.stringify({
    workspacePath: "../workspace",
    service: "PRIVATE_VALUE",
  });
  await writeFile(path, original);
  await writeFile(join(workspace, "file"), "hello");
  const log = vi.fn(),
    error = vi.fn();
  const run = (...args: string[]) =>
    runMigrateCommand(args, {
      env: {
        HOME: dir,
        THEBE_CONFIG_DIR: config,
        THEBE_WORKSPACE_DIR: join(dir, "other"),
      },
      withOffline: (operation) => withOffline(config, operation),
      log,
      error,
    });
  const receipt = () => JSON.parse(log.mock.calls.at(-1)![0]);
  return { run, path, original, target, log, error, receipt };
}
it("requires explicit mutation consent and validates all arguments before writing", async () => {
  const { run, path, target, original, error } = await setup();
  expect(await run("apply", "workspace", target)).toBe(2);
  expect(
    await run("apply", "workspace", target, "--mode", "remove", "--confirm")
  ).toBe(2);
  expect(await run("apply", "output", "relative", "--confirm")).toBe(2);
  expect(await run("preview", "workspace", target, "--confirm")).toBe(2);
  expect(
    await run("preview", "workspace", target + "/token=PRIVATE_VALUE")
  ).toBe(2);
  expect(await run("rollback", "a".repeat(32))).toBe(2);
  expect(await run("verify", "../etc")).toBe(2);
  expect(JSON.stringify(error.mock.calls)).not.toContain("PRIVATE_VALUE");
  expect(await readFile(path, "utf8")).toBe(original);
  await expect(access(target)).rejects.toMatchObject({ code: "ENOENT" });
});
it("emits a usable receipt, verifies disk only and preserves changes in the retained copy on rollback", async () => {
  const { run, path, target, original, log, receipt } = await setup();
  expect(await run("preview", "workspace", target)).toBe(0);
  expect(receipt()).toMatchObject({
    mode: "copy",
    ready: true,
    source: { files: 1, bytes: 5 },
  });
  expect(
    await run("apply", "workspace", target, "--mode", "copy", "--confirm")
  ).toBe(0);
  const { id } = receipt();
  expect(await run("verify", id)).toBe(0);
  expect(receipt()).toMatchObject({
    active: false,
    check: "disk_only",
    ok: true,
  });
  await writeFile(join(target, "file"), "changed");
  expect(await run("verify", id)).toBe(1);
  expect(await run("rollback", id, "--confirm")).toBe(0);
  expect(await readFile(path, "utf8")).toBe(original);
  expect(await readFile(join(target, "file"), "utf8")).toBe("changed");
  expect(JSON.stringify(log.mock.calls)).not.toContain("PRIVATE_VALUE");
});
it("rechecks available capacity at apply and leaves the old config intact if space disappeared", async () => {
  const { run, target, original, path, error } = await setup();
  expect(await run("preview", "workspace", target)).toBe(0);
  const describe = files.describe;
  vi.spyOn(files, "describe").mockImplementation(async (path, mounts) => {
    const result = await describe(path, mounts);
    if (path === target) result.summary.freeBytes = 0;
    return result;
  });
  expect(await run("apply", "workspace", target, "--confirm")).toBe(1);
  expect(error).toHaveBeenCalledWith(
    expect.stringContaining("insufficient_space")
  );
  expect(await readFile(path, "utf8")).toBe(original);
  await expect(access(target)).rejects.toMatchObject({ code: "ENOENT" });
});

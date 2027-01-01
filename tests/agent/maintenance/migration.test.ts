import { createHash } from "node:crypto";
import {
  access,
  link,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  enterCore,
  withOffline,
} from "../../../src/agent/maintenance/guard.ts";
import {
  applyMigration,
  migrationContext,
  previewMigration,
  rollbackMigration,
  verifyMigration,
} from "../../../src/agent/maintenance/migration.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0))
    await rm(dir, { force: true, recursive: true });
});
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "thebe-migrate-"));
  dirs.push(dir);
  const workspace = join(dir, "workspace");
  const configDir = join(dir, "config");
  const path = join(configDir, "config.json");
  const output = join(workspace, ".thebe", "outputs");
  const target = join(dir, "target");
  const env = {
    THEBE_CONFIG_DIR: configDir,
    THEBE_WORKSPACE_DIR: workspace,
    HOME: join(dir, "home"),
  };
  await mkdir(configDir);
  await mkdir(output, { recursive: true });
  const offline = <T>(operation: () => Promise<T>) =>
    withOffline(configDir, operation);
  return {
    dir,
    workspace,
    output,
    target,
    env,
    ctx: migrationContext(env),
    path,
    configDir,
    offline,
  };
}
it("copies verified bytes, empty folders and skill grants, checks the active restart and restores the original config", async () => {
  const { workspace, target, path, env, configDir, ctx, offline } =
    await fixture();
  const script = join(".thebe", "skills", "verify.md");
  await mkdir(join(workspace, ".thebe", "skills"));
  await writeFile(join(workspace, script), "hello");
  const body = Buffer.alloc(260_000, 3);
  await writeFile(join(workspace, "binary"), body, { mode: 0o700 });
  const skill = {
    identity: "verify",
    kind: "skill",
    source: join(workspace, script),
    version: createHash("sha256").update("hello").digest("hex"),
  };
  const original = JSON.stringify({
    workspacePath: "../workspace",
    enabledResources: [skill],
    token: "sensitive",
    permissionMode: "manual",
  });
  await writeFile(path, original);
  const request = { root: "workspace", target };
  const preview = await previewMigration(ctx, request);
  expect(preview).toMatchObject({
    ready: true,
    mode: "copy",
    derivedOutput: true,
    source: { path: workspace, files: 2, bytes: body.length + 5 },
    target: { exists: false, writable: true },
    skillReferences: 1,
  });
  expect(JSON.stringify(preview)).not.toContain("sensitive");
  await expect(access(target)).rejects.toMatchObject({ code: "ENOENT" });
  const result = await applyMigration(ctx, request, offline);
  expect(await readFile(join(target, "binary"))).toEqual(body);
  expect((await stat(join(target, "binary"))).mode & 0o100).toBe(0o100);
  expect((await stat(join(target, ".thebe", "outputs"))).isDirectory()).toBe(
    true
  );
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
    ...JSON.parse(original),
    workspacePath: target,
    enabledResources: [{ ...skill, source: join(target, script) }],
  });
  const backup = join(configDir, "migrations", result.id, "config.before");
  expect(await readFile(backup, "utf8")).toBe(original);
  expect((await stat(backup)).mode & 0o077).toBe(0);
  const live = (workspacePath: string) =>
    migrationContext(env, {
      configDir,
      workspacePath,
      outputDirectory: join(workspacePath, ".thebe", "outputs"),
    });
  expect(await verifyMigration(live(workspace), result.id)).toMatchObject({
    active: false,
    ok: false,
    issues: ["config_changed"],
  });
  await writeFile(join(target, "new"), "after restart");
  expect(await verifyMigration(live(target), result.id)).toMatchObject({
    active: true,
    ok: true,
  });
  await writeFile(join(target, "binary"), Buffer.alloc(body.length, 4));
  expect(await verifyMigration(live(target), result.id)).toMatchObject({
    ok: false,
    issues: ["content_mismatch"],
  });
  await rollbackMigration(ctx, result.id, offline);
  expect(await readFile(path, "utf8")).toBe(original);
  expect(await readFile(join(workspace, "binary"))).toEqual(body);
  expect(await readFile(join(target, "new"), "utf8")).toBe("after restart");
  expect((await verifyMigration(ctx, result.id)).issues).toEqual([
    "rolled_back",
  ]);
  await expect(
    rollbackMigration(ctx, result.id, offline)
  ).rejects.toMatchObject({ code: "rolled_back" });
});

it("moves only generated output to an empty folder and restores an originally absent configuration", async () => {
  const { output, target, path, offline, ctx } = await fixture();
  await writeFile(join(output, "report.txt"), "old");
  const result = await applyMigration(
    ctx,
    { root: "output", mode: "empty", target },
    offline
  );
  expect(result.files).toBe(0);
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
    outputDirectory: target,
  });
  await expect(access(join(target, "report.txt"))).rejects.toMatchObject({
    code: "ENOENT",
  });
  await writeFile(join(target, "result"), "new");
  await rollbackMigration(ctx, result.id, offline);
  await expect(access(path)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readFile(join(output, "report.txt"), "utf8")).toBe("old");
  expect(await readFile(join(target, "result"), "utf8")).toBe("new");
});

it("validates staged mount content, requires a real switch and never performs the host remount", async () => {
  const { output, target, path, offline, ctx, dir } = await fixture();
  const request = { root: "output", mode: "mount", target };
  await writeFile(join(output, "report"), "old");
  await mkdir(target);
  await writeFile(join(target, "report"), "bad");
  expect((await previewMigration(ctx, request)).issues).toEqual([
    "content_mismatch",
  ]);
  await writeFile(join(target, "report"), "old");
  const result = await applyMigration(ctx, request, offline);
  expect((await verifyMigration(ctx, result.id)).issues).toEqual([
    "mount_unchanged",
  ]);
  await expect(access(path)).rejects.toMatchObject({ code: "ENOENT" });
  await rename(output, join(dir, "old"));
  await rename(target, output);
  expect(await verifyMigration(ctx, result.id)).toMatchObject({
    ok: true,
    active: false,
  });
  await expect(
    rollbackMigration(ctx, result.id, offline)
  ).rejects.toMatchObject({ code: "source_missing" });
  await rename(output, target);
  await rename(join(dir, "old"), output);
  await rollbackMigration(ctx, result.id, offline);
  await expect(access(path)).rejects.toMatchObject({ code: "ENOENT" });
});

it("blocks active writers, stale config and untrusted rollback ids", async () => {
  const { ctx, configDir, path, target, offline } = await fixture();
  const close = enterCore(configDir);
  try {
    await expect(
      applyMigration(ctx, { root: "workspace", target }, offline)
    ).rejects.toThrow("Stop Core");
  } finally {
    close();
  }
  await expect(access(target)).rejects.toMatchObject({ code: "ENOENT" });
  const receipt = await applyMigration(
    ctx,
    { root: "workspace", target },
    offline
  );
  const edit = JSON.stringify({ workspacePath: target, language: "en" });
  await writeFile(path, edit);
  await expect(
    rollbackMigration(ctx, receipt.id, offline)
  ).rejects.toMatchObject({ code: "config_changed" });
  expect(await readFile(path, "utf8")).toBe(edit);
  await expect(verifyMigration(ctx, "../config.json")).rejects.toMatchObject({
    status: 400,
  });
});

it("refuses overlaps, sensitive roots, stale skill hashes, nonempty destinations, symlinks and hardlinks", async () => {
  const { dir, workspace, configDir, target, path, ctx } = await fixture();
  const plan = async (destination = target) =>
    (await previewMigration(ctx, { root: "workspace", target: destination }))
      .issues;
  expect(await plan(join(workspace, "nested"))).toEqual(["overlap"]);
  expect(await plan(join(configDir, "nested"))).toEqual(["protected_path"]);
  await symlink(workspace, join(dir, "via"));
  expect(await plan(join(dir, "via", "new"))).toEqual(["unsafe_link"]);
  await mkdir(target);
  await writeFile(join(target, "existing"), "same");
  expect(await plan()).toEqual(["target_not_empty"]);
  const fresh = join(dir, "fresh");
  await writeFile(
    path,
    JSON.stringify({
      enabledResources: [
        { kind: "skill", source: join(workspace, "missing"), version: "stale" },
      ],
    })
  );
  expect(await plan(fresh)).toEqual(["skill_reference"]);
  await writeFile(path, "{}");
  const file = join(workspace, "file");
  await symlink(path, file);
  expect(await plan(fresh)).toEqual(["unsafe_link"]);
  await rm(file);
  await link(join(target, "existing"), file);
  expect(await plan(fresh)).toEqual(["unsafe_link"]);
  await rm(file);
  await writeFile(join(workspace, ".env"), "CREDENTIAL=secret");
  expect(await plan(fresh)).toEqual(["credential_file"]);
});

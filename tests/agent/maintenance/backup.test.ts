import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { runBackup } from "../../../src/agent/maintenance/backup.ts";
import { restoreSnapshot } from "../../../src/agent/maintenance/backup-restore.ts";
import {
  snapshot,
  requireSpace,
} from "../../../src/agent/maintenance/backup-tree.ts";

const fixtures: string[] = [];
afterEach(async () => {
  for (const path of fixtures.splice(0))
    await rm(path, { recursive: true, force: true });
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "thebe-backup-test-"));
  fixtures.push(root);
  const deployDir = join(root, "checkout", "deploy");
  const backupDir = join(root, "backup");
  const data = join(deployDir, "data");
  const env = join(deployDir, ".env");
  const workspace = join(root, "workspace");
  const file = join(data, "config", "token");
  await mkdir(join(data, "config"), { recursive: true });
  await mkdir(join(data, "empty"));
  await mkdir(join(root, "checkout", ".git"));
  await mkdir(workspace);
  await writeFile(file, "fake credential");
  await writeFile(env, "DEMO=old");
  await writeFile(join(workspace, "job"), "demo", { mode: 0o700 });
  const guard = join(data, ".thebe-maintenance.sqlite");
  await writeFile(guard, "test-lock");
  const args = { deployDir, backupDir };
  return { root, data, env, file, workspace, guard, args };
}

it("preserves the active lock and keeps a verified private rollback, including only opted-in workspace data", async () => {
  const { data, env, file, workspace, guard, args } = await fixture();
  const binary = Buffer.alloc(400000, 123);
  await writeFile(join(data, "large"), binary);
  const mountId = (await stat(data)).ino;
  const lockId = (await stat(guard)).ino;
  const result = await runBackup({ ...args, action: "create", workspace });
  expect(result).toMatchObject({ files: 4, verified: true, workspace: true });
  expect((await stat(args.backupDir)).mode & 0o777).toBe(0o700);
  expect((await stat(join(args.backupDir, ".env"))).mode & 0o777).toBe(0o600);
  expect(await readdir(join(args.backupDir, "data"))).not.toContain(
    ".thebe-maintenance.sqlite"
  );
  expect(
    await readFile(join(args.backupDir, "manifest.json"), "utf8")
  ).not.toContain("token");
  await writeFile(file, "new");
  await writeFile(env, "DEMO=new");
  await writeFile(join(workspace, "job"), "changed");
  await rm(join(data, "empty"), { recursive: true });
  await writeFile(join(data, "added"), "new file");
  const restore = { ...args, action: "restore", confirm: true } as const;
  const receipt = await runBackup({ ...restore, workspace });
  expect((await stat(data)).ino).toBe(mountId);
  expect((await stat(guard)).ino).toBe(lockId);
  expect(await readFile(file, "utf8")).toBe("fake credential");
  expect(await readFile(env, "utf8")).toBe("DEMO=old");
  expect(await readFile(join(workspace, "job"), "utf8")).toBe("demo");
  expect((await stat(join(workspace, "job"))).mode & 0o777).toBe(0o700);
  expect(await readdir(join(data, "empty"))).toEqual([]);
  expect((await readFile(join(data, "large"))).equals(binary)).toBe(true);
  expect(await readdir(data)).not.toContain("added");
  await runBackup({ ...restore, backupDir: receipt.previous! });
  expect(await readFile(file, "utf8")).toBe("new");
  expect(await readFile(env, "utf8")).toBe("DEMO=new");
  expect(await readFile(join(data, "added"), "utf8")).toBe("new file");
  expect(await readFile(join(workspace, "job"), "utf8")).toBe("demo");
});

it("refuses missing confirmation, omitted workspace, overwrite, tampering and loose archive permissions before switching", async () => {
  const { file, workspace, args } = await fixture();
  await runBackup({ ...args, action: "create" });
  expect(await readdir(args.backupDir)).not.toContain("workspace");
  await expect(runBackup({ ...args, action: "create" })).rejects.toMatchObject({
    code: "EEXIST",
  });
  await expect(runBackup({ ...args, action: "restore" })).rejects.toThrow(
    "--confirm"
  );
  const restore = { ...args, action: "restore", confirm: true } as const;
  await expect(runBackup({ ...restore, workspace })).rejects.toThrow(
    "excludes"
  );
  await writeFile(file, "active");
  await chmod(args.backupDir, 0o755);
  await expect(runBackup(restore)).rejects.toThrow("owner-only");
  await chmod(args.backupDir, 0o700);
  await writeFile(join(args.backupDir, ".env"), "DEMO=bad");
  await expect(runBackup(restore)).rejects.toThrow("integrity");
  expect(await readFile(file, "utf8")).toBe("active");
});

it("refuses links, Git destinations, collisions and insufficient free space", async () => {
  const { root, data, file, args } = await fixture();
  const create = { ...args, action: "create" } as const;
  await expect(
    runBackup({ ...create, backupDir: join(root, "checkout", "backup") })
  ).rejects.toThrow("checkout");
  await expect(
    runBackup({ ...create, workspace: join(data, "config") })
  ).rejects.toThrow("overlap");
  await expect(
    runBackup({ ...create, backupDir: join(data, "nested") })
  ).rejects.toThrow("separate");
  await expect(requireSpace(root, Number.MAX_SAFE_INTEGER)).rejects.toThrow(
    "Insufficient"
  );
  await symlink(root, join(data, "link"));
  await expect(runBackup(create)).rejects.toThrow("Links");
  await rm(join(data, "link"));
  await link(file, join(root, "alias"));
  await expect(
    runBackup({ ...create, backupDir: join(root, "other") })
  ).rejects.toThrow("Links");
});

it("reverses the switch when live files changed after the previous snapshot was taken", async () => {
  const { env, data, args } = await fixture();
  await runBackup({ ...args, action: "create" });
  const path = join(args.backupDir, "data");
  const before = await snapshot("data", data, { live: true });
  await writeFile(join(data, "late"), "keep");
  const summary = await snapshot("data", path);
  await expect(
    restoreSnapshot(
      [{ scope: "data", destination: data, path, summary }],
      [{ scope: "data", path, summary: before }],
      args.backupDir
    )
  ).rejects.toThrow("Switch reversed");
  expect(await readFile(join(data, "late"), "utf8")).toBe("keep");
  expect(await readFile(env, "utf8")).toBe("DEMO=old");
  expect(
    (await readdir(data)).some((name) => name.startsWith(".thebe-restore-"))
  ).toBe(false);
});

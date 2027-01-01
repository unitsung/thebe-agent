import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  access,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  statfs,
} from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

export type DirectorySummary = {
  path: string;
  exists: boolean;
  readable: boolean;
  writable: boolean;
  files: number;
  bytes: number;
  freeBytes: number;
  mount: string;
  device: string;
};
export type Entry = {
  path: string;
  directory: boolean;
  bytes: number;
  digest: string;
  executable: boolean;
};
export class MigrationIssue extends Error {}
export function issue(error: unknown): string {
  if (error instanceof MigrationIssue) return error.message;
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "ENOSPC") return "insufficient_space";
  if (code === "EACCES" || code === "EPERM" || code === "EROFS")
    return "permission";
  if (code === "ELOOP") return "unsafe_link";
  return "unavailable";
}
export const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");
export function inside(parent: string, path: string) {
  const child = relative(parent, path);
  return (
    child !== ".." && !child.startsWith(".." + sep) && !child.startsWith(sep)
  );
}
export const overlap = (a: string, b: string) => inside(a, b) || inside(b, a);

// macOS publishes its temp directories through these system aliases.
export function physical(path: string) {
  const absolute = resolve(path);
  return process.platform === "darwin" &&
    /^\/(?:var|tmp)(?:\/|$)/.test(absolute)
    ? "/private" + absolute
    : absolute;
}
export async function checkedStat(path: string) {
  const absolute = physical(path);
  const parent = dirname(absolute);
  if ((await realpath(parent)) !== parent)
    throw new MigrationIssue("unsafe_link");
  const info = await lstat(absolute, { bigint: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return;
      throw error;
    }
  );
  if (info?.isSymbolicLink() || (info?.isFile() && info.nlink !== 1n))
    throw new MigrationIssue("unsafe_link");
  if (info && !info.isDirectory() && !info.isFile())
    throw new MigrationIssue("unsafe_file");
  return info;
}
export async function readRegular(path: string) {
  const info = await checkedStat(path);
  if (!info) return;
  if (!info.isFile()) throw new MigrationIssue("unsafe_file");
  const input = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const actual = await input.stat({ bigint: true });
    if (
      !actual.isFile() ||
      info.ino !== actual.ino ||
      info.dev !== actual.dev ||
      actual.nlink !== 1n
    )
      throw new MigrationIssue("unsafe_file");
    return await input.readFile("utf8");
  } finally {
    await input.close();
  }
}

function sensitive(name: string) {
  return /^(?:\.env(?:\..*)?|\.ssh|\.gnupg|\.aws|\.kube|\.netrc|\.npmrc|\.git-credentials|\.docker|\.config|id_(?:ed25519|rsa|dsa|ecdsa)|(?:auth|credentials|secrets?|oauth|tokens?)(?:[.-].*)?|.*\.(?:pem|key|p12|pfx|kdbx))$/i.test(
    name
  );
}

export async function mountPaths() {
  if (process.platform !== "linux") return [] as string[];
  const data = await readFile("/proc/self/mountinfo", "utf8").catch(() => "");
  return data
    .split("\n")
    .map(
      (line) =>
        line
          .split(" ")[4]
          ?.replace(/\\([0-7]{3})/g, (_, octal: string) =>
            String.fromCharCode(parseInt(octal, 8))
          ) ?? ""
    )
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
}
export function blankDirectory(path: string): DirectorySummary {
  return {
    path,
    exists: false,
    readable: false,
    writable: false,
    files: 0,
    bytes: 0,
    freeBytes: 0,
    mount: "",
    device: "",
  };
}
export async function describe(path: string, mounts: string[]) {
  if (physical(path).split(sep).some(sensitive))
    throw new MigrationIssue("credential_file");
  const info = await checkedStat(path);
  if (info && !info.isDirectory()) throw new MigrationIssue("unsafe_file");
  const location = physical(info ? path : dirname(path));
  const root = info ?? (await checkedStat(location));
  if (!root?.isDirectory()) throw new MigrationIssue("target_missing");
  const fs = await statfs(location);
  const can = async (mode: number) =>
    access(location, mode | constants.X_OK).then(
      () => true,
      () => false
    );
  const mount = mounts.find((candidate) => inside(candidate, location));
  let current = mount ?? location;
  while (!mount && dirname(current) !== current) {
    const parent = await lstat(dirname(current), { bigint: true });
    if (parent.dev !== root.dev) break;
    current = dirname(current);
  }
  return {
    summary: {
      ...blankDirectory(path),
      exists: !!info,
      readable: !!info && (await can(constants.R_OK)),
      writable: await can(constants.W_OK),
      mount: current,
      device: root.dev.toString(),
      freeBytes: fs.bavail * fs.bsize,
    },
    identity: info ? info.dev + ":" + info.ino : "",
    block: Math.max(1, fs.bsize),
    worldWritable: !!info && (info.mode & 2n) !== 0n,
  };
}

async function readEntry(path: string, target?: string) {
  const info = await checkedStat(path);
  if (!info?.isFile()) throw new MigrationIssue("unsafe_file");
  const input = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const start = await input.stat({ bigint: true });
    if (
      !start.isFile() ||
      info.ino !== start.ino ||
      info.dev !== start.dev ||
      start.nlink !== 1n
    )
      throw new MigrationIssue("unsafe_file");
    const output = target
      ? await open(target, "wx", Number(start.mode & 0o100n) | 0o600)
      : undefined;
    const digest = createHash("sha256");
    try {
      for await (const part of input.createReadStream({ autoClose: false })) {
        digest.update(part);
        if (output) await output.writeFile(part);
      }
      await output?.sync();
      const end = await input.stat({ bigint: true });
      if (
        end.nlink !== 1n ||
        end.ctimeNs !== start.ctimeNs ||
        end.size !== start.size
      )
        throw new MigrationIssue("content_mismatch");
      return digest.digest("hex");
    } finally {
      await output?.close();
    }
  } finally {
    await input.close();
  }
}

// Walk in deterministic order. Do not dereference links or traverse nested mounts.
export async function scanDirectory(
  summary: DirectorySummary,
  mounts: string[],
  options: { hash?: boolean; copyTo?: string; skills?: Set<string> } = {}
) {
  const entries: Entry[] = [];
  const root = physical(summary.path);
  summary.files = 0;
  summary.bytes = 0;
  const seen = new Set<string>();
  const directories = new Set<string>();
  async function visit(path: string): Promise<void> {
    const info = await checkedStat(path);
    if (!info) throw new MigrationIssue("content_mismatch");
    const key = info.dev + ":" + info.ino;
    if (
      info.dev.toString() !== summary.device ||
      seen.has(key) ||
      (path !== root && mounts.includes(path))
    )
      throw new MigrationIssue("unsafe_link");
    seen.add(key);
    const name = relative(root, path);
    const destination = options.copyTo ? join(options.copyTo, name) : undefined;
    if (name && sensitive(basename(path)))
      throw new MigrationIssue("credential_file");
    if (info.isDirectory()) {
      directories.add(key);
      if (name) {
        if (destination) await mkdir(destination, { mode: 0o700 });
        entries.push({
          path: name,
          directory: true,
          bytes: 0,
          digest: "",
          executable: false,
        });
      }
      for (const item of (await readdir(path)).sort())
        await visit(join(path, item));
      return;
    }
    if (!name || !info.isFile()) throw new MigrationIssue("unsafe_file");
    await access(path, constants.R_OK);
    if (
      destination &&
      !(await checkedStat(dirname(destination)))?.isDirectory()
    )
      throw new MigrationIssue("unsafe_link");
    const digest =
      options.hash || destination || options.skills?.has(path)
        ? await readEntry(path, destination)
        : "";
    summary.files++;
    summary.bytes += Number(info.size);
    entries.push({
      path: name,
      directory: false,
      bytes: Number(info.size),
      digest,
      executable: (info.mode & 0o100n) !== 0n,
    });
  }
  await visit(root);
  return { entries, directories };
}
export function matches(
  expected: Entry[],
  actual: Entry[],
  allowExtra = false
) {
  if (!allowExtra && expected.length !== actual.length) return false;
  const index = new Map(actual.map((row) => [row.path, row]));
  return expected.every((item) => {
    const found = index.get(item.path);
    return (
      found &&
      item.directory === found.directory &&
      item.executable === found.executable &&
      item.digest === found.digest &&
      item.bytes === found.bytes
    );
  });
}

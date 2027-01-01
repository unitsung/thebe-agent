import { createHash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rmdir,
  unlink,
} from "node:fs/promises";
import { basename, dirname, extname, join, posix } from "node:path";
import {
  physical,
  mountPaths,
  inside,
} from "../../agent/maintenance/migration-files.ts";
import { folderSummary } from "../../agent/capabilities/inspections/files.ts";
import { inspectionRead } from "./inspection-read.ts";
import type { FilesProviderRegistry } from "../../agent/capabilities/pipeline/interface.ts";

export type FileBackendInfo = {
  id: string;
  label: string;
  kind: "local" | "storage";
  canReadText: boolean;
  canDownload: boolean;
  guardedRemove: boolean;
  canWrite: boolean;
  canRemove: boolean;
};

export type FileListItem = {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  modifiedAt?: string;
  revision?: string;
  previewKind?: "html" | "markdown" | "text";
};

export type FileReadResult = {
  backend: string;
  path: string;
  name: string;
  mimeType: string;
  previewKind: "html" | "markdown" | "text";
  size: number;
  truncated: boolean;
  content: string;
};

type RootCheck = {
  label: string;
  unavailable?: true;
  totalBytes?: number;
  availableBytes?: number;
  files?: number;
  folders?: number;
  unknown?: number;
  bytes?: number;
  limited?: boolean;
  largest?: { name: string; size: number }[];
};

type ReadInput = { backend?: string; path: string; revision?: string };
export interface FilesService {
  inspect(
    scope: "files" | "space"
  ): Promise<{ checks: RootCheck[]; issues: number }>;
  listBackends(): { backends: FileBackendInfo[]; issues: string[] };
  list(input: {
    backend?: string;
    path?: string;
    page?: number;
    perPage?: number;
    refresh?: boolean;
  }): Promise<{
    backend: string;
    path: string;
    entries: FileListItem[];
    total: number;
  }>;
  readText(input: ReadInput): Promise<FileReadResult>;
  readBinary(input: ReadInput): Promise<{
    name: string;
    mimeType: string;
    bytes: Buffer;
  }>;
  mkdir(input: { backend?: string; path: string }): Promise<void>;
  remove(input: {
    backend?: string;
    dir: string;
    names: string[];
    recursive?: boolean;
    expected?: { name: string; revision: string }[];
    expectedModifiedAt?: string;
  }): Promise<void>;
}

const MAX_TEXT_PREVIEW_BYTES = 512 * 1024;

function validName(name: string) {
  return (
    name.length > 0 &&
    name === name.trim() &&
    name !== "." &&
    name !== ".." &&
    !/[/\\]/.test(name) &&
    !/[\u0000-\u001f\u007f\ufffd]/.test(name) &&
    Buffer.from(name).toString() === name
  );
}

function backendId(backend = "outputs") {
  if (!backend || backend !== backend.trim())
    throw new Error("Invalid file backend");
  return backend;
}

function normalizePosixSubpath(raw?: string): string {
  const parts = (raw ?? "/").split("/").filter(Boolean);
  for (const part of parts) {
    if (!validName(part)) {
      throw new Error("Invalid relative path segment");
    }
  }
  return parts.length === 0 ? "/" : `/${parts.join("/")}`;
}

function previewMetadataForName(name: string): {
  previewKind?: "html" | "markdown" | "text";
  mimeType: string;
} {
  const ext = extname(name).toLowerCase();
  if (ext === ".html" || ext === ".htm") {
    return { previewKind: "html", mimeType: "text/html" };
  }
  if (ext === ".md" || ext === ".markdown") {
    return { previewKind: "markdown", mimeType: "text/markdown" };
  }
  if (ext === ".pptx") {
    return {
      mimeType:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    };
  }
  if (ext === ".pdf") {
    return { mimeType: "application/pdf" };
  }
  if (
    [
      ".txt",
      ".json",
      ".jsonl",
      ".yaml",
      ".yml",
      ".log",
      ".csv",
      ".xml",
      ".svg",
      ".ts",
      ".js",
      ".sh",
      ".conf",
      ".ini",
    ].includes(ext)
  ) {
    return { previewKind: "text", mimeType: "text/plain" };
  }
  return { mimeType: "application/octet-stream" };
}

function fileChanged(): never {
  throw Object.assign(
    new Error("File changed. Refresh the directory and try again."),
    { code: "file_changed" }
  );
}

function revision(path: string, info: BigIntStats) {
  return createHash("sha256")
    .update(
      [
        path,
        info.dev,
        info.ino,
        info.mode,
        info.nlink,
        info.size,
        info.mtimeNs,
        info.ctimeNs,
      ].join("\0")
    )
    .digest("hex");
}

function allowedEntry(info: BigIntStats) {
  return info.isDirectory() || (info.isFile() && info.nlink === 1n);
}

type Output = { target: string; info: BigIntStats; revision: string };

async function outputTree(directory: string) {
  const root = physical(directory);
  if (!directory.trim() || root === dirname(root))
    throw new Error("Invalid output root");
  const nested = (await mountPaths()).filter(
    (m) => m !== root && inside(root, m)
  );

  async function check(target: string, guarded = false): Promise<Output> {
    try {
      const info = await lstat(target, { bigint: true });
      if (
        !allowedEntry(info) ||
        nested.some((m) => inside(m, target)) ||
        (await realpath(target)) !== target
      ) {
        if (guarded) fileChanged();
        throw new Error("Unsafe output entry");
      }
      return { target, info, revision: revision(target, info) };
    } catch (error) {
      if (
        guarded &&
        ["ENOENT", "ELOOP", "ENOTDIR"].includes(
          (error as NodeJS.ErrnoException).code ?? ""
        )
      )
        fileChanged();
      throw error;
    }
  }

  // Anchor writes to a checked directory descriptor on Linux, including when a
  // different process renames an ancestor during an operation.
  async function mutate(
    target: string,
    operation: (path: string) => Promise<void>
  ) {
    const parent = dirname(target);
    const checked = await check(parent);
    const handle = await open(
      parent,
      constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
    );
    try {
      const info = await handle.stat({ bigint: true });
      if (info.ino !== checked.info.ino || info.dev !== checked.info.dev)
        fileChanged();
      await operation(
        process.platform === "linux"
          ? join("/proc/self/fd", String(handle.fd), basename(target))
          : target
      );
    } finally {
      await handle.close();
    }
  }

  async function create(target: string): Promise<void> {
    const current = await check(target).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      }
    );
    if (current) {
      if (!current.info.isDirectory())
        throw new Error("Expected an output directory");
      return;
    }
    await create(dirname(target));
    await mutate(target, (path) => mkdir(path, { mode: 0o700 }));
    await check(target);
  }

  async function remove(
    input: Parameters<FilesService["remove"]>[0],
    dir: string
  ) {
    const expected = new Map(
      input.expected?.map((row) => [row.name, row.revision])
    );
    if (
      input.expected &&
      (expected.size !== input.expected.length ||
        expected.size !== input.names.length ||
        input.names.some((name) => !expected.get(name)))
    )
      throw new Error("Expected revisions must match the selected names");
    if (
      input.expectedModifiedAt !== undefined &&
      (input.expected || input.names.length !== 1)
    )
      throw new Error("expectedModifiedAt requires one name and no revisions");

    const identities = new Set<string>();
    const plan: Output[] = [];
    async function prepare(target: string, name?: string) {
      if (identities.size >= 10000)
        throw new Error("Too many entries for one deletion");
      const wanted = name ? expected.get(name) : undefined;
      const entry = await check(
        target,
        !!wanted || input.expectedModifiedAt !== undefined
      );
      const { info } = entry;
      if (wanted && entry.revision !== wanted) fileChanged();
      if (
        name &&
        input.expectedModifiedAt !== undefined &&
        info.mtime.toISOString() !== input.expectedModifiedAt
      )
        fileChanged();
      const identity = String(info.dev) + ":" + String(info.ino);
      if (identities.has(identity))
        throw new Error("Duplicate deletion target");
      identities.add(identity);
      if (info.isDirectory()) {
        if (!input.recursive)
          throw new Error("Directory deletion requires recursive confirmation");
        for (const child of await readdir(target)) {
          if (!validName(child)) throw new Error("Unsafe output entry");
          await prepare(join(target, child));
        }
      }
      plan.push(entry);
    }

    for (const name of input.names) await prepare(join(root, dir, name), name);
    for (const entry of plan) {
      await mutate(entry.target, async (path) => {
        const info = await lstat(path, { bigint: true });
        // Removing children changes directory timestamps. rmdir refuses new children.
        if (entry.info.isDirectory()) {
          if (
            !info.isDirectory() ||
            info.ino !== entry.info.ino ||
            info.dev !== entry.info.dev
          )
            fileChanged();
          await rmdir(path);
        } else {
          if (revision(entry.target, info) !== entry.revision) fileChanged();
          await unlink(path);
        }
      });
    }
  }
  return { check, create, remove, root, nested };
}

async function readOutput(
  directory: string,
  input: ReadInput,
  preview: boolean
) {
  const tree = await outputTree(directory);
  const cleanPath = normalizePosixSubpath(input.path);
  const entry = await tree.check(
    join(tree.root, cleanPath.slice(1)),
    input.revision !== undefined
  );
  if (input.revision !== undefined && entry.revision !== input.revision)
    fileChanged();
  const size = Number(entry.info.size);
  if (!entry.info.isFile()) throw new Error("Cannot read a directory");
  if (preview && size > MAX_TEXT_PREVIEW_BYTES * 4)
    throw new Error("File is too large for inline web preview");
  if (size > 100 * 1024 * 1024)
    throw new Error("File exceeds 100 MB download limit");
  const handle = await open(
    entry.target,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const verify = async () => {
      const current = await handle.stat({ bigint: true });
      if (
        revision(entry.target, current) !== entry.revision ||
        (await tree.check(entry.target, true)).revision !== entry.revision
      )
        fileChanged();
    };
    await verify();
    const bytes = Buffer.alloc(
      preview ? Math.min(size, MAX_TEXT_PREVIEW_BYTES) : size
    );
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(
        bytes,
        offset,
        bytes.length - offset,
        offset
      );
      if (!bytesRead) fileChanged();
      offset += bytesRead;
    }
    await verify();
    return { cleanPath, size, bytes, name: posix.basename(cleanPath) };
  } finally {
    await handle.close();
  }
}

export function createFilesService(options: {
  outputDirectory: string;
  storage?: FilesProviderRegistry;
}): FilesService {
  function snapshot() {
    const { providers, issues = [] } = options.storage?.snapshot() ?? {
      providers: [],
    };
    const usable = providers.filter(
      ({ service }) =>
        service !== "outputs" &&
        service.trim() &&
        providers.filter((item) => item.service === service).length === 1
    );
    return {
      providers: usable,
      issues:
        usable.length === providers.length
          ? issues
          : [...issues, "Conflicting file backend identifiers"],
    };
  }

  function listBackends(): { backends: FileBackendInfo[]; issues: string[] } {
    const snap = snapshot();
    const backends: FileBackendInfo[] = [
      {
        id: "outputs",
        label: "输出产物 (outputs)",
        kind: "local",
        canReadText: true,
        canDownload: true,
        guardedRemove: true,
        canWrite: true,
        canRemove: true,
      },
      ...snap.providers.map((provider) => ({
        id: provider.service,
        label: provider.service,
        kind: "storage" as const,
        canReadText: false,
        canDownload: false,
        guardedRemove: false,
        canWrite: true,
        canRemove: typeof provider.remove === "function",
      })),
    ];
    return { backends, issues: snap.issues ?? [] };
  }

  function findStorageProvider(backendId: string) {
    const snap = snapshot();
    return snap.providers.find((p) => p.service === backendId);
  }

  return {
    listBackends,
    async inspect(scope) {
      const { providers, issues } = snapshot();
      const checks = await Promise.all(
        providers.flatMap((provider) => {
          const roots = provider.inspectionRoots?.() ?? [
            { name: "", path: "/", space: undefined },
          ];
          return roots.map(async (root): Promise<RootCheck> => {
            const label = [provider.service, root.name]
              .filter(Boolean)
              .join(" · ")
              .slice(0, 100);
            try {
              if (scope === "space")
                return root.space
                  ? { label, ...(await inspectionRead(root.space)) }
                  : { label, unavailable: true };
              const { entries, total } = await inspectionRead(() =>
                provider.list({
                  path: root.path,
                  page: 1,
                  perPage: 100,
                  refresh: true,
                })
              );
              return { label, ...folderSummary({ entries, total }) };
            } catch {
              return { label, unavailable: true };
            }
          });
        })
      );
      return { checks, issues: issues?.length ?? 0 };
    },
    async list(input) {
      const backend = backendId(input.backend);
      const cleanPath = normalizePosixSubpath(input.path);
      if (backend === "outputs") {
        const tree = await outputTree(options.outputDirectory);
        const directory = await tree
          .check(join(tree.root, cleanPath.slice(1)))
          .catch((error: NodeJS.ErrnoException) => {
            if (cleanPath === "/" && error.code === "ENOENT") return null;
            throw error;
          });
        if (!directory)
          return { backend, path: cleanPath, entries: [], total: 0 };
        const { target } = directory;
        const mapped: FileListItem[] = [];
        for (const name of await readdir(target)) {
          const full = join(target, name);
          if (!validName(name) || tree.nested.includes(full)) continue;
          const info = await lstat(full, { bigint: true }).catch(
            (error: NodeJS.ErrnoException) => {
              if (error.code !== "ENOENT") throw error;
            }
          );
          if (!info || !allowedEntry(info)) continue;
          const isDirectory = info.isDirectory();
          const previewKind = isDirectory
            ? undefined
            : previewMetadataForName(name).previewKind;
          mapped.push({
            name,
            path: posix.join(cleanPath, name),
            isDirectory,
            size: isDirectory ? 0 : Number(info.size),
            modifiedAt: info.mtime.toISOString(),
            revision: revision(full, info),
            ...(previewKind ? { previewKind } : {}),
          });
        }
        if ((await tree.check(target, true)).revision !== directory.revision)
          fileChanged();
        mapped.sort((a, b) => {
          if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        return {
          backend,
          path: cleanPath,
          entries: mapped,
          total: mapped.length,
        };
      }
      const provider = findStorageProvider(backend);
      if (!provider) {
        throw new Error(`Unknown file backend: ${backend}`);
      }
      const listed = await provider.list({
        path: cleanPath,
        page: input.page,
        perPage: input.perPage,
        refresh: input.refresh,
      });
      const paths = new Set<string>();
      for (const entry of listed.entries) {
        if (
          !validName(entry.name) ||
          normalizePosixSubpath(entry.path) !== entry.path ||
          paths.has(entry.path) ||
          (entry.path !== posix.join(cleanPath, entry.name) &&
            !(
              cleanPath === "/" &&
              provider
                .inspectionRoots?.()
                .some(
                  (root) => root.path === entry.path && root.name === entry.name
                )
            ))
        ) {
          throw new Error("Ambiguous storage entry");
        }
        paths.add(entry.path);
      }
      return {
        backend,
        path: cleanPath,
        entries: listed.entries.map((entry) => ({
          name: entry.name,
          path: entry.path,
          isDirectory: entry.isDirectory,
          size: entry.sizeBytes ?? 0,
          ...(entry.modifiedAt ? { modifiedAt: entry.modifiedAt } : {}),
        })),
        total: listed.total,
      };
    },
    async readText(input) {
      const backend = backendId(input.backend);
      if (backend !== "outputs")
        throw new Error("Text preview is only supported for local outputs");
      const { name, cleanPath, size, bytes } = await readOutput(
        options.outputDirectory,
        input,
        true
      );
      const meta = previewMetadataForName(name);
      return {
        backend,
        path: cleanPath,
        name,
        mimeType: meta.mimeType,
        previewKind: meta.previewKind ?? "text",
        size,
        truncated: size > bytes.length,
        content: bytes.toString("utf8"),
      };
    },
    async readBinary(input) {
      if (backendId(input.backend) !== "outputs")
        throw new Error("Binary download is only supported for local outputs");
      const { name, bytes } = await readOutput(
        options.outputDirectory,
        input,
        false
      );
      const meta = previewMetadataForName(name);
      return { name, mimeType: meta.mimeType, bytes };
    },
    async mkdir(input) {
      const backend = backendId(input.backend);
      const cleanPath = normalizePosixSubpath(input.path);
      if (cleanPath === "/") throw new Error("Cannot create root directory");
      if (backend === "outputs") {
        const tree = await outputTree(options.outputDirectory);
        await tree.create(join(tree.root, cleanPath));
        return;
      }
      const provider = findStorageProvider(backend);
      if (!provider) {
        throw new Error(`Unknown file backend: ${backend}`);
      }
      await provider.mkdir(cleanPath);
    },
    async remove(input) {
      const backend = backendId(input.backend);
      const cleanDir = normalizePosixSubpath(input.dir);
      const names = input.names;
      if (
        !input.dir ||
        !names.length ||
        new Set(names).size !== names.length ||
        !names.every(validName)
      )
        throw new Error("Expected unique, valid entry names");
      if (backend === "outputs") {
        const tree = await outputTree(options.outputDirectory);
        await tree.remove(input, cleanDir);
        return;
      }
      if (
        input.expected !== undefined ||
        input.expectedModifiedAt !== undefined
      )
        throw new Error("Backend does not support guarded deletion");
      const provider = findStorageProvider(backend);
      if (!provider) {
        throw new Error(`Unknown file backend: ${backend}`);
      }
      if (!provider.remove) {
        throw new Error(`Backend ${backend} does not support deleting items`);
      }
      await provider.remove({
        dir: cleanDir,
        names,
        recursive: input.recursive,
      });
    },
  };
}

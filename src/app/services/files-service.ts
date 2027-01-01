import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
} from "node:fs/promises";
import { extname, join, posix, resolve } from "node:path";
import { folderSummary } from "../../agent/capabilities/inspections/files.ts";
import { inspectionRead } from "./inspection-read.ts";
import type { FilesProviderRegistry } from "../../agent/capabilities/pipeline/interface.ts";

export type FileBackendInfo = {
  id: string;
  label: string;
  kind: "local" | "storage";
  canReadText: boolean;
  canWrite: boolean;
  canRemove: boolean;
};

export type FileListItem = {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  modifiedAt?: string;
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
  readText(input: { backend?: string; path: string }): Promise<FileReadResult>;
  readBinary(input: { backend?: string; path: string }): Promise<{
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
  }): Promise<void>;
}

const MAX_TEXT_PREVIEW_BYTES = 512 * 1024;

function normalizePosixSubpath(raw?: string): string {
  const cleaned = (raw ?? "/").replace(/\\/g, "/").trim() || "/";
  const parts = cleaned.split("/").filter(Boolean);
  for (const part of parts) {
    if (part === "." || part === ".." || part.includes("\0")) {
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

async function resolveInsideRoot(
  rootDir: string,
  subpath: string
): Promise<{ rootReal: string; target: string; cleanPath: string }> {
  const rootReal = await realpath(rootDir);
  const cleanPath = normalizePosixSubpath(subpath);
  const rel = cleanPath === "/" ? "" : cleanPath.slice(1);
  const candidate = resolve(rootReal, rel);
  if (candidate !== rootReal && !candidate.startsWith(`${rootReal}/`)) {
    throw new Error("Path escapes the allowed directory root");
  }

  const candidateReal = await realpath(candidate);
  if (candidateReal !== rootReal && !candidateReal.startsWith(`${rootReal}/`)) {
    throw new Error("Symbolic link target escapes the allowed directory root");
  }
  return { rootReal, target: candidateReal, cleanPath };
}

export function createFilesService(options: {
  outputDirectory: string;
  storage?: FilesProviderRegistry;
}): FilesService {
  function snapshot() {
    return options.storage?.snapshot() ?? { providers: [], issues: [] };
  }

  function listBackends(): { backends: FileBackendInfo[]; issues: string[] } {
    const snap = snapshot();
    const backends: FileBackendInfo[] = [
      {
        id: "outputs",
        label: "输出产物 (outputs)",
        kind: "local",
        canReadText: true,
        canWrite: true,
        canRemove: true,
      },
      ...snap.providers.map((provider) => ({
        id: provider.service,
        label: provider.service,
        kind: "storage" as const,
        canReadText: false,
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
      const backend = input.backend?.trim() || "outputs";
      const cleanPath = normalizePosixSubpath(input.path);
      if (backend === "outputs") {
        const directory = await resolveInsideRoot(
          options.outputDirectory,
          cleanPath
        ).catch((error: NodeJS.ErrnoException) => {
          if (cleanPath === "/" && error.code === "ENOENT") return null;
          throw error;
        });
        if (!directory)
          return { backend, path: cleanPath, entries: [], total: 0 };
        const { target } = directory;
        const dirEntries = await readdir(target, { withFileTypes: true });
        const mapped = await Promise.all(
          dirEntries.map(async (entry): Promise<FileListItem> => {
            const full = join(target, entry.name);
            let size = 0;
            let modifiedAt: string | undefined;
            try {
              const info = await lstat(full);
              size = info.isDirectory() ? 0 : info.size;
              modifiedAt = info.mtime.toISOString();
            } catch {
              // Ignore broken symlink metadata errors during listing.
            }
            const entryPath = posix.join(cleanPath, entry.name);
            const meta = entry.isDirectory()
              ? undefined
              : previewMetadataForName(entry.name);
            return {
              name: entry.name,
              path: entryPath,
              isDirectory: entry.isDirectory(),
              size,
              ...(modifiedAt ? { modifiedAt } : {}),
              ...(meta?.previewKind ? { previewKind: meta.previewKind } : {}),
            };
          })
        );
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
      const backend = input.backend?.trim() || "outputs";
      if (backend !== "outputs") {
        throw new Error(
          `Text/HTML preview is only supported for local "outputs" artifacts (requested backend: ${backend}).`
        );
      }
      const { target, cleanPath } = await resolveInsideRoot(
        options.outputDirectory,
        input.path
      );
      const info = await stat(target);
      if (info.isDirectory()) {
        throw new Error("Cannot read a directory as text");
      }
      if (info.size > MAX_TEXT_PREVIEW_BYTES * 4) {
        throw new Error(
          `File is too large (${info.size} bytes) for inline web preview`
        );
      }
      const raw = await readFile(target);
      const truncated = raw.length > MAX_TEXT_PREVIEW_BYTES;
      const slice = truncated ? raw.subarray(0, MAX_TEXT_PREVIEW_BYTES) : raw;
      const name = posix.basename(cleanPath);
      const meta = previewMetadataForName(name);
      return {
        backend,
        path: cleanPath,
        name,
        mimeType: meta.mimeType,
        previewKind: meta.previewKind ?? "text",
        size: info.size,
        truncated,
        content: slice.toString("utf8"),
      };
    },
    async readBinary(input) {
      const backend = input.backend?.trim() || "outputs";
      if (backend !== "outputs") {
        throw new Error(
          `Binary download is only supported for local "outputs" files (requested backend: ${backend}).`
        );
      }
      const { target, cleanPath } = await resolveInsideRoot(
        options.outputDirectory,
        input.path
      );
      const info = await stat(target);
      if (info.isDirectory()) {
        throw new Error("Cannot download a directory");
      }
      if (info.size > 100 * 1024 * 1024) {
        throw new Error(
          `File exceeds 100 MB download limit (${info.size} bytes)`
        );
      }
      const bytes = await readFile(target);
      const name = posix.basename(cleanPath);
      const meta = previewMetadataForName(name);
      return { name, mimeType: meta.mimeType, bytes };
    },
    async mkdir(input) {
      const backend = input.backend?.trim() || "outputs";
      const cleanPath = normalizePosixSubpath(input.path);
      if (cleanPath === "/") {
        throw new Error("Cannot create root directory");
      }
      if (backend === "outputs") {
        await mkdir(options.outputDirectory, { recursive: true });
        let parent = await realpath(options.outputDirectory);
        for (const segment of cleanPath.slice(1).split("/")) {
          const next = resolve(parent, segment);
          if (next !== join(parent, segment))
            throw new Error("Invalid output directory");
          await mkdir(next).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "EEXIST") throw error;
          });
          if (!(await lstat(next)).isDirectory())
            throw new Error("Expected an output directory");
          parent = next;
        }
        return;
      }
      const provider = findStorageProvider(backend);
      if (!provider) {
        throw new Error(`Unknown file backend: ${backend}`);
      }
      await provider.mkdir(cleanPath);
    },
    async remove(input) {
      const backend = input.backend?.trim() || "outputs";
      const cleanDir = normalizePosixSubpath(input.dir);
      const names = input.names
        .map((n) => n.trim())
        .filter(
          (n) =>
            n &&
            !n.includes("/") &&
            !n.includes("\\") &&
            n !== "." &&
            n !== ".."
        );
      if (names.length === 0) {
        throw new Error("At least one valid entry name is required");
      }
      if (backend === "outputs") {
        const { rootReal, target: dirTarget } = await resolveInsideRoot(
          options.outputDirectory,
          cleanDir
        );
        for (const name of names) {
          const itemPath = resolve(dirTarget, name);
          if (itemPath === rootReal || !itemPath.startsWith(`${rootReal}/`)) {
            throw new Error("Deletion target escapes allowed root");
          }
          await rm(itemPath, {
            recursive: Boolean(input.recursive),
            force: false,
          });
        }
        return;
      }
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

import { saveBlob } from "../../shared/download.ts";
import { apiOrigin, AdminApiError } from "../../shared/api.ts";
import type { AdminApi } from "../../shared/types.ts";

export interface BackendItem {
  id: string;
  label: string;
  kind: "local" | "storage";
  canReadText: boolean;
  canWrite: boolean;
  canRemove: boolean;
  canDownload?: boolean;
  guardedRemove?: boolean;
}

export interface FileEntryItem {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  modifiedAt?: string;
  revision?: string;
  previewKind?: "html" | "markdown" | "text";
}

export interface FilePreviewData {
  backend: string;
  path: string;
  name: string;
  mimeType: string;
  previewKind: "html" | "markdown" | "text";
  size: number;
  truncated: boolean;
  content: string;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function folderPath(cwd: string, name: string) {
  const clean = name.trim();
  if (
    !clean ||
    clean === "." ||
    clean === ".." ||
    /[/\\\u0000-\u001f]/.test(clean)
  )
    return;
  return cwd === "/" ? "/" + clean : cwd + "/" + clean;
}
export function fileClient(api: AdminApi, token: string) {
  function query(backend: string, entry: FileEntryItem) {
    return new URLSearchParams({
      backend,
      path: entry.path,
      ...(entry.revision ? { revision: entry.revision } : {}),
    });
  }
  return {
    listFileBackends: async () => {
      const { backends } = await api("/v1/files/backends");
      if (!Array.isArray(backends)) throw Error("Invalid file sources");
      return backends as BackendItem[];
    },
    listFiles: async (
      backend: string,
      path: string,
      page: number,
      perPage: number,
      refresh: boolean
    ) => {
      const params = new URLSearchParams({
        backend,
        path,
        page: String(page),
        perPage: String(perPage),
      });
      if (refresh) params.set("refresh", "1");
      const result = await api("/v1/files/list?" + params);
      if (
        result.backend !== backend ||
        result.path !== path ||
        !Array.isArray(result.entries)
      )
        throw Error("Unexpected directory");
      return {
        entries: result.entries as FileEntryItem[],
        total:
          typeof result.total === "number"
            ? result.total
            : result.entries.length,
      };
    },
    readFileText: async (backend: string, entry: FileEntryItem) => {
      const data = await api("/v1/files/read?" + query(backend, entry));
      if (
        data.backend !== backend ||
        data.path !== entry.path ||
        typeof data.content !== "string"
      )
        throw Error("Unexpected preview");
      return data as unknown as FilePreviewData;
    },
    downloadFile: async (backend: string, entry: FileEntryItem) => {
      const res = await fetch(
        apiOrigin() + "/v1/files/download?" + query(backend, entry),
        {
          headers: { "X-Thebe-Token": token },
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(90000),
        }
      );
      if (!res.ok) throw new AdminApiError(res.status, "Download failed");
      const blob = await res.blob();
      if (blob.size !== entry.size) throw Error("File changed");
      saveBlob(entry.name, blob);
    },
    mkdirFiles: async (backend: string, path: string) => {
      if ((await api("/v1/files/mkdir", "POST", { backend, path })).ok !== true)
        throw Error("Unconfirmed");
    },
    removeFiles: async (
      backend: string,
      dir: string,
      entries: FileEntryItem[]
    ) => {
      if (
        !entries.length ||
        backend !== "outputs" ||
        entries.some((e) => !e.revision)
      )
        throw Error("Missing file revision");
      const names = entries.map((e) => e.name);
      const result = await api("/v1/files", "DELETE", {
        backend,
        dir,
        names,
        recursive: entries.some((e) => e.isDirectory),
        expected: entries.map(({ name, revision }) => ({ name, revision })),
      });
      if (
        result.ok !== true ||
        JSON.stringify(result.removed) !== JSON.stringify(names)
      )
        throw Error("Unconfirmed");
    },
  };
}

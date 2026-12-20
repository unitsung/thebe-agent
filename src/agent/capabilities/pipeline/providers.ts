import { join } from "node:path";
import { httpError } from "../../types.ts";
import type { MediaLibraryProvider } from "../media.ts";
import type {
  DownloadProvider,
  CloudTransferProvider,
  FilesProvider,
  FilesProviderRegistry,
  LibraryRefreshProvider,
  ReleaseSearchProvider,
} from "./interface.ts";
import { createJobBook, type JobStore } from "./job-runner.ts";
import { createFileJobStore } from "./job-store.ts";

export type PipelineProviders = {
  downloads?: DownloadProvider;
  /** Network-drive transfer backend for `kind: "cloud_transfer"` acquisition jobs. */
  transfer?: CloudTransferProvider;
  /** Default file backend for jobs and for tool calls that omit `provider`. */
  files?: FilesProvider;
  /** Every configured file backend; defaults to `files` alone. */
  fileProviders?: FilesProvider[];
  /**
   * Live storage configuration. Read on every tool call, so backends added,
   * edited, or removed in config.json apply to already-open sessions.
   */
  storage?: FilesProviderRegistry;
  /** Local roots that `files_upload` may read from. Empty hides the tool. */
  uploadRoots?: string[];
  libraries?: LibraryRefreshProvider[];
  search?: ReleaseSearchProvider;
  /** Media server lookups used to verify that a finished job really landed in the library. */
  media?: Partial<Record<"emby" | "jellyfin", MediaLibraryProvider>>;
  jobStore?: JobStore;
};

type FileState = {
  list: FilesProvider[];
  default?: FilesProvider;
  dynamic: boolean;
};

/** One registry read per call, merged with any providers passed in explicitly. */
export function fileState(providers: PipelineProviders): FileState {
  let fromStorage: FilesProvider[] = [];
  let storageDefault: FilesProvider | undefined;
  if (providers.storage) {
    try {
      const snapshot = providers.storage.snapshot();
      fromStorage = snapshot.providers;
      storageDefault = snapshot.defaultProvider;
    } catch {
      // A broken storage configuration must not take the whole session down.
      fromStorage = [];
    }
  }
  const all = [
    ...(providers.fileProviders ?? []),
    ...fromStorage,
    ...(providers.files ? [providers.files] : []),
  ];
  const seen = new Set<string>();
  const list = all.filter((provider) => {
    if (seen.has(provider.service)) return false;
    seen.add(provider.service);
    return true;
  });
  return {
    list,
    default: providers.files ?? storageDefault ?? list[0],
    dynamic: providers.storage !== undefined,
  };
}

export function fileProviders(providers: PipelineProviders): FilesProvider[] {
  return fileState(providers).list;
}

function defaultFiles(providers: PipelineProviders): FilesProvider | undefined {
  return fileState(providers).default;
}

function requireDefaultFiles(providers: PipelineProviders): FilesProvider {
  const backend = defaultFiles(providers);
  if (!backend) {
    throw httpError(
      503,
      "No storage backend is configured; add one with `thebe storage add`",
      "storage_unavailable"
    );
  }
  return backend;
}

/**
 * Live FilesProvider view over PipelineProviders so acquisition jobs resolve
 * the current default StorageRegistry backend on each step without restarts.
 */
export function resolvePipelineFiles(
  providers: PipelineProviders
): FilesProvider {
  return {
    get service() {
      return requireDefaultFiles(providers).service;
    },
    list: (input) => requireDefaultFiles(providers).list(input),
    mkdir: (path) => requireDefaultFiles(providers).mkdir(path),
    copy: (input) => requireDefaultFiles(providers).copy(input),
    move: (input) => requireDefaultFiles(providers).move(input),
  };
}

export function canRunPipelineJobs(providers: PipelineProviders): boolean {
  return !!(
    defaultFiles(providers) &&
    (providers.downloads || providers.transfer)
  );
}

export function createPipelineBook(
  providers: PipelineProviders,
  agentStoreDir?: string
) {
  if (!canRunPipelineJobs(providers)) return undefined;
  return createJobBook(
    {
      downloads: providers.downloads,
      transfer: providers.transfer,
      files: resolvePipelineFiles(providers),
      libraries: providers.libraries,
      media: providers.media,
    },
    providers.jobStore ??
      (agentStoreDir
        ? createFileJobStore(join(agentStoreDir, "pipeline-jobs.json"))
        : undefined)
  );
}

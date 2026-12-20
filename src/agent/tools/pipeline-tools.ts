import { stat, realpath } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";
import {
  DOWNLOAD_FILTERS,
  PIPELINE_TOOL_DESCRIPTIONS,
  PIPELINE_TOOL_SCHEMAS,
  PIPELINE_WRITE_TOOL_NAMES,
  type CloudTransferProvider,
  type DownloadProvider,
  type FilesProvider,
  type FilesProviderRegistry,
  type LibraryRefreshProvider,
  type PipelineToolName,
} from "../capabilities/pipeline.ts";
import {
  RESOURCE_SEARCH_TOOL_NAME,
  type ReleaseSearchProvider,
} from "../capabilities/pipeline.ts";
import type { MediaLibraryProvider } from "../capabilities/media.ts";
import {
  createJobBook,
  type JobBook,
  type JobStore,
  type PlacementContext,
} from "../capabilities/pipeline/job-runner.ts";
import type { CustomToolDefinition } from "../runtime/index.ts";
import type { SessionDownloadControls } from "../capabilities/pipeline/download-controls.ts";
import {
  DownloadControlError,
  isDownloadControl,
  unknownDownloadResult,
} from "../capabilities/pipeline/download-operations.ts";
import {
  DownloadReferenceError,
  type SessionDownloadReferences,
} from "../capabilities/pipeline/download-references.ts";
import { httpError } from "../types.ts";
import { folderSummary } from "../capabilities/inspections/files.ts";
import {
  downloadPage,
  inspectDownloads,
} from "../capabilities/inspections/downloads.ts";
import { inspectionQuery } from "../capabilities/inspections/page.ts";
import type { InspectionTurn } from "../capabilities/inspections/turn.ts";
import {
  listingCoverage,
  type ListingPublisher,
} from "../capabilities/inspections/listing-cards.ts";
import type { createPolicyEngine } from "../security/policy-engine.ts";
import {
  asObject,
  integerOptional,
  optionalString,
  requiredString,
  textResult,
} from "./tool-support.ts";

type Policy = ReturnType<typeof createPolicyEngine>;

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
function fileState(providers: PipelineProviders): FileState {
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

function fileProviders(providers: PipelineProviders): FilesProvider[] {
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

const canRunJobs = (providers: PipelineProviders) =>
  !!(defaultFiles(providers) && (providers.downloads || providers.transfer));

/** Whether the configured providers can back the durable acquisition jobs. */
export function canRunPipelineJobs(providers: PipelineProviders): boolean {
  return canRunJobs(providers);
}

/** Names of the pipeline tools that the configured providers actually back. */
export function availablePipelineTools(
  providers: PipelineProviders
): PipelineToolName[] {
  const names: PipelineToolName[] = [];
  if (providers.downloads)
    names.push("download_add", "download_list", "download_status");
  if (providers.downloads?.pause) names.push("download_pause");
  if (providers.downloads?.resume) names.push("download_resume");
  if (providers.downloads?.remove) names.push("download_delete");
  const { list: files, dynamic } = fileState(providers);
  if (files.length || dynamic) {
    names.push(
      "files_list",
      "files_largest",
      "files_mkdir",
      "files_copy",
      "files_move"
    );
    if (dynamic || files.some((provider) => provider.inspectionRoots))
      names.push("storage_space");
    // With a live registry every built-in backend supports these, and the tool
    // must already be present when a backend is added to a running session.
    if (dynamic || files.some((provider) => provider.rename))
      names.push("files_rename");
    if (dynamic || files.some((provider) => provider.remove))
      names.push("files_remove");
    if (
      providers.uploadRoots?.length &&
      (dynamic || files.some((provider) => provider.upload))
    )
      names.push("files_upload");
    if (files.some((provider) => provider.offlineDownload))
      names.push("files_offline_download");
  }
  if (providers.libraries?.length)
    names.push("library_scan", "library_refresh_item");
  return names;
}

/** Every pipeline-related tool the configured providers back, including search and jobs. */
export function allPipelineToolNames(providers: PipelineProviders): string[] {
  return [
    ...availablePipelineTools(providers),
    ...(providers.search ? [RESOURCE_SEARCH_TOOL_NAME] : []),
    ...(canRunJobs(providers)
      ? ["pipeline_acquire", "pipeline_advance", "pipeline_status"]
      : []),
  ];
}

const JOB_SCHEMAS: Record<string, Record<string, unknown>> = {
  [RESOURCE_SEARCH_TOOL_NAME]: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "Title, optionally with year, e.g. 'Dune Part Two 2024'.",
      },
      type: { type: "string", enum: ["movie", "tv", "music", "any"] },
      limit: { type: "integer", minimum: 1, maximum: 30 },
    },
    required: ["query"],
  },
  pipeline_acquire: {
    type: "object",
    properties: {
      kind: {
        type: "string",
        enum: ["torrent", "cloud_transfer"],
        description: "How the content arrives. Omit for a torrent.",
      },
      title: {
        type: "string",
        description: "Title to look for in the media server afterwards.",
      },
      year: { type: "integer" },
      placementApproval: {
        type: "boolean",
        description:
          "Use the single-file placement approval pilot from a Ticket worker.",
      },
      magnet: {
        type: "string",
        description:
          "torrent: magnet: link of the release the user chose (needs a btih info-hash).",
      },
      transferSource: {
        type: "string",
        description:
          "cloud_transfer: share or direct link the file manager's transfer backend fetches.",
      },
      transferTool: {
        type: "string",
        description:
          "cloud_transfer: provider-side downloader name, e.g. 115 Cloud.",
      },
      savePath: {
        type: "string",
        description: "Downloader-side save directory.",
      },
      category: { type: "string" },
      filesSourceDir: {
        type: "string",
        description:
          "Where the downloader's output appears in the file manager.",
      },
      libraryDir: {
        type: "string",
        description: "Folder the media server watches, e.g. /media/Movies.",
      },
      mediaServer: { type: "string", enum: ["emby", "jellyfin"] },
    },
    required: ["title", "filesSourceDir", "libraryDir"],
  },
  pipeline_advance: {
    type: "object",
    properties: { jobId: { type: "string" } },
    required: ["jobId"],
  },
  pipeline_status: {
    type: "object",
    properties: {
      jobId: { type: "string", description: "Omit to list all jobs." },
    },
  },
};

const JOB_DESCRIPTIONS: Record<string, string> = {
  [RESOURCE_SEARCH_TOOL_NAME]:
    "Search torrent indexers (Prowlarr) for a title. Returns ranked releases with size, seeders, quality and a downloadUrl. Search never downloads; show the best few to the user and let them choose.",
  pipeline_acquire:
    "Start a deterministic acquisition job for the chosen release. Set placementApproval when the Ticket calls for the single-file placement pilot. Inspect the job with pipeline_status and advance it with pipeline_advance.",
  pipeline_advance:
    "Advance a job by performing whatever step is possible now (never blocks). Call it repeatedly until stage is done or failed. A failed job carries a reason and advice; fix the cause, then advance again to resume.",
  pipeline_status:
    "Show jobs, their stage, attempt counts, log and any failure advice. Read-only.",
};

export function createPipelineTools(
  providers: PipelineProviders,
  options: {
    policy: Policy;
    callerId: string;
    downloadReferences?: SessionDownloadReferences;
    controls?: SessionDownloadControls;
    modelResultLimit?: number;
    listing?: ListingPublisher;
    inspectByDefault?: () => boolean;
    turn?: () => InspectionTurn | undefined;
    /** Shared book so the background advancer and the tools step one job set. */
    book?: JobBook;
    placementContext?: () => Promise<PlacementContext | undefined> | undefined;
    /** Called when a job is acquired, so the advancer can keep it moving. */
    onAcquired?: (jobId: string) => void;
  }
): CustomToolDefinition[] {
  const book =
    options.book ??
    (canRunJobs(providers)
      ? createJobBook(
          {
            downloads: providers.downloads,
            transfer: providers.transfer,
            files: resolvePipelineFiles(providers),
            libraries: providers.libraries,
            media: providers.media,
          },
          providers.jobStore
        )
      : undefined);
  const extra: CustomToolDefinition[] = [];
  const define = (
    name: string,
    run: (args: Record<string, unknown>) => Promise<unknown> | unknown,
    requiresApproval = false
  ) =>
    extra.push({
      name,
      requiresApproval,
      label: name,
      description: JOB_DESCRIPTIONS[name]!,
      parameters: JOB_SCHEMAS[name],
      execute: async (_id: string, params: unknown) => {
        const decision = options.policy.allow(name, options.callerId);
        if (!decision.ok) throw new Error(decision.reason);
        return textResult(await run(asObject(params)));
      },
    });
  if (providers.search) {
    define(RESOURCE_SEARCH_TOOL_NAME, async (args) => ({
      releases: await providers.search!.search({
        query: requiredString(args.query, "query"),
        type:
          args.type === "movie" || args.type === "tv" || args.type === "music"
            ? args.type
            : "any",
        limit: integerOptional(args.limit),
      }),
    }));
  }
  if (book) {
    define(
      "pipeline_acquire",
      async (args) => {
        const placement =
          args.placementApproval === true
            ? await options.placementContext?.()
            : undefined;
        if (args.placementApproval === true && !placement) {
          throw httpError(
            409,
            "Placement approval requires a Ticket and the media-acquire Skill",
            "placement_context_required"
          );
        }
        const job = await book.acquire(
          {
            kind:
              args.kind === "cloud_transfer"
                ? "cloud_transfer"
                : args.kind === "torrent"
                  ? "torrent"
                  : undefined,
            title: requiredString(args.title, "title"),
            year: integerOptional(args.year),
            magnet: optionalString(args.magnet),
            transferSource: optionalString(args.transferSource),
            transferTool: optionalString(args.transferTool),
            savePath: optionalString(args.savePath),
            category: optionalString(args.category),
            filesSourceDir: requiredString(
              args.filesSourceDir,
              "filesSourceDir"
            ),
            libraryDir: requiredString(args.libraryDir, "libraryDir"),
            mediaServer:
              args.mediaServer === "emby" || args.mediaServer === "jellyfin"
                ? args.mediaServer
                : undefined,
          },
          placement
        );
        options.onAcquired?.(job.id);
        return view(job);
      },
      true
    );
    define("pipeline_advance", async (args) =>
      view(await book.advance(requiredString(args.jobId, "jobId")))
    );
    define("pipeline_status", (args) => ({
      jobs: book.status(optionalString(args.jobId)).map(view),
    }));
  }
  return [
    ...extra,
    ...availablePipelineTools(providers).map((name) => ({
      name,
      requiresApproval: (
        PIPELINE_WRITE_TOOL_NAMES as readonly string[]
      ).includes(name),
      label: name,
      description: PIPELINE_TOOL_DESCRIPTIONS[name],
      parameters: PIPELINE_TOOL_SCHEMAS[name],
      ...(isDownloadControl(name)
        ? { watchdogFailure: JSON.stringify(unknownDownloadResult) }
        : {}),
      execute: async (
        toolCallId: string,
        params: unknown,
        signal?: AbortSignal
      ) => {
        const decision = options.policy.allow(name, options.callerId);
        if (!decision.ok) throw new Error(decision.reason);
        const args = asObject(params);
        try {
          if (isDownloadControl(name)) {
            if (!options.controls) throw new DownloadReferenceError();
            return await options.controls.execute(
              name,
              toolCallId,
              args,
              signal
            );
          }
          return textResult(
            await run(
              name,
              name === "download_list" &&
                args.limit === undefined &&
                args.view === undefined &&
                args.filter === undefined &&
                options.inspectByDefault?.()
                ? { ...args, view: "summary" }
                : args,
              providers,
              options.downloadReferences,
              options.modelResultLimit,
              options.listing?.(toolCallId),
              signal,
              options.turn?.()
            )
          );
        } catch (error) {
          if (!(
            error instanceof DownloadReferenceError ||
            error instanceof DownloadControlError
          ))
            throw error;
          return {
            ...textResult({
              code: error.code,
              message: error.message,
            }),
            isError: true,
          };
        }
      },
    })),
  ];
}

function view(job: import("../capabilities/pipeline/job-runner.ts").Job) {
  return {
    jobId: job.id,
    kind: job.kind,
    title: job.title,
    stage: job.stage,
    ...(job.placement ? { placementState: job.placement.state } : {}),
    failure: job.failure,
    attempts: job.attempts,
    recent: job.log.slice(-6),
    next:
      job.stage === "done"
        ? "Finished. Report the result."
        : job.placement?.state === "pending"
          ? "The operator must decide the placement in the Ticket."
          : job.placement?.state === "denied" ||
              job.placement?.state === "uncertain"
            ? "Report the placement state and wait for the operator."
            : job.stage === "failed"
              ? "Fix the cause in failure.advice, then call pipeline_advance."
              : "Call pipeline_advance later to continue.",
  };
}

async function run(
  name: PipelineToolName,
  args: Record<string, unknown>,
  providers: PipelineProviders,
  references?: SessionDownloadReferences,
  modelResultLimit?: number,
  publish?: ReturnType<ListingPublisher>,
  signal?: AbortSignal,
  turn?: InspectionTurn
): Promise<unknown> {
  switch (name) {
    case "download_add": {
      const submitted = await providers.downloads!.add({
        urls: stringArray(args.urls, "urls"),
        savePath: optionalString(args.savePath),
        category: optionalString(args.category),
        paused: args.paused === true,
        engine: optionalString(args.engine),
      });
      return {
        ...submitted,
        note: "Submitted, not finished. Poll download_list or download_status for progress.",
      };
    }
    case "download_list": {
      if (args.refresh === true) turn?.clear();
      const input: Parameters<DownloadProvider["list"]>[0] = {
        filter: filter(args.filter),
        category: optionalString(args.category),
        limit: integerOptional(args.limit),
        engine: optionalString(args.engine),
      };
      const provider = providers.downloads!;
      const page = references?.startList(input.engine);
      if (
        page &&
        (publish ||
          args.view !== undefined ||
          args.filter !== undefined ||
          args.offset !== undefined)
      ) {
        const query = inspectionQuery(args, DOWNLOAD_FILTERS);
        const load = async () => {
          const source = await inspectDownloads(provider, {
            engine: input.engine,
            category: input.category,
            filter: query.filter,
          });
          const value = downloadPage(
            source,
            query,
            page.issue,
            modelResultLimit
          );
          const complete = !source.unreachable?.length;
          if (!signal?.aborted)
            publish?.({ toolName: name, inspection: source });
          return {
            value,
            reusable: () => complete && !signal?.aborted && page.valid(),
          };
        };
        if (!turn) return (await load()).value;
        return turn.read(
          JSON.stringify([
            name,
            page.bindings,
            input.engine,
            input.category,
            query,
          ]),
          load
        );
      }
      const { downloads, unreachable } = provider.listWithProblems
        ? await provider.listWithProblems(input)
        : { downloads: await provider.list(input), unreachable: [] };
      return {
        downloads: page ? page.issue(downloads) : downloads,
        ...(unreachable.length ? { unreachable } : {}),
      };
    }
    case "download_status": {
      // Older session handles may still send the field name "hash".
      if ("ref" in args && "hash" in args) throw new DownloadReferenceError();
      const item = await references?.status(
        "ref" in args ? args.ref : args.hash
      );
      if (!item) throw new DownloadReferenceError();
      return item;
    }
    case "storage_space": {
      const files = pickFiles(providers, args.provider);
      const roots = files.inspectionRoots?.();
      if (!roots?.length) return { provider: files.service, unavailable: true };
      const volumes = await Promise.all(
        roots.map(async (root) => {
          try {
            return { name: root.name, ...(await root.space()) };
          } catch {
            return { name: root.name, unavailable: true };
          }
        })
      );
      return { provider: files.service, volumes };
    }
    case "files_largest": {
      const files = pickFiles(providers, args.provider);
      const listing = await files.list({
        path: requiredString(args.path, "path"),
        page: 1,
        perPage: 100,
        refresh: true,
      });
      return { provider: files.service, ...folderSummary(listing) };
    }
    case "files_list": {
      const files = pickFiles(providers, args.provider);
      const listing = await files.list({
        path: requiredString(args.path, "path"),
        page: integerOptional(args.page),
        perPage: integerOptional(args.perPage),
      });
      if (publish && !signal?.aborted) {
        const { entries, total } = listing;
        const source = {
          toolName: name,
          total,
          inspection: { rows: entries, anomalies: 0, checked: entries.length },
        } as const;
        publish(source);
        if (args.view !== "full") {
          return {
            view: "summary",
            total,
            directories: entries.filter((entry) => entry.isDirectory).length,
            files: entries.filter((entry) => !entry.isDirectory).length,
            coverage: listingCoverage(source, false),
          };
        }
      }
      const all = fileProviders(providers);
      return all.length > 1
        ? {
            provider: files.service,
            providers: all.map((provider) => provider.service),
            ...listing,
          }
        : listing;
    }
    case "files_mkdir": {
      const files = pickFiles(providers, args.provider);
      await files.mkdir(requiredString(args.path, "path"));
      return { provider: files.service, created: true };
    }
    case "files_copy":
    case "files_move": {
      const files = pickFiles(providers, args.provider);
      const result = await (name === "files_copy"
        ? files.copy(transfer(args))
        : files.move(transfer(args)));
      return {
        provider: files.service,
        ...result,
        note: result.taskIds?.length
          ? "Asynchronous. Verify with files_list."
          : "Completed. Verify with files_list.",
      };
    }
    case "files_rename": {
      const files = pickFiles(providers, args.provider);
      if (!files.rename)
        throw new Error(`${files.service} does not support renaming`);
      const dir = requiredString(args.dir, "dir");
      const entry = requiredString(args.name, "name");
      const newName = requiredString(args.newName, "newName");
      await files.rename({ dir, name: entry, newName });
      return {
        provider: files.service,
        renamed: true,
        dir,
        name: entry,
        newName,
      };
    }
    case "files_remove": {
      const files = pickFiles(providers, args.provider);
      if (!files.remove)
        throw new Error(`${files.service} does not support removal`);
      if (typeof args.recursive !== "boolean")
        throw new Error("recursive must be stated as true or false");
      const dir = requiredString(args.dir, "dir");
      const names = stringArray(args.names, "names");
      await files.remove({ dir, names, recursive: args.recursive });
      return {
        provider: files.service,
        removed: names.length,
        names,
        recursive: args.recursive,
        note: "Removal is irreversible. Confirm with files_list.",
      };
    }
    case "files_upload": {
      const files = pickFiles(providers, args.provider);
      if (!files.upload)
        throw new Error(`${files.service} does not support uploads`);
      const sourcePath = await resolveUploadSource(
        requiredString(args.sourcePath, "sourcePath"),
        providers.uploadRoots ?? []
      );
      const destinationDir = requiredString(
        args.destinationDir,
        "destinationDir"
      );
      const name = optionalString(args.name) ?? basename(sourcePath);
      await files.upload({ dir: destinationDir, name, sourcePath });
      return {
        provider: files.service,
        uploaded: true,
        path: joinPath(destinationDir, name),
        sourcePath,
      };
    }
    case "files_offline_download": {
      const files = pickFiles(providers, args.provider);
      if (!files.offlineDownload)
        throw new Error(`${files.service} does not support offline downloads`);
      return {
        provider: files.service,
        ...(await files.offlineDownload({
          urls: stringArray(args.urls, "urls"),
          destinationDir: requiredString(args.destinationDir, "destinationDir"),
          tool: optionalString(args.tool),
        })),
        note: "Asynchronous. Verify with files_list.",
      };
    }
    case "library_scan": {
      const provider = pickLibrary(providers, args.provider);
      await provider.scan();
      return {
        service: provider.service,
        requested: true,
        note: "Scan is asynchronous. Verify with the media search tool.",
      };
    }
    case "library_refresh_item": {
      const provider = pickLibrary(providers, args.provider);
      await provider.refreshItem({
        id: requiredString(args.id, "id"),
        replaceAllMetadata: args.replaceAllMetadata === true,
        replaceAllImages: args.replaceAllImages === true,
      });
      return { service: provider.service, requested: true };
    }
  }
}

function pickLibrary(
  providers: PipelineProviders,
  requested: unknown
): LibraryRefreshProvider {
  const list = providers.libraries ?? [];
  const wanted = optionalString(requested);
  const found = wanted
    ? list.find((provider) => provider.service === wanted)
    : list.length === 1
      ? list[0]
      : undefined;
  if (!found)
    throw new Error(
      wanted
        ? `${wanted} is not configured`
        : "provider is required when several media servers are configured"
    );
  return found;
}

function pickFiles(
  providers: PipelineProviders,
  requested: unknown
): FilesProvider {
  const list = fileProviders(providers);
  if (list.length === 0)
    throw new Error(
      "No storage backend is configured; add one with `thebe storage add`"
    );
  const wanted = optionalString(requested);
  if (wanted) {
    const found = list.find((provider) => provider.service === wanted);
    if (!found)
      throw new Error(
        `${wanted} is not configured; choose ${list.map((provider) => provider.service).join(", ")}`
      );
    return found;
  }
  if (list.length > 1)
    throw new Error(
      `provider is required when several file managers are configured: ${list.map((provider) => provider.service).join(", ")}`
    );
  return list[0]!;
}

function joinPath(dir: string, name: string): string {
  return `${dir.replace(/\/+$/, "")}/${name}`;
}

const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024;

/**
 * Resolve an upload source inside the workspace or outputs directory, so the model cannot
 * read an arbitrary host file into a remote share.
 */
async function resolveUploadSource(
  raw: string,
  roots: string[]
): Promise<string> {
  if (roots.length === 0)
    throw new Error("Upload is unavailable: no workspace or output directory");
  const realRoots = await Promise.all(
    roots.map(async (root) => {
      const absolute = resolve(root);
      return realpath(absolute).catch(() => absolute);
    })
  );
  const candidate = isAbsolute(raw)
    ? resolve(raw)
    : resolve(realRoots[0]!, raw);
  const real = await realpath(candidate).catch(() => undefined);
  if (!real) throw new Error(`Upload source not found: ${raw}`);
  if (!realRoots.some((root) => isInside(root, real)))
    throw new Error(
      "Upload source must be inside the workspace or outputs directory"
    );
  const info = await stat(real);
  if (!info.isFile()) throw new Error("Upload source must be a regular file");
  if (info.size > MAX_UPLOAD_BYTES)
    throw new Error("Upload source is larger than 1 GiB");
  return real;
}

function isInside(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}

function transfer(args: Record<string, unknown>) {
  return {
    sourceDir: requiredString(args.sourceDir, "sourceDir"),
    destinationDir: requiredString(args.destinationDir, "destinationDir"),
    names: stringArray(args.names, "names"),
  };
}

function filter(value: unknown) {
  return value === "downloading" ||
    value === "completed" ||
    value === "paused" ||
    value === "errored" ||
    value === "all"
    ? value
    : undefined;
}

function stringArray(value: unknown, name: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${name} must be a list`);
  const items = value.flatMap((item) =>
    typeof item === "string" && item.trim() ? [item.trim()] : []
  );
  if (items.length === 0) throw new Error(`${name} must not be empty`);
  return items.slice(0, 20);
}

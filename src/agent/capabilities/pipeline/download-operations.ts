import type {
  DownloadItem,
  DownloadProvider,
  DownloadWriteGuard,
} from "./interface.ts";
import { irreversibleReason } from "../../security/irreversible.ts";
import { hashParameters } from "../../security/audit-log.ts";
import {
  DownloadReferenceError,
  downloadDisplayName,
  redactTorrentIds,
  type SessionDownloadReferences,
} from "./download-references.ts";

const actions = {
  download_pause: "pause",
  download_resume: "resume",
  download_delete: "delete",
} as const;
type ControlName = keyof typeof actions;
export function isDownloadControl(name: string): name is ControlName {
  return Object.hasOwn(actions, name);
}

export class DownloadControlError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export function downloadOperation(
  name: ControlName,
  args: Record<string, unknown>
) {
  const action = actions[name];
  const { idempotencyKey } = args;
  if (
    idempotencyKey !== undefined &&
    (typeof idempotencyKey !== "string" ||
      !idempotencyKey.trim() ||
      idempotencyKey.length > 128)
  )
    throw new DownloadControlError(
      "invalid_args",
      "Use a non-empty idempotencyKey of up to 128 characters."
    );
  if (
    action === "delete"
      ? typeof args.deleteFiles !== "boolean"
      : "deleteFiles" in args
  )
    throw new DownloadControlError(
      "invalid_args",
      "State deleteFiles as true or false only for download_delete."
    );
  // Older session handles use hashes. All spellings accept issued references only.
  const fields = ["ref", "refs", "hashes"].filter((key) => key in args);
  const refs = "ref" in args ? [args.ref] : (args.refs ?? args.hashes);
  if (
    fields.length !== 1 ||
    !Array.isArray(refs) ||
    !refs.length ||
    refs.length > 20 ||
    !refs.every((value): value is string => typeof value === "string") ||
    Object.keys(args).some(
      (key) =>
        key !== fields[0] && key !== "deleteFiles" && key !== "idempotencyKey"
    )
  )
    throw new DownloadReferenceError();
  const deleteFiles =
    action === "delete" ? (args.deleteFiles as boolean) : undefined;
  const capability =
    action === "delete"
      ? deleteFiles
        ? "remove_with_files"
        : "remove"
      : action;
  return {
    name,
    action,
    capability,
    deleteFiles,
    idempotencyKey,
    refs: [...refs],
    irreversible: irreversibleReason({ name, args }),
  } as const;
}

export type DownloadOperation = ReturnType<typeof downloadOperation>;
type Task = NonNullable<
  Awaited<ReturnType<SessionDownloadReferences["status"]>>
>;

async function untilAbort<T>(
  signal: AbortSignal,
  run: () => Promise<T>
): Promise<T> {
  if (signal.aborted) throw new DownloadReferenceError("download_unavailable");
  return new Promise<T>((resolve, reject) => {
    const onAbort = () =>
      reject(new DownloadReferenceError("download_unavailable"));
    signal.addEventListener("abort", onAbort, { once: true });
    run()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}

export async function readDownloadOperation(
  refs: SessionDownloadReferences,
  operation: DownloadOperation,
  signal = AbortSignal.timeout(60_000)
) {
  const { name, action, capability, deleteFiles, irreversible } = operation;
  const items = await untilAbort(signal, () =>
    Promise.all(operation.refs.map((ref) => refs.readNative(ref)))
  );
  const nativeIds = new Set<string>();
  const targets = items.map((current) => {
    if (!current) throw new DownloadReferenceError();
    const { item, ref } = current;
    const target = refs.resolve(ref);
    if (!target || nativeIds.has(target.nativeId))
      throw new DownloadReferenceError();
    // aria2.forceRemove runs the operator's on-download-stop hook even for a queue-only request.
    if (
      action === "delete" &&
      !deleteFiles &&
      item.engine === "aria2" &&
      ((item.phase !== "completed" && item.phase !== "error") ||
        item.capabilities.includes("remove_with_files"))
    )
      throw new DownloadControlError(
        "download_unsupported",
        "Stopping this aria2 task can run a cleanup script and delete files. Leave it in the queue unless file deletion was explicitly requested."
      );
    if (
      !item.capabilities.includes(capability) ||
      (target.capabilities && !target.capabilities.includes(name))
    )
      throw new DownloadControlError(
        "download_unsupported",
        `This download does not offer ${capability}. Refresh with download_list.`
      );
    nativeIds.add(target.nativeId);
    return {
      ref,
      instanceId: redactTorrentIds(target.instanceId),
      engine: item.engine,
      name: downloadDisplayName(item, ref),
      phase: item.phase,
    };
  });
  const preview = { action, deleteFiles, irreversible, targets };
  const identity = items.map((current) => taskIdentity(current!.item));
  return {
    preview,
    ids: [...nativeIds],
    identity,
    fingerprint: hashParameters({ preview, identity }),
  };
}

function taskIdentity(item: DownloadItem) {
  // Two distinct paths or names can look identical after redaction.
  return hashParameters([
    item.engine,
    item.id,
    item.name,
    item.addedAt,
    item.contentPath,
    item.savePath,
    item.category,
  ]);
}

function verifiedChange(
  action: DownloadOperation["action"],
  item: Task | undefined
) {
  if (action === "delete") return item === undefined;
  if (!item) return false;
  if (item.phase === "completed" && item.engine === "qbittorrent")
    return action === "resume"
      ? item.badges.includes("seeding") && item.capabilities.includes("pause")
      : !item.badges.includes("seeding") &&
          item.capabilities.includes("resume");
  return action === "pause"
    ? item.phase === "paused"
    : item.phase === "downloading" || item.phase === "queued";
}

export const unknownDownloadResult = {
  status: "unknown",
  verified: false,
  message:
    "The write outcome is unknown. Do not retry. Check the current queue with download_list first.",
} as const;

export async function dispatchDownloadOperation(
  provider: DownloadProvider,
  refs: SessionDownloadReferences,
  operation: DownloadOperation,
  approvedFingerprint: string,
  options: { signal?: AbortSignal; expired?: () => boolean } = {}
) {
  const { action, deleteFiles } = operation;
  const deadline = AbortSignal.timeout(60_000);
  const signal = options.signal
    ? AbortSignal.any([options.signal, deadline])
    : deadline;
  const { fingerprint, ids, preview, identity } = await readDownloadOperation(
    refs,
    operation,
    signal
  );
  if (fingerprint !== approvedFingerprint)
    throw new DownloadControlError(
      "download_changed",
      "The approved download changed. Refresh with download_list."
    );
  const guard: DownloadWriteGuard = (items = []) => {
    if (signal.aborted)
      throw new DownloadReferenceError("download_unavailable");
    if (options.expired?.()) throw new DownloadReferenceError();
    for (const ref of operation.refs) {
      const binding = refs.resolve(ref);
      if (
        !binding ||
        (binding.capabilities && !binding.capabilities.includes(operation.name))
      )
        throw new DownloadReferenceError();
    }
    for (const item of items) {
      const index = ids.indexOf(item.id);
      const target = preview.targets[index];
      if (!target || target.engine !== item.engine || item.id !== item.hash)
        throw new DownloadReferenceError();
      if (
        item.phase !== target.phase ||
        !item.capabilities.includes(operation.capability) ||
        taskIdentity(item) !== identity[index]
      )
        throw new DownloadControlError(
          "download_changed",
          "The approved download changed. Refresh with download_list."
        );
    }
  };
  guard();
  const result = {
    action,
    deleteFiles,
    idempotencyKey:
      operation.idempotencyKey && redactTorrentIds(operation.idempotencyKey),
  };
  try {
    await untilAbort(signal, () =>
      action === "delete"
        ? provider.remove!(ids, deleteFiles!, guard)
        : provider[action]!(ids, guard)
    );
    const targets = await untilAbort(signal, () =>
      Promise.all(
        preview.targets.map(async (target) => {
          const item = await refs.status(target.ref);
          return {
            ...target,
            phase: item?.phase,
            badges: item?.badges,
            verified: verifiedChange(action, item),
          };
        })
      )
    );
    const queueVerified = targets.every((target) => target.verified);
    // A queue read cannot confirm that a downloader or the operator's cleanup script erased files.
    const verified = queueVerified && !deleteFiles;
    return {
      ...result,
      verified,
      queueVerified,
      targets,
      status: verified ? "verified" : "unverified",
      ...(deleteFiles
        ? {
            filesVerified: false,
            message:
              "Check disk separately. Queue removal cannot verify file deletion.",
          }
        : !verified
          ? {
              message:
                "The queue has not confirmed this change. Check download_status before another action.",
            }
          : {}),
    };
  } catch {
    return { ...result, ...unknownDownloadResult, refs: operation.refs };
  }
}

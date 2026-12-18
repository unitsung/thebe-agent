import type {
  DownloadTarget,
  SessionDownloadReferences,
} from "../pipeline/download-references.ts";
import { httpError } from "../types.ts";

export type PromptContext = { download: DownloadTarget };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function isPromptContext(value: unknown): value is PromptContext {
  if (
    !record(value) ||
    Object.keys(value).length !== 1 ||
    !record(value.download)
  )
    return false;
  const {
    engine,
    instanceId,
    connectionRevision,
    nativeId,
    errorCode,
    ...rest
  } = value.download;
  return (
    !Object.keys(rest).length &&
    typeof instanceId === "string" &&
    /^[\w-]{1,128}$/.test(instanceId) &&
    typeof connectionRevision === "string" &&
    /^[\w-]{1,128}$/.test(connectionRevision) &&
    typeof nativeId === "string" &&
    ((engine === "qbittorrent" &&
      /^(?:[\da-f]{40}|[\da-f]{64})$/i.test(nativeId)) ||
      (engine === "aria2" && /^[\da-f]{16}$/i.test(nativeId))) &&
    (errorCode === undefined ||
      errorCode === "no_progress" ||
      errorCode === "error" ||
      (engine === "qbittorrent" && errorCode === "missing_files") ||
      (engine === "aria2" &&
        typeof errorCode === "string" &&
        /^[0-9]{1,3}$/.test(errorCode)))
  );
}

export async function promptEvidence(
  context: PromptContext,
  refs?: SessionDownloadReferences
) {
  try {
    if (!refs) throw new Error();
    const {
      ref,
      engine,
      phase,
      badges,
      progress,
      downloadSpeedBytes,
      etaSeconds,
    } = await refs.selected(context.download);
    // The main Session has no general downloader access. Supply this one read without
    // interpolating arbitrary task names, tracker responses or paths into a user turn.
    if (
      !["queued", "downloading", "paused", "error", "completed"].includes(phase)
    )
      throw new Error();
    const status = {
      ref,
      engine,
      phase,
      badges: badges.filter((v) =>
        [
          "no_progress",
          "seeding",
          "retrying",
          "cancelling",
          "cancelled",
        ].includes(v)
      ),
      progress: Number.isFinite(progress) ? progress : undefined,
      downloadSpeedBytes: Number.isFinite(downloadSpeedBytes)
        ? downloadSpeedBytes
        : undefined,
      etaSeconds: Number.isFinite(etaSeconds) ? etaSeconds : undefined,
      errorCode: context.download.errorCode,
    };
    return (
      "Selected download (read-only, errorCode from App, reference valid only in this session): " +
      JSON.stringify(status)
    );
  } catch {
    throw httpError(
      409,
      "Core could not confirm this download. Refresh the task and check its service binding.",
      "download_unconfirmed"
    );
  }
}

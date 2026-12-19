import { ProviderError } from "../capabilities/containers.ts";
import {
  DOWNLOAD_BADGES,
  DOWNLOAD_PHASES,
  DOWNLOAD_ENGINES,
  ARIA2_INSPECTION_WINDOW,
  type DOWNLOAD_FILTERS,
  type DownloadItem,
  type DownloadInspectionWindow,
  type DownloadProvider,
} from "../capabilities/pipeline.ts";
import type { SessionDownloadReferences } from "../pipeline/download-references.ts";
import {
  evidenceText,
  inspectionPage,
  type Inspection,
  type InspectionQuery,
} from "./page.ts";

function priority(item: DownloadItem) {
  if (item.phase === "error") return 0;
  if (item.badges.includes("no_progress")) return 1;
  return 2;
}

export async function inspectDownloads(
  provider: DownloadProvider,
  input: {
    engine?: string;
    category?: string;
    filter?: (typeof DOWNLOAD_FILTERS)[number];
  }
): Promise<Inspection<DownloadItem>> {
  const { engine, category, filter } = input;
  let window: DownloadInspectionWindow = ARIA2_INSPECTION_WINDOW;
  const request = {
    inspection: true as const,
    engine,
    category,
    onInspectionWindow: (observed: DownloadInspectionWindow) => {
      window = observed;
    },
  };
  const result = provider.listWithProblems
    ? await provider.listWithProblems(request)
    : { downloads: await provider.list(request), unreachable: [] };
  if (
    !Array.isArray(result?.downloads) ||
    !Array.isArray(result.unreachable) ||
    result.unreachable.some((message) => typeof message !== "string") ||
    result.downloads.some(
      (item) =>
        typeof item?.id !== "string" ||
        !item.id.trim() ||
        !DOWNLOAD_ENGINES.includes(item.engine) ||
        (engine && engine !== item.engine) ||
        !DOWNLOAD_PHASES.includes(item.phase) ||
        !Array.isArray(item.badges) ||
        item.badges.some((badge) => !DOWNLOAD_BADGES.includes(badge))
    ) ||
    new Set(result.downloads.map((item) => `${item.engine}:${item.id}`))
      .size !== result.downloads.length
  )
    throw new ProviderError(
      "CONTRACT_DRIFT",
      "Invalid download inspection response"
    );
  const { downloads, unreachable } = result;
  const rows = downloads.filter((item) => {
    if (category && item.category !== category) return false;
    switch (filter) {
      case undefined:
      case "all":
        return true;
      case "anomalies":
        return priority(item) < 2;
      case "errored":
        return item.phase === "error";
      case "no_progress":
        return item.badges.includes("no_progress");
      default:
        return item.phase === filter;
    }
  });
  rows.sort(
    (a, b) =>
      priority(a) - priority(b) ||
      a.engine.localeCompare(b.engine) ||
      a.id.localeCompare(b.id)
  );
  const engines = engine ? [engine] : provider.service.split("+");
  const includesAria =
    engines.includes("aria2") &&
    !unreachable.some((problem) => problem.split(":")[0] === "aria2");
  return {
    rows,
    anomalies: rows.filter((item) => priority(item) < 2).length,
    checked: downloads.length,
    unreachable: unreachable.map(evidenceText),
    windows: includesAria ? [window] : [],
  };
}

export function downloadPage(
  source: Inspection<DownloadItem>,
  query: InspectionQuery,
  issue: ReturnType<SessionDownloadReferences["startList"]>["issue"],
  modelResultLimit?: number
) {
  return inspectionPage(
    "downloads",
    source,
    query,
    (rows) =>
      issue(rows).map((item) => ({
        ref: item.ref,
        engine: item.engine,
        name: evidenceText(item.name),
        state: item.state,
        phase: item.phase,
        progress: item.progress,
        badges: item.badges,
        capabilities: item.capabilities,
        message: item.message && evidenceText(item.message),
        ...(query.view === "full"
          ? {
              sizeBytes: item.sizeBytes,
              downloadSpeedBytes: item.downloadSpeedBytes,
              etaSeconds: item.etaSeconds,
            }
          : {}),
      })),
    modelResultLimit,
    {
      counts: {
        downloading: source.rows.filter((item) => item.phase === "downloading")
          .length,
        paused: source.rows.filter((item) => item.phase === "paused").length,
      },
    }
  );
}

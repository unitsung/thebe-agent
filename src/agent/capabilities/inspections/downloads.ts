import { ProviderError } from "../containers.ts";
import {
  DOWNLOAD_BADGES,
  DOWNLOAD_PHASES,
  DOWNLOAD_ENGINES,
  ARIA2_INSPECTION_WINDOW,
  type DOWNLOAD_FILTERS,
  type DownloadItem,
  type DownloadEngine,
  type DownloadInspectionWindow,
  type DownloadProvider,
} from "../pipeline/interface.ts";
import {
  downloadDisplayName,
  redactTorrentIds,
  type SessionDownloadReferences,
} from "../pipeline/download-references.ts";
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
): Promise<DownloadInspection> {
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
    observedEngines: DOWNLOAD_ENGINES.filter(
      (name) =>
        engines.includes(name) &&
        !unreachable.some((issue) => issue.split(":")[0] === name)
    ),
    anomalies: rows.filter((item) => priority(item) < 2).length,
    checked: downloads.length,
    unreachable: unreachable.map((message) =>
      evidenceText(redactTorrentIds(message))
    ),
    windows: includesAria ? [window] : [],
  };
}

type DownloadInspection = Inspection<DownloadItem> & {
  observedEngines: DownloadEngine[];
};

function downloadCounts(rows: readonly DownloadItem[]) {
  const counts = {
    queued: 0,
    downloading: 0,
    paused: 0,
    error: 0,
    completed: 0,
    noProgress: 0,
  };
  for (const row of rows) {
    counts[row.phase]++;
    if (row.badges.includes("no_progress")) counts.noProgress++;
  }
  return counts;
}

export async function downloadInspectionSummaries(provider: DownloadProvider) {
  const source = await inspectDownloads(provider, {});
  const unreachable = (source.unreachable ?? []).map(
    (message) =>
      DOWNLOAD_ENGINES.find((engine) => message.startsWith(engine + ":")) ??
      "unknown"
  );
  if (
    !source.observedEngines.length ||
    unreachable.includes("unknown") ||
    source.rows.some((item) => !source.observedEngines.includes(item.engine))
  ) {
    throw new ProviderError("CONTRACT_DRIFT", "Incomplete download inspection");
  }
  const summaries = source.observedEngines.map((engine) => {
    const rows = source.rows.filter((item) => item.engine === engine);
    const counts = downloadCounts(rows);
    const examples = (match: (item: DownloadItem) => boolean) =>
      rows
        .filter(
          (item) =>
            match(item) &&
            item.name &&
            item.name !== item.id &&
            item.name !== item.hash
        )
        .slice(0, 3)
        .map((item) => evidenceText(downloadDisplayName(item)));
    return {
      engine,
      total: rows.length,
      failed: counts.error,
      queued: counts.queued,
      completed: rows.filter(
        (row) => row.phase === "completed" && !row.badges.includes("cancelled")
      ).length,
      cancelled: rows.filter(
        (row) => row.phase === "completed" && row.badges.includes("cancelled")
      ).length,
      paused: counts.paused,
      downloading: counts.downloading,
      noProgress: counts.noProgress,
      failedNames: examples((row) => row.phase === "error"),
      pausedNames: examples((row) => row.phase === "paused"),
      noProgressNames: examples((row) => row.badges.includes("no_progress")),
    };
  });
  return { summaries, unreachable, windows: source.windows };
}

export function downloadPage(
  source: DownloadInspection,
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
      counts: downloadCounts(source.rows),
      byEngine: Object.fromEntries(
        source.observedEngines.map((engine) => [
          engine,
          downloadCounts(source.rows.filter((row) => row.engine === engine)),
        ])
      ),
    }
  );
}

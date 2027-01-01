import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { embeddedReference, readableSubtitle } from "../capabilities/media.ts";
import {
  RESOURCE_SEARCH_TOOL_NAME,
  type ReleaseSearchProvider,
} from "../capabilities/pipeline/interface.ts";
import type {
  CustomToolDefinition,
  RuntimeMediaJournal,
} from "../runtime/interface.ts";
import type { createPolicyEngine } from "../security/policy-engine.ts";
import { textResult } from "../tools/tool-args.ts";
import {
  mediaRef as ref,
  mediaTitle as titleQuery,
  mountedFile,
  resumeService,
  entry as resumeEntry,
} from "./media-resume-contract.ts";
import {
  movieState,
  progressTools,
  serviceProgress,
} from "./media-progress.ts";

const positive = z.int().positive();
const input = z.strictObject({
  intent: z.enum([
    "library",
    "missing",
    "sources",
    "progress",
    "resume",
    "repair",
    "receipt",
    "subtitles",
    "subtitle_receipt",
    "alternate",
  ]),
  query: titleQuery.max(128).optional(),
  provider: z
    .enum(["emby", "jellyfin", "indexer", ...resumeService.options])
    .optional(),
  channel: z
    .enum(["115", "quark", "uc", "guangya", "123", "tianyi", "magnet"])
    .optional(),
  type: z.enum(["movie", "tv"]).optional(),
  tmdbId: positive.optional(),
  season: positive.optional(),
  episode: positive.optional(),
  numbered: z.literal(true).optional(),
  scanCandidates: z.literal(true).optional(),
  sourceId: ref.optional(),
  videoWidth: positive.optional(),
  switchFrom: ref.optional(),
  anyVerified: z.literal(true).optional(),
  requireExternalSubtitles: z.literal(true).optional(),
  searchSubtitles: z.literal(true).optional(),
  compareTiming: z.literal(true).optional(),
  prepareSubtitle: z.literal(true).optional(),
  year: positive.optional(),
  jobId: ref.optional(),
  runId: ref.optional(),
  ref: ref.optional(),
  executionId: ref.optional(),
  path: mountedFile.optional(),
});

export const mediaCheckParameters = z.toJSONSchema(input, { io: "input" });
type Check = z.infer<typeof input>;
const libraries = { emby: "emby_search", jellyfin: "jellyfin_search" } as const;
const jellyfinMcp = "mcp__jellyfin__jellyfin_search";
const strmTasks = "mcp__openstrm__tasks_list";
const strmSearch = "mcp__openstrm__strm_search";
const episodePreview = "mcp__episodes__preview";
const episodeStatus = "mcp__episodes__status";
const movieStatus = "mcp__mediary__movie_status";
const movieIdentify = "mcp__mediary__identify";
const movieOrder = "mcp__mediary__movie_order";
const subtitleSearch = "mcp__mediary__subtitle_search";
const subtitlePreview = "mcp__episodes__subtitle_preview";
const subtitleStatus = "mcp__episodes__subtitle_status";
const sources = {
  mediary: "mcp__mediary__search",
  cue: "mcp__cue__search",
  indexer: RESOURCE_SEARCH_TOOL_NAME,
} as const;
const tracked = "mcp__mediary__library";
const inspectSources = "mcp__mediary__inspect_sources";
const progress = {
  jobId: ["pipeline", "pipeline_status"],
  runId: ["mediary", "mcp__mediary__evidence"],
  ref: ["cue", "mcp__cue__status"],
} as const;
export const mediaReads = [
  ...progressTools,
  ...Object.values(libraries),
  "emby_item",
  episodePreview,
  episodeStatus,
  movieStatus,
  movieIdentify,
  subtitleSearch,
  subtitlePreview,
  subtitleStatus,
  jellyfinMcp,
  strmTasks,
  strmSearch,
  ...Object.values(sources),
  inspectSources,
  tracked,
  ...Object.values(progress).map(([, name]) => name),
];

type Read = (tool: string, args: Record<string, unknown>) => Promise<unknown>;
const label = z
  .string()
  .max(512)
  .refine((s) => !/(?:https?:|magnet:|\p{Cc})/iu.test(s));
const n = z.int().nonnegative();
const title = z.object({
  title: label,
  year: n.nullish(),
  type: label.nullish(),
});
const catalog = z.object({ items: z.array(title), total: n.optional() });
const identifiedPage = catalog.extend({
  items: z
    .array(
      title.extend({
        id: ref,
        providerIds: z
          .object({ Tmdb: z.string().optional(), tmdb: z.string().optional() })
          .optional(),
      })
    )
    .max(5),
});
const subtitle = z
  .object({
    index: n.optional(),
    language: label.optional(),
    format: label.optional(),
    external: z.boolean().optional(),
  })
  .transform((track) => {
    if (/^(zh|chi|zho)$/i.test(track.language ?? ""))
      return { ...track, chineseScript: "unspecified" };
    return track;
  });
const episodeReport = z.object({
  season: positive,
  episode: positive,
  listed: z.boolean(),
  partial: z.boolean(),
  numberingGaps: z.array(positive).max(50),
  versionCount: n,
  versions: z
    .array(
      z.object({
        itemId: ref,
        sourceId: ref.optional().catch(undefined),
        stream: z
          .enum([
            "header_verified",
            "timeout",
            "not_found",
            "unauthorized",
            "redirect",
            "no_range",
            "unavailable",
            "invalid_range",
            "size_mismatch",
            "unknown_header",
          ])
          .optional(),
        width: positive.optional().catch(undefined),
        height: positive.optional().catch(undefined),
        container: label.optional(),
        subtitles: z.array(subtitle),
      })
    )
    .max(10),
  playback: z.literal("unverified"),
});

const approval = z.object({
  alternate: z.literal(true).optional(),
  status: z.literal("approval_required"),
  target: label,
  season: positive,
  episode: positive,
  selection: z.string().regex(/^[a-f0-9]{32}$/),
  provider: label,
  route: z.enum(["cdn", "openlist", "pending"]),
  cues: positive.nullable(),
  refresh: z.literal("season_only"),
  crossDriveCopy: z.literal(false),
});
const repair = z.discriminatedUnion("action", [
  approval.extend({
    action: z.enum(["publish", "save_pair_and_publish"]),
    files: z.tuple([label, label]),
    bytes: z.tuple([positive, positive]),
  }),
  approval.extend({
    action: z.literal("save_video_and_publish"),
    numbered: z.literal(true).optional(),
    year: z.int().min(1900).max(2099).optional(),
    existingVersions: positive.max(9).optional(),
    existingItemId: ref.optional(),
    files: z.tuple([label]),
    bytes: z.tuple([positive]),
    subtitle: z.literal("unverified"),
    directory: label,
    count: positive.max(99),
    route: z.literal("pending"),
    cues: z.null(),
  }),
]);

export const episodeLookupFailure = z.object({
  error: z.enum([
    "outside_scope",
    "ambiguous_series",
    "ambiguous_season_folder",
    "season_folder_mismatch",
    "identity_mismatch",
    "need_unique_episode_nfo",
    "season_not_writable",
    "partial_season",
    "target_changed",
    "wrong_episode",
    "local_entry_exists",
    "partial_or_ambiguous_pair",
    "need_source",
    "sample_expired",
    "sample_changed",
    "partial_search",
    "search_unavailable",
    "unconfirmed_existing_video",
    "no_sibling_subtitle",
    "no_subtitle_receipt",
    "reconcile_subtitle",
    "export_changed",
    "different_exports",
    "need_duration",
    "need_video",
    "need_publication",
    "not_indexed",
    "already_subtitled",
    "incomplete_tracks",
    "invalid_subtitle",
    "timing_mismatch",
    "subtitle_timeout",
    "subtitle_unavailable",
  ]),
});

function publishedCard(
  response: unknown,
  title: string,
  season: number,
  episode: number,
  results: Record<string, unknown>
) {
  const ready = z
    .object({
      status: z.literal("source_ready"),
      route: z.enum(["cdn", "openlist"]),
      cues: positive.nullable(),
      subtitle: z.literal("unverified").optional(),
      index: z.literal("pending"),
      playback: z.literal("unverified"),
      libraryCard: z.object({
        provider: z.literal("openlist"),
        kind: z.literal("episode"),
        item_id: z.string().regex(/^[a-f0-9]{20}(?:\.[a-f0-9]{20}){1,5}$/),
        episode: z.object({
          series: z.literal(title),
          season: z.literal(season),
          number: z.literal(episode),
        }),
      }),
    })
    .refine(
      (value) => (value.cues === null) === (value.subtitle === "unverified")
    )
    .safeParse(response);
  if (ready.success) {
    const { libraryCard, ...evidence } = ready.data;
    results.repair = {
      ...evidence,
      canOpenWith: "thebe_openlist",
      requiresEmbyIndex: false,
    };
    results.libraryCard = libraryCard;
    return "source_ready";
  }
}

const receiptState = z.object({
  resolvedSeriesId: ref.optional(),
  selection: z.never().optional(),
  action: z.never().optional(),
  status: z.enum([
    "not_listed",
    "existing",
    "claimed",
    "transferring",
    "publishing",
    "reconcile",
    "indexed",
    "source_ready",
  ]),
  checkAfterSeconds: positive.max(6).optional(),
});
const indexedReceipt = z
  .object({
    route: z.enum(["cdn", "openlist"]),
    cues: positive.nullable(),
    playback: z.literal("unverified"),
    sourceId: ref,
    versions: z.never().optional(),
    pairedSubtitle: z
      .discriminatedUnion("status", [
        z.object({ status: z.literal("indexed"), index: n }),
        z.object({ status: z.literal("unconfirmed") }),
      ])
      .optional(),
  })
  .refine((v) => (v.cues === null) === (v.pairedSubtitle === undefined));

async function readReceipt(
  call: Read,
  seriesId: string,
  args: { title: string; season: number; episode: number },
  results: Record<string, unknown>,
  signal?: AbortSignal,
  waitForSubtitleTarget = false
) {
  const read = async () => {
    signal?.throwIfAborted();
    const raw = await call(episodeStatus, args);
    const state = receiptState.parse(raw);
    if (
      state.resolvedSeriesId !== undefined &&
      state.resolvedSeriesId !== seriesId
    )
      throw new Error("Episode target changed");
    return { raw, state };
  };
  const indexCheckAt = Date.now() + 18000;
  let response = await read();
  const first = response.state;
  // Only a live writer can request one more read. No preview or new plan on a lost reply.
  if (
    first.checkAfterSeconds &&
    ["claimed", "transferring", "publishing"].includes(first.status)
  ) {
    await delay(first.checkAfterSeconds * 1000, undefined, { signal });
    response = await read();
    if (response.state.resolvedSeriesId !== first.resolvedSeriesId)
      return "incomplete";
  }
  // A direct OpenList card is playable before Emby has a physical target
  // for subtitles. Give the requested installation one bounded index wait.
  if (waitForSubtitleTarget && response.state.status === "source_ready") {
    if (!publishedCard(response.raw, args.title, args.season, args.episode, {}))
      return "incomplete";
    const remaining = indexCheckAt - Date.now();
    if (remaining > 0) await delay(remaining, undefined, { signal });
    response = await read();
    if (response.state.resolvedSeriesId !== first.resolvedSeriesId)
      return "incomplete";
    if (response.state.status === "source_ready")
      results.subtitleRepair = { status: "awaiting_index" };
  }
  const { raw, state } = response;
  if (state.resolvedSeriesId) results.targetResolution = "verified_automatic";
  if (state.status === "source_ready")
    return (
      publishedCard(raw, args.title, args.season, args.episode, results) ??
      "incomplete"
    );
  if (state.status === "not_listed" || state.status === "existing") {
    results.repair = { status: "no_receipt", submission: "unconfirmed" };
    results.episode = {
      season: args.season,
      episode: args.episode,
      listed: state.status === "existing",
      playback: "unverified",
    };
    return "no_receipt";
  }
  if (state.status === "indexed") {
    const receipt = indexedReceipt.parse(raw);
    return receipt;
  }
  results.repair = { status: state.status };
  return "review_repair";
}

const sharePage = z.object({
  status: z.enum(["more_candidates", "no_exact_pair_in_sample"]),
  offset: n.max(18).optional(),
  coverage: z.object({
    sampleSize: n.max(20),
    attempted: n.max(20),
    incomplete: n.max(20),
    hasMore: z.boolean(),
  }),
});

type PreviewOptions = {
  existing?: { id: string; count: number };
  numbered?: { year?: number };
  scanCandidates?: boolean;
  signal?: AbortSignal;
};

async function readPreview(
  call: Read,
  target: { title: string; season: number; episode: number; seriesId: string },
  { existing, numbered, scanCandidates, signal }: PreviewOptions
) {
  const { seriesId, ...episode } = target;
  const args = {
    ...episode,
    ...(existing ? { alternate: true } : {}),
    ...(numbered ? { numbered: true } : {}),
  };
  let previous: z.infer<typeof sharePage>["coverage"] | undefined;
  let automatic = false;
  for (;;) {
    signal?.throwIfAborted();
    const response = await call(
      episodePreview,
      previous ? { ...args, offset: previous.attempted } : args
    );
    signal?.throwIfAborted();
    if (episodeLookupFailure.safeParse(response).success) return response;
    const { resolvedSeriesId, status } = z
      .object({
        resolvedSeriesId: ref.optional(),
        status: z.string(),
      })
      .parse(response);
    if (
      (resolvedSeriesId !== undefined && resolvedSeriesId !== seriesId) ||
      (previous && automatic !== (resolvedSeriesId !== undefined))
    )
      throw new Error("Episode target changed");
    if (status !== "more_candidates" && status !== "no_exact_pair_in_sample")
      return response;
    const { coverage, offset } = sharePage.parse(response);
    const { attempted, sampleSize, incomplete, hasMore } = coverage;
    const cursor = previous?.attempted ?? 0;
    const unread = incomplete - (previous?.incomplete ?? 0);
    if (
      attempted > sampleSize ||
      hasMore !== attempted < sampleSize ||
      hasMore !== (status === "more_candidates") ||
      (hasMore
        ? !offset || offset % 2 !== 0 || offset !== attempted
        : offset !== undefined) ||
      (previous && sampleSize !== previous.sampleSize) ||
      (scanCandidates && attempted !== Math.min(cursor + 2, sampleSize)) ||
      unread < 0 ||
      unread > attempted - cursor
    )
      throw new Error("Invalid episode search coverage");
    if (!scanCandidates || !hasMore) return response;
    previous = coverage;
    automatic = resolvedSeriesId !== undefined;
  }
}

async function checkPublication(
  intent: "library" | "repair" | "alternate",
  seriesId: string,
  title: string,
  season: number,
  episode: number,
  available: ReadonlySet<string>,
  call: Read,
  results: Record<string, unknown>,
  options: PreviewOptions = {}
) {
  if (!available.has(episodeStatus))
    return intent === "library" ? "episode_not_listed" : "repair_unavailable";
  if (
    intent !== "library" &&
    (!available.has(episodePreview) || !available.has("mcp__episodes__apply"))
  )
    return "repair_unavailable";
  const { existing, numbered } = options;
  const response =
    intent === "library"
      ? await call(episodeStatus, { title, season, episode })
      : await readPreview(call, { title, season, episode, seriesId }, options);
  const failure = episodeLookupFailure.safeParse(response);
  if (failure.success) {
    if (failure.data.error === "outside_scope" && intent === "library")
      return "episode_not_listed";
    results.repair = { reason: failure.data.error };
    if (failure.data.error === "outside_scope")
      return intent === "alternate"
        ? "alternate_unavailable"
        : "repair_unavailable";
    return "review_repair";
  }
  const resolved = z
    .object({ resolvedSeriesId: ref.optional() })
    .parse(response);
  if (resolved.resolvedSeriesId !== undefined) {
    if (resolved.resolvedSeriesId !== seriesId) return "incomplete";
    results.targetResolution = "verified_automatic";
  }
  const card = publishedCard(response, title, season, episode, results);
  if (card) return card;
  if (
    intent === "library" &&
    z.object({ status: z.literal("not_listed") }).safeParse(response).success
  )
    return "episode_not_listed";
  const page = sharePage.safeParse(response);
  if (page.success) {
    if (intent === "library") return "incomplete";
    results.repair = page.data;
    return "review_repair";
  }
  const pending = z
    .object({
      status: z.enum([
        "existing",
        "claimed",
        "transferring",
        "publishing",
        "refreshing",
        "refresh_unconfirmed",
        "reconcile",
        "indexed",
      ]),
      offset: z.never().optional(),
      coverage: z.never().optional(),
      phase: ref.optional(),
      reason: ref.optional(),
      sourceId: ref.optional(),
    })
    .safeParse(response);
  if (pending.success) {
    results.repair = pending.data;
    return "review_repair";
  }
  // A status read cannot authorize or surface a new transfer plan.
  if (intent === "library") return "incomplete";
  const plan = repair.parse(response);
  if (
    Boolean(plan.alternate) !== Boolean(existing) ||
    (existing &&
      (plan.action !== "save_video_and_publish" ||
        plan.existingItemId !== existing.id ||
        plan.existingVersions !== existing.count)) ||
    plan.target !== title ||
    plan.season !== season ||
    plan.episode !== episode
  )
    return "incomplete";
  if (numbered) {
    if (
      plan.action !== "save_video_and_publish" ||
      !plan.numbered ||
      !plan.year ||
      (numbered.year && plan.year !== numbered.year) ||
      !resolved.resolvedSeriesId ||
      plan.existingItemId ||
      plan.existingVersions ||
      season !== 1 ||
      plan.count < 2 ||
      episode > plan.count ||
      plan.bytes[0] <= 4096
    )
      return "incomplete";
    const directory = plan.directory.replace(
      /^(?:[0-9]{1,5}\.)?[A-Za-z]{1,4}丨/u,
      ""
    );
    const match =
      /^[A-Za-z0-9_-]{1,40}\.(?:720|1080|2160)[Pp]\.([0-9]{2})\.mkv$/u.exec(
        plan.files[0]
      );
    if (
      directory !== title + "（" + plan.year + "）1-" + plan.count + "全集" ||
      !match ||
      Number(match[1]) !== episode
    )
      return "incomplete";
    results.repair = plan;
    return "approval_required";
  }
  if (plan.action === "save_video_and_publish") {
    const release = plan.directory.slice(title.length);
    const [video] = plan.files;
    if (
      plan.numbered ||
      plan.year ||
      season !== 1 ||
      episode > plan.count ||
      !plan.directory.startsWith(title) ||
      !/^(19|20)\d{2}全\d{1,2}集$/u.test(release) ||
      release.slice(4) !== "全" + plan.count + "集" ||
      !video.startsWith(String(episode).padStart(2, "0") + ".") ||
      !/^\d{2}\.[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.mp4$/u.test(video)
    )
      return "incomplete";
    results.repair = plan;
    return "approval_required";
  }
  const [video, subtitle] = plan.files;
  const tag =
    "S" +
    String(season).padStart(2, "0") +
    "E" +
    String(episode).padStart(2, "0");
  if (
    !video.endsWith(".mkv") ||
    subtitle !== video.slice(0, -4) + ".srt" ||
    /[/\\?#%]/.test(video) ||
    !video
      .toUpperCase()
      .split(/[^A-Z0-9]/)
      .includes(tag)
  )
    return "incomplete";
  results.repair = plan;
  return "approval_required";
}

function subtitleEvidence(
  version: z.infer<typeof episodeReport>["versions"][number]
) {
  return {
    sourceId: version.sourceId,
    listedTracks: version.subtitles.length,
    burnedIn: "unverified",
    scope: "this_source_only",
  };
}

function subtitleTime(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const clock = [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
  return clock + "." + String(ms % 1000).padStart(3, "0");
}

const sidecarReport = z.object({
  sourceId: ref,
  externalTracks: n,
  unchecked: n,
  groups: z
    .array(
      z
        .object({
          indexes: z.array(n).min(1).max(12),
          cues: positive,
          untimedBlocks: n,
          hanCues: n,
          firstMs: n,
          lastMs: positive,
          durationCheck: z.enum(["within", "overrun", "unknown"]),
          embeddedTiming: z
            .object({
              index: n,
              comparedCues: positive.max(20000),
              maxStartDeltaMs: n,
              maxEndDeltaMs: n,
            })
            .optional(),
        })
        .refine((g) => g.hanCues <= g.cues && g.firstMs < g.lastMs)
    )
    .max(12),
});

function checkedSidecars(
  raw: unknown,
  selected: z.infer<typeof episodeReport>["versions"][number],
  compareTiming = false
) {
  const { sidecars } = z.object({ sidecars: sidecarReport }).parse(raw);
  const external = selected.subtitles.filter((t) => t.external);
  const checked = sidecars.groups.flatMap((g) => g.indexes);
  const compared = sidecars.groups.filter((g) => g.embeddedTiming);
  const reference = compareTiming
    ? embeddedReference(selected.subtitles)
    : undefined;
  if (
    sidecars.sourceId !== selected.sourceId ||
    compared.some(
      (g) =>
        !compareTiming ||
        g.untimedBlocks ||
        g.cues !== g.embeddedTiming?.comparedCues ||
        g.embeddedTiming.index !== reference
    ) ||
    external.length !== sidecars.externalTracks ||
    checked.length + sidecars.unchecked !== external.length ||
    checked.length > 12 ||
    new Set(checked).size !== checked.length ||
    checked.some((i) => external.filter((t) => t.index === i).length !== 1)
  )
    return;
  return sidecars;
}

async function chooseSubtitledVersion(
  q: Check,
  seriesId: string,
  data: z.infer<typeof episodeReport>,
  call: Read,
  signal?: AbortSignal
) {
  if (q.switchFrom && !data.versions.some((v) => v.sourceId === q.switchFrom))
    return "review_existing";
  const candidates = data.versions.filter(
    (v) =>
      v.sourceId !== q.switchFrom &&
      (!q.sourceId || v.sourceId === q.sourceId) &&
      (!q.videoWidth || q.videoWidth === v.width)
  );
  if (!candidates.length && !q.switchFrom) return "review_existing";
  const eligible = candidates.filter((v) => v.stream === "header_verified");
  if (!eligible.length)
    return q.switchFrom ? "no_other_verified_version" : "stream_unconfirmed";
  const issues = new Set<string>();
  for (const selected of eligible) {
    if (selected.subtitles.some((t) => t.external === undefined))
      issues.add("unknown_track_type");
    if (!selected.subtitles.some((t) => t.external)) continue;
    signal?.throwIfAborted();
    const detail = await call("emby_item", {
      id: seriesId,
      season: q.season,
      episode: q.episode,
      sourceId: selected.sourceId,
      verifySubtitles: true,
    });
    const current = episodeReport.parse(detail);
    // Recheck identity across reads. Emby can merge sources or replace a file in place.
    const matches = current.versions.filter(
      (v) => v.sourceId === selected.sourceId
    );
    const [target] = matches;
    if (
      current.partial ||
      !current.listed ||
      current.season !== q.season ||
      current.episode !== q.episode ||
      current.versionCount !== current.versions.length ||
      matches.length !== 1 ||
      !target ||
      target.itemId !== selected.itemId ||
      target.width !== selected.width ||
      !isDeepStrictEqual(target.subtitles, selected.subtitles)
    )
      return "review_existing";
    const sidecars = checkedSidecars(detail, selected);
    if (!sidecars) return "incomplete";
    if (sidecars.unchecked) issues.add("unchecked_track");
    for (const group of sidecars.groups) {
      if (group.durationCheck !== "within") {
        issues.add(
          group.durationCheck === "unknown" ? "unknown_duration" : "overrun"
        );
        continue;
      }
      if (group.untimedBlocks) {
        issues.add("untimed_blocks");
        continue;
      }
      const tracks = selected.subtitles.filter(
        (t) =>
          t.external && t.index !== undefined && group.indexes.includes(t.index)
      );
      if (!tracks.every((t) => readableSubtitle(t, selected.subtitles)))
        return "incomplete";
      return {
        ...subtitleEvidence(selected),
        verifiedExternal: {
          indexes: group.indexes,
          cues: group.cues,
          firstTime: subtitleTime(group.firstMs),
          lastTime: subtitleTime(group.lastMs),
          durationCheck: group.durationCheck,
        },
        textLanguage: "unverified",
        sync: "unverified",
        translation: "unverified",
      };
    }
  }
  return issues.size ? { issues: [...issues] } : "no_external_subtitles";
}

async function findSubtitles(
  series: z.infer<typeof identifiedPage>["items"][number],
  season: number,
  episode: number,
  available: ReadonlySet<string>,
  call: Read,
  results: Record<string, unknown>
) {
  const id = series.providerIds?.Tmdb ?? series.providerIds?.tmdb;
  if (!available.has(subtitleSearch) || !id || !/^[1-9]\d{0,9}$/.test(id)) {
    results.subtitleSearch = {
      status: !id ? "missing_identity" : "unavailable",
    };
    return;
  }
  const answer = await call(subtitleSearch, {
    query: series.title,
    type: "tv",
    tmdbId: Number(id),
    season,
    episode,
  });
  const found = z
    .object({
      count: n,
      partial: z.boolean(),
      items: z.array(z.object({ language: label.nullish() })).max(12),
    })
    .parse(answer);
  if (found.items.length !== Math.min(found.count, 12))
    throw new Error("Invalid candidate count");
  results.subtitleSearch = {
    status: found.partial ? "partial" : found.count ? "candidates" : "empty",
    candidates: found.count,
    sampleLanguages: [
      ...new Set(found.items.flatMap((v) => (v.language ? [v.language] : []))),
    ],
    versionMatch: "unverified",
  };
}

const subtitlePlan = z.object({
  status: z.literal("approval_required"),
  seriesId: ref,
  sourceId: ref,
  selection: z.string().regex(/^[a-f0-9]{32}$/),
  width: positive,
  exports: positive.max(20),
  cues: positive.min(20),
  durationMs: positive,
  firstMs: n,
  lastMs: positive,
});

async function prepareSubtitle(
  series: { id: string; title: string },
  episode: z.infer<typeof episodeReport>,
  selected: z.infer<typeof episodeReport>["versions"][number],
  available: ReadonlySet<string>,
  call: Read,
  results: Record<string, unknown>
) {
  if (selected.subtitles.length) return "already_subtitled";
  if (
    !available.has(subtitlePreview) ||
    !available.has("mcp__episodes__subtitle_apply") ||
    !available.has(subtitleStatus)
  )
    return "repair_unavailable";
  const target = {
    title: series.title,
    season: episode.season,
    episode: episode.episode,
    sourceId: selected.sourceId,
  };
  const raw = await call(subtitlePreview, target);
  const failure = episodeLookupFailure.safeParse(raw);
  if (failure.success) {
    results.subtitleRepair = failure.data;
    return "review_repair";
  }
  const saved = z
    .object({
      sourceId: z.literal(selected.sourceId),
      status: z.enum(["subtitle_saved", "subtitle_indexed"]),
      cues: positive,
      sync: z.literal("unverified"),
    })
    .safeParse(raw);
  if (saved.success) {
    results.subtitleRepair = saved.data;
    return saved.data.status;
  }
  const plan = subtitlePlan.parse(raw);
  if (
    plan.seriesId !== series.id ||
    plan.sourceId !== selected.sourceId ||
    plan.width !== selected.width ||
    plan.firstMs >= plan.lastMs ||
    plan.lastMs > plan.durationMs ||
    plan.lastMs < plan.durationMs * 0.9
  )
    return "incomplete";
  results.subtitleRepair = {
    apply: {
      ...target,
      width: plan.width,
      cues: plan.cues,
      selection: plan.selection,
    },
    exports: plan.exports,
    distinctSrtExports: 1,
    source: "same_episode_other_versions",
    languageLabel: "zh",
    format: "srt",
    sync: "unverified",
    translation: "unverified",
    firstTime: subtitleTime(plan.firstMs),
    lastTime: subtitleTime(plan.lastMs),
    duration: subtitleTime(plan.durationMs),
    overwrite: false,
  };
  return "approval_required";
}

async function verifySubtitleReceipt(
  q: Check,
  series: { id: string; title: string },
  version: z.infer<typeof episodeReport>["versions"][number],
  sidecars: z.infer<typeof sidecarReport>,
  call: Read,
  results: Record<string, unknown>
) {
  const raw = await call(subtitleStatus, {
    title: series.title,
    season: q.season,
    episode: q.episode,
    sourceId: q.sourceId,
  });
  const failure = episodeLookupFailure.safeParse(raw);
  if (failure.success) {
    results.subtitleRepair = failure.data;
    return "review_repair";
  }
  const proof = z
    .object({
      status: z.enum(["subtitle_indexed", "subtitle_saved"]),
      sourceId: ref,
      seriesId: ref,
      itemId: ref,
      index: n.optional(),
      cues: positive,
      sync: z.literal("unverified"),
    })
    .parse(raw);
  if (
    proof.seriesId !== series.id ||
    proof.itemId !== version.itemId ||
    proof.sourceId !== version.sourceId
  )
    return "review_repair";
  if (proof.status === "subtitle_saved") {
    results.subtitleRepair = proof;
    return proof.status;
  }
  const track = proof.index;
  if (
    track === undefined ||
    !sidecars.groups.some(
      (g) =>
        g.indexes.includes(track) &&
        g.cues === proof.cues &&
        g.untimedBlocks === 0 &&
        g.durationCheck === "within"
    )
  )
    return "review_repair";
  results.subtitleRepair = proof;
  return "episode_found";
}

async function checkEpisode(
  q: Check,
  available: ReadonlySet<string>,
  call: Read,
  results: Record<string, unknown>,
  signal?: AbortSignal
) {
  if (
    (q.intent === "receipt" && q.provider) ||
    (q.intent !== "library" &&
      q.intent !== "subtitles" &&
      q.intent !== "subtitle_receipt" &&
      q.intent !== "receipt" &&
      q.intent !== "repair" &&
      q.intent !== "alternate") ||
    !q.season ||
    !q.episode ||
    q.type === "movie" ||
    q.jobId ||
    q.runId ||
    q.ref
  )
    return "invalid_request";
  if (!q.query) return "need_title";
  if (q.intent === "subtitle_receipt" && !available.has(subtitleStatus))
    return "repair_unavailable";
  if (
    (q.provider && q.provider !== "emby") ||
    !available.has("emby_search") ||
    !available.has("emby_item")
  )
    return "unavailable";
  const page = identifiedPage.parse(
    await call("emby_search", {
      query: q.query,
      itemTypes: ["Series"],
      limit: 5,
      ...(q.year ? { year: q.year } : {}),
    })
  );
  results.emby = page.items.map(({ title, year, type }) => ({
    title,
    year,
    type,
  }));
  if (
    page.total === undefined
      ? page.items.length === 5
      : page.total !== page.items.length
  )
    return "partial";
  if (!page.items.length) return "empty";
  const exact = page.items.filter(
    (item) =>
      item.type === "Series" &&
      item.title.trim().toLowerCase() === q.query!.toLowerCase() &&
      (!q.year || item.year === q.year) &&
      (!q.tmdbId ||
        (item.providerIds?.Tmdb ?? item.providerIds?.tmdb) === String(q.tmdbId))
  );
  const series = exact[0];
  if (
    !series ||
    exact.length !== 1 ||
    (q.intent !== "library" && page.items.length !== 1)
  )
    return "review_existing";

  let receipt: z.infer<typeof indexedReceipt> | undefined;
  if (q.intent === "receipt") {
    if (!available.has(episodeStatus)) return "repair_unavailable";
    const result = await readReceipt(
      call,
      series.id,
      { title: series.title, season: q.season, episode: q.episode },
      results,
      signal,
      q.prepareSubtitle
    );
    if (typeof result === "string") return result;
    receipt = result;
  }

  const raw = await call("emby_item", {
    id: series.id,
    season: q.season,
    episode: q.episode,
    verifyStream: true,
    ...(q.intent === "subtitles" || q.intent === "subtitle_receipt"
      ? {
          verifySubtitles: true,
          ...(q.compareTiming ? { compareTiming: true } : {}),
          ...(q.sourceId ? { sourceId: q.sourceId } : {}),
        }
      : {}),
  });
  const data = episodeReport.parse(raw);
  if (data.season !== q.season || data.episode !== q.episode)
    return "incomplete";
  results.episode = data;
  if (data.partial || data.versions.length !== data.versionCount)
    return "partial";
  if (!data.listed) {
    if (
      data.versionCount ||
      q.intent === "receipt" ||
      q.intent === "subtitle_receipt"
    )
      return "incomplete";
    if (q.requireExternalSubtitles) return "episode_not_listed";
    if (q.sourceId || q.switchFrom || q.videoWidth) return "review_existing";
    if (q.intent === "subtitles") {
      if (q.searchSubtitles)
        await findSubtitles(
          series,
          q.season,
          q.episode,
          available,
          call,
          results
        );
      return "episode_not_listed";
    }
    if (q.intent === "alternate") return "need_existing_episode";
    if (q.intent === "library" && q.provider === "emby")
      return "episode_not_listed";
    return checkPublication(
      q.intent,
      series.id,
      series.title,
      q.season,
      q.episode,
      available,
      call,
      results,
      {
        numbered: q.numbered ? { year: series.year ?? undefined } : undefined,
        scanCandidates: q.scanCandidates,
        signal,
      }
    );
  }
  const first = data.versions[0];
  if (
    !first ||
    first.itemId === series.id ||
    data.versions.some((v) => v.itemId !== first.itemId)
  )
    return "review_existing";
  const card = {
    provider: "emby",
    kind: "episode",
    item_id: first.itemId,
    episode: {
      series: series.title,
      season: data.season,
      number: data.episode,
    },
  };
  const ids = data.versions.map((version) => version.sourceId);
  if (!ids.every(Boolean) || new Set(ids).size !== ids.length)
    return "review_existing";
  const readable = data.versions.filter(
    (version) => version.stream === "header_verified"
  );
  if (q.requireExternalSubtitles) {
    const choice = await chooseSubtitledVersion(
      q,
      series.id,
      data,
      call,
      signal
    );
    if (typeof choice === "string") return choice;
    if ("issues" in choice) {
      results.subtitleSelectionIssues = choice.issues;
      return "subtitle_unconfirmed";
    }
    results.verification = "video_header_only";
    results.selectedSubtitles = choice;
    results.libraryCard = { ...card, source_id: choice.sourceId };
    return "episode_found";
  }
  if (
    q.intent === "library" &&
    (q.sourceId || q.videoWidth || q.switchFrom || q.anyVerified)
  ) {
    if (q.switchFrom && !ids.includes(q.switchFrom)) return "review_existing";
    let selected;
    if (q.sourceId || q.videoWidth) {
      const matches = data.versions.filter((v) =>
        q.sourceId ? v.sourceId === q.sourceId : v.width === q.videoWidth
      );
      if (matches.length !== 1) return "review_existing";
      selected = matches[0];
    } else {
      selected = readable.find((v) => v.sourceId !== q.switchFrom);
      if (!selected && q.switchFrom) return "no_other_verified_version";
    }
    if (selected?.stream !== "header_verified") return "stream_unconfirmed";
    if (q.anyVerified) {
      results.episode = {
        season: data.season,
        episode: data.episode,
        versionCount: data.versionCount,
        playback: data.playback,
        selected: {
          width: selected.width,
          height: selected.height,
          container: selected.container,
        },
      };
    }
    results.verification = "video_header_only";
    results.selectedSubtitles = subtitleEvidence(selected);
    results.libraryCard = { ...card, source_id: selected.sourceId };
    return "episode_found";
  }
  if (q.intent === "subtitles" || q.intent === "subtitle_receipt") {
    const selected = q.sourceId
      ? data.versions.find((v) => v.sourceId === q.sourceId)
      : ids.length === 1
        ? first
        : undefined;
    if (!selected) return "review_existing";
    const sidecars = checkedSidecars(raw, selected, q.compareTiming);
    if (!sidecars) return "incomplete";
    const compared = sidecars.groups.some((g) => g.embeddedTiming);
    // Keep single-version internal IDs out of the narrative evidence.
    // The episode card carries the item ID needed by the client.
    if (ids.length === 1) {
      results.episode = {
        ...data,
        versions: [{ ...selected, itemId: undefined, sourceId: undefined }],
      };
    }
    results.selectedSubtitles = {
      ...subtitleEvidence(selected),
      ...sidecars,
      groups: sidecars.groups.map(({ firstMs, lastMs, ...group }) => ({
        ...group,
        ...(group.durationCheck === "unknown"
          ? {
              durationUnavailable: true,
              comparison:
                "No media duration. Cannot determine whether cues exceed the video.",
            }
          : {}),
        firstTime: subtitleTime(firstMs),
        lastTime: subtitleTime(lastMs),
      })),
      sourceId: ids.length === 1 ? undefined : selected.sourceId,
      distinctSrtExports: sidecars.groups.length,
      ...(q.compareTiming
        ? {
            timingComparison: compared ? "embedded_by_position" : "unavailable",
          }
        : {}),
      textLanguage: "unverified",
      originalStylesCompared: false,
      sync: "unverified",
      translation: "unverified",
    };
    if (q.searchSubtitles)
      await findSubtitles(
        series,
        q.season,
        q.episode,
        available,
        call,
        results
      );
    if (selected.stream !== "header_verified") return "stream_unconfirmed";
    if (q.intent === "subtitle_receipt") {
      const outcome = await verifySubtitleReceipt(
        q,
        series,
        selected,
        sidecars,
        call,
        results
      );
      if (outcome !== "episode_found") return outcome;
    }
    if (q.prepareSubtitle)
      return prepareSubtitle(series, data, selected, available, call, results);
    results.libraryCard =
      ids.length === 1 && q.intent !== "subtitle_receipt"
        ? card
        : { ...card, source_id: selected.sourceId };
    return "episode_found";
  }
  if (receipt) {
    const selected = readable.find((v) => v.sourceId === receipt.sourceId);
    const paired = receipt.pairedSubtitle;
    if (paired?.status === "indexed") {
      const matches = selected?.subtitles.filter(
        (s) => s.index === paired.index
      );
      if (matches?.length !== 1 || !matches[0]?.external)
        receipt.pairedSubtitle = { status: "unconfirmed" };
    }
    results.repair = { status: "indexed", ...receipt };
    if (!selected) return "review_repair";
    results.selectedSubtitles = subtitleEvidence(selected);
    if (q.prepareSubtitle && !paired && !selected.subtitles.length) {
      // Emby can expose the new source before it has probed the video.
      if (!selected.width) {
        results.subtitleRepair = { error: "need_video" };
        return "review_repair";
      }
      return prepareSubtitle(series, data, selected, available, call, results);
    }
    results.libraryCard = { ...card, source_id: receipt.sourceId };
    return "episode_found";
  }
  if (q.intent === "alternate") {
    if (q.provider) return "alternate_unavailable";
    if (
      data.versions.some(
        (v) =>
          !v.stream ||
          !["header_verified", "unknown_header", "size_mismatch"].includes(
            v.stream
          )
      )
    )
      return "stream_unconfirmed";
    const outcome = await checkPublication(
      "alternate",
      series.id,
      series.title,
      q.season,
      q.episode,
      available,
      call,
      results,
      {
        existing: { id: first.itemId, count: ids.length },
        scanCandidates: q.scanCandidates,
        signal,
      }
    );
    const indexed = z
      .object({ status: z.literal("indexed"), sourceId: ref })
      .safeParse(results.repair);
    if (outcome !== "review_repair" || !indexed.success) return outcome;
    const selected = readable.find((v) => v.sourceId === indexed.data.sourceId);
    if (!selected) return outcome;
    results.selectedSubtitles = subtitleEvidence(selected);
    results.libraryCard = { ...card, source_id: selected.sourceId };
    return "episode_found";
  }
  if (!readable.length) {
    if (
      q.intent === "library" &&
      ids.length === 1 &&
      inconclusiveStream.has(first.stream ?? "")
    ) {
      results.libraryCard = card;
      return "episode_indexed";
    }
    return "stream_unconfirmed";
  }
  if (readable.length === 1)
    results.selectedSubtitles = subtitleEvidence(readable[0]!);
  if (ids.length > 1) {
    results.versionCards = readable.map(({ sourceId }) => ({
      ...card,
      source_id: sourceId,
    }));
    return "alternate_versions";
  }
  results.libraryCard = card;
  return "episode_found";
}

const remoteCatalog = z.object({
  total_count: n,
  items: z
    .array(z.object({ name: label, year: n.nullish(), type: label }))
    .max(5),
});
const tasks = z.object({ total: n, tasks: z.array(z.object({ id: ref })) });
const hits = z.object({
  hits: z.array(z.object({ kind: label, isDir: z.boolean() })).max(10),
  truncated: z.union([z.boolean(), z.string()]).optional(),
});
const seasonRow = z.object({
  title: label,
  tmdbId: positive.nullable(),
  type: label,
  season: n.nullable(),
  obtained: n.nullable(),
  missingCount: n.nullable(),
  missingAired: z.array(label).max(20).nullable(),
});
const tracking = z.object({ items: z.array(seasonRow).max(20), omitted: n });
const candidates = {
  cue: z.object({
    readOnly: z.boolean().optional(),
    items: z
      .array(
        z.object({
          title: label,
          choice: z.uuid().optional(),
          resolution: n.optional(),
          year: n.optional(),
          size: n.optional(),
        })
      )
      .max(10),
    failedSources: n,
    omitted: n,
  }),
  mediary: z.object({
    status: z.enum(["partial", "found", "empty"]),
    titleMatches: n.optional(),
    identityUnconfirmed: z.literal(true).optional(),
    driveUnconfirmed: z.literal(true).optional(),
    drive: z
      .string()
      .regex(/^[a-z0-9_-]{1,24}$/)
      .optional(),
    total: n,
    inspected: n,
    gaps: z.array(label).max(10),
    reasons: z
      .array(
        z.enum([
          "truncated",
          "timeout",
          "rate_limited",
          "upstream",
          "auth",
          "protocol",
          "unsupported_context",
          "no_source",
          "no_drive",
          "channel_mismatch",
          "disabled",
        ])
      )
      .max(11)
      .optional(),
    channels: z.record(label, n),
    samples: z
      .array(
        z.object({ title: label, channel: label, sizeBytes: n.nullable() })
      )
      .max(6),
    selection: z.uuid().optional(),
  }),
  indexer: z.object({
    releases: z
      .array(
        z.object({
          title: label,
          quality: label.optional(),
          sizeBytes: n.optional(),
          seeders: n.optional(),
        })
      )
      .max(6),
  }),
};
const indexerQuery = z.strictObject({
  query: titleQuery.max(200),
  type: z.enum(["movie", "tv", "any"]).default("any"),
  limit: positive.max(6).default(6),
});

// Main can discover this tool directly, bypassing media_check's result projection.
export function indexerLookupTool(
  provider: ReleaseSearchProvider,
  policy: ReturnType<typeof createPolicyEngine>,
  caller: string
): CustomToolDefinition {
  return {
    name: sources.indexer,
    label: "Search Prowlarr",
    description:
      "Read only. Search Prowlarr for movie or series candidates only on explicit request. Prefer media_check with intent sources to check holdings first. Returns summaries without links.",
    parameters: z.toJSONSchema(indexerQuery, { io: "input" }),
    async execute(_call, params, signal) {
      signal?.throwIfAborted();
      const decision = policy.allow(sources.indexer, caller);
      if (!decision.ok) throw new Error(decision.reason);
      const query = indexerQuery.safeParse(params);
      if (!query.success) throw new Error("Invalid indexer query");
      const releases = await provider.search(query.data);
      const summary = candidates.indexer.safeParse({ releases });
      if (!summary.success) throw new Error("Invalid indexer results");
      return textResult(summary.data);
    },
  };
}

const receipts = {
  pipeline: z.object({
    jobs: z
      .array(
        z.object({
          jobId: ref,
          kind: label,
          title: label,
          stage: label,
          placementState: label.optional(),
        })
      )
      .max(1),
  }),
  mediary: z.object({ attempts: n, kept: n.nullable(), retained: z.boolean() }),
  cue: z.object({ ref, status: label, files: n, verified: z.boolean() }),
};

const inconclusiveStream = new Set([
  "timeout",
  "redirect",
  "no_range",
  "invalid_range",
  "unknown_header",
  "unavailable",
]);

// Translation variants often share the beginning of a Chinese title. A
// shortened query can only suggest candidates, never verify an identity.
function alternateTitle(query: string | undefined) {
  if (!query || !/^\p{Script=Han}{4,24}$/u.test(query)) return;
  return Array.from(query).slice(0, -1).join("");
}

async function checkMovie(
  q: Check,
  response: unknown,
  call: Read,
  results: Record<string, unknown>
) {
  const page = identifiedPage.parse(response);
  results.emby = page.items.map((item) => title.parse(item));
  if (page.total !== undefined && page.total !== page.items.length)
    return "partial";
  if (page.total === undefined && page.items.length === 5) return "partial";
  const candidates = page.items.filter(
    (item) =>
      (item.type === "Movie" || item.type === "Video") &&
      (!q.year || item.year == null || item.year === q.year) &&
      (!q.tmdbId ||
        (item.providerIds?.Tmdb ?? item.providerIds?.tmdb) === String(q.tmdbId))
  );
  const exact = candidates.filter(
    (item) => item.title.toLowerCase() === q.query?.toLowerCase()
  );
  const [match] = exact;
  if (
    !match ||
    exact.length !== 1 ||
    !q.query ||
    (q.intent !== "library" && page.items.length !== 1)
  ) {
    if (
      q.intent === "library" &&
      candidates.length &&
      new Set(candidates.map((item) => item.id)).size === candidates.length
    ) {
      const cards = candidates
        .filter(
          (item) => item.type === "Movie" && (!q.year || item.year === q.year)
        )
        .map((item) => ({
          provider: "emby",
          kind: "movie",
          item_id: item.id,
          title: item.title,
          year: item.year,
        }));
      if (cards.length) {
        results.candidateCards = cards;
        if (cards.length === page.items.length) delete results.emby;
      }
    }
    return "review_existing";
  }
  const identity = (item: typeof match) =>
    item.providerIds?.Tmdb ?? item.providerIds?.tmdb;
  const tmdb = identity(match);
  if (
    (match.type !== "Movie" && match.type !== "Video") ||
    match.title.toLowerCase() !== q.query.toLowerCase() ||
    (match.type === "Video" && !tmdb?.match(/^[1-9]\d*$/)) ||
    (q.tmdbId && tmdb !== String(q.tmdbId)) ||
    (q.year && match.year != null && match.year !== q.year)
  )
    return "review_existing";
  const item = identifiedPage.shape.items.element
    .extend({ stream: label })
    .parse(await call("emby_item", { id: match.id, verifyStream: true }));
  if (
    item.id !== match.id ||
    item.title !== match.title ||
    item.type !== match.type ||
    (match.year != null && item.year !== match.year) ||
    (q.year && item.year !== q.year && (item.year != null || !q.tmdbId)) ||
    identity(item) !== tmdb
  )
    return "review_existing";
  const verified = item.stream === "header_verified";
  // A single, identified film can still open in the App when Core cannot
  // probe its stream. Publication receipts require the full verification.
  if (
    !verified &&
    (q.intent !== "library" || !inconclusiveStream.has(item.stream))
  )
    return "stream_unconfirmed";
  results.emby = [title.parse(item)];
  results.movie = {
    stream: verified ? "video_header_only" : "unconfirmed",
    ...(tmdb && /^[1-9]\d*$/.test(tmdb) ? { tmdbId: tmdb } : {}),
  };
  results.libraryCard = {
    provider: "emby",
    kind: "movie",
    item_id: item.id,
    title: item.title,
    year: item.year,
  };
  return verified ? "movie_found" : "movie_indexed";
}

const movieMatches = z.object({
  providerFailed: z.boolean(),
  truncated: z.boolean(),
  items: z
    .array(
      z.object({
        title: label,
        type: label,
        year: n.nullable(),
        tmdbId: n.nullable(),
        state: label,
        inLibrary: z.boolean(),
      })
    )
    .max(12),
});

async function identifyMovie(
  q: Check,
  call: Read,
  results: Record<string, unknown>
) {
  const page = movieMatches.parse(
    await call(movieIdentify, { query: q.query })
  );
  if (page.providerFailed || page.truncated) return "partial";
  const exact = page.items.filter(
    (item) =>
      item.type === "movie" &&
      item.title === q.query &&
      (!q.year || item.year === q.year) &&
      (!q.tmdbId || item.tmdbId === q.tmdbId)
  );
  const [item] = exact;
  if (
    exact.length !== 1 ||
    !item?.tmdbId ||
    !item.year ||
    item.year < 1870 ||
    item.year > 9999
  ) {
    results.movieChoices = exact.map(({ year, tmdbId }) => ({ year, tmdbId }));
    return "unverified_title";
  }
  if (item.inLibrary || item.state !== "can_request") return "review_existing";
  return { query: item.title, year: item.year, tmdbId: item.tmdbId };
}

const movieReceipt = z.object({
  status: movieState,
  query: label,
  year: positive,
  tmdbId: positive,
  drive: z.string().regex(/^[a-z0-9_-]{1,24}$/),
  itemId: ref.optional(),
});

async function checkMovieReceipt(
  q: Check,
  available: ReadonlySet<string>,
  call: Read,
  results: Record<string, unknown>
) {
  if (
    !q.tmdbId ||
    !q.query ||
    !q.year ||
    Object.keys(q).some(
      (k) => !["intent", "type", "tmdbId", "query", "year"].includes(k)
    )
  )
    return "invalid_request";
  if (!available.has(movieStatus)) return "unavailable";
  for (let attempt = 0; attempt < 2; attempt++) {
    const value = await call(movieStatus, { tmdbId: q.tmdbId });
    const stopped = z
      .object({ status: z.enum(["no_order", "configuration_changed"]) })
      .safeParse(value);
    if (stopped.success) return stopped.data.status;
    const r = movieReceipt.parse(value);
    if (r.tmdbId !== q.tmdbId || r.query !== q.query || r.year !== q.year)
      return "review_existing";
    results.receipt = { status: r.status, drive: r.drive };
    if (r.status === "transferring" || r.status === "publishing") continue;
    if (r.status !== "indexed") return r.status;
    if (
      !r.itemId ||
      !available.has("emby_search") ||
      !available.has("emby_item")
    )
      return "unavailable";
    const page = identifiedPage.parse(
      await call("emby_search", {
        query: q.query,
        limit: 5,
        itemTypes: ["Movie", "Video"],
      })
    );
    if (page.items[0]?.id !== r.itemId) return "review_existing";
    return checkMovie(q, page, call, results);
  }
  return "movie_pending";
}

function progressRead(q: Check) {
  const keys = (["jobId", "runId", "ref"] as const).filter(
    (key) => q[key] !== undefined
  );
  if (keys.length !== 1) return;
  const key = keys[0]!;
  const [provider, tool] = progress[key];
  if (q.provider && provider !== q.provider) return;
  return { provider, tool, args: { [key]: q[key] } };
}

const disconnected = z.strictObject({
  libraryFailure: z.literal("unreachable"),
});

const checkpoint = z.union([
  resumeEntry.extend({ status: z.literal("ready"), name: resumeService }),
  z.strictObject({
    status: z.enum([
      "no_checkpoint",
      "configuration_changed",
      "checkpoint_unavailable",
    ]),
  }),
]);

// Recovery stays within the original library scope. Never replay an order.
export async function checkMedia(
  args: unknown,
  available: ReadonlySet<string>,
  read: Read,
  signal?: AbortSignal,
  journal?: RuntimeMediaJournal
) {
  const parsed = input.safeParse(args);
  if (!parsed.success) return { status: "invalid_request" };
  let q = parsed.data;
  let restored:
    | Extract<z.infer<typeof checkpoint>, { status: "ready" }>
    | undefined;
  if (q.intent === "resume") {
    if (
      Object.keys(q).some((k) => k !== "intent" && k !== "provider") ||
      (q.provider && !resumeService.safeParse(q.provider).success)
    )
      return { status: "invalid_request" };
    if (!journal) return { status: "checkpoint_unavailable" };
    const prior = checkpoint.safeParse(journal.find(q.provider)).data;
    if (!prior) return { status: "checkpoint_unavailable" };
    if (prior.status !== "ready") return { status: prior.status };
    restored = prior;
    q = restored.request;
  }
  if (
    q.provider === "episodes" ||
    (q.intent !== "progress" &&
      (q.executionId ||
        q.path ||
        q.provider === "openlist" ||
        q.provider === "openstrm"))
  )
    return { status: "invalid_request" };
  const choices = [
    q.sourceId,
    q.videoWidth,
    q.switchFrom,
    q.anyVerified,
  ].filter(Boolean);
  if (
    choices.length > 1 ||
    (q.requireExternalSubtitles && (q.intent !== "library" || !q.episode)) ||
    (choices.length && !q.episode) ||
    (choices.length &&
      q.intent !== "library" &&
      !(
        (q.intent === "subtitles" || q.intent === "subtitle_receipt") &&
        q.sourceId
      )) ||
    (q.intent === "subtitle_receipt" &&
      (!q.sourceId || q.provider || !q.episode)) ||
    (q.searchSubtitles && q.intent !== "subtitles") ||
    (q.compareTiming && (q.intent !== "subtitles" || q.prepareSubtitle)) ||
    (q.scanCandidates && q.intent !== "repair" && q.intent !== "alternate") ||
    (q.prepareSubtitle &&
      (!(q.intent === "subtitles" || (q.intent === "receipt" && q.episode)) ||
        q.provider ||
        q.searchSubtitles)) ||
    (q.intent === "subtitles" &&
      (!q.episode || (q.provider && q.searchSubtitles)))
  )
    return { status: "invalid_request" };
  if (q.numbered && (q.intent !== "repair" || q.season !== 1 || !q.episode))
    return { status: "invalid_request" };
  const checked: string[] = [];
  const results: Record<string, unknown> = {};
  if (restored) {
    results.resumed = restored.name;
    if (restored.checkedAt)
      results.startupCheck = {
        state: restored.recovery,
        at: restored.checkedAt,
      };
  }
  function remember(task: unknown, complete = false) {
    if (
      !restored &&
      journal &&
      !signal?.aborted &&
      !journal.save(task, undefined, complete ? "checked" : "pending")
    )
      results.checkpoint = "unavailable";
  }
  const report = (status: string) => {
    if (
      (q.intent === "receipt" || q.intent === "subtitle_receipt") &&
      (results.receipt ||
        results.recovery ||
        (results.repair && status !== "no_receipt") ||
        (q.intent === "subtitle_receipt" &&
          (status === "subtitle_saved" || status === "episode_found")))
    ) {
      // A resumed read must never prepare another subtitle installation.
      const { prepareSubtitle: _, ...readOnly } = q;
      remember(
        readOnly,
        status === "episode_found" || status === "movie_found"
      );
    }
    if (
      ["receipt", "subtitle_receipt", "progress"].includes(q.intent) &&
      ["incomplete", "unavailable", "repair_unavailable"].includes(status)
    ) {
      results.recovery = {
        ...(status === "incomplete" ? { lastRead: checked.at(-1) } : {}),
        next: "retry_same_receipt",
        resubmit: false,
      };
    }
    return { status, checked, results };
  };
  const jellyfin = available.has(libraries.jellyfin)
    ? libraries.jellyfin
    : jellyfinMcp;
  async function attempt(tool: string, params: Record<string, unknown>) {
    signal?.throwIfAborted();
    checked.push(tool);
    const value = await read(tool, params);
    signal?.throwIfAborted();
    return value;
  }
  async function call(tool: string, params: Record<string, unknown>) {
    const value = await attempt(tool, params);
    if (
      (tool !== libraries.emby && tool !== libraries.jellyfin) ||
      !disconnected.safeParse(value).success
    )
      return value;
    const canSwitch =
      tool === libraries.emby &&
      !q.provider &&
      !q.episode &&
      (q.intent === "library" || q.intent === "sources") &&
      available.has(jellyfin);
    if (canSwitch) return value;
    if (results.recovery) throw new Error("Fallback unreachable");
    await delay(1000, undefined, { signal });
    const retry = await attempt(tool, params);
    if (disconnected.safeParse(retry).success) {
      results.recovery = {
        failed: tool,
        reason: "unreachable",
        next: "retry_same_read",
      };
      throw new Error("Library unreachable");
    }
    return retry;
  }
  try {
    if (
      q.channel &&
      (q.intent !== "sources" || q.provider !== "mediary" || q.episode)
    )
      return report("invalid_request");
    if (q.intent === "receipt" && q.type === "movie")
      return report(await checkMovieReceipt(q, available, call, results));
    if (q.episode)
      return report(await checkEpisode(q, available, call, results, signal));
    if (
      q.intent === "repair" ||
      q.intent === "alternate" ||
      q.intent === "receipt"
    )
      return report("invalid_request");
    if (q.intent === "progress") {
      if (
        q.path ||
        q.executionId ||
        q.provider === "openlist" ||
        q.provider === "openstrm" ||
        (q.provider === "mediary" && q.tmdbId)
      )
        return report(
          await serviceProgress(
            q,
            available,
            call,
            results,
            restored ? undefined : journal,
            restored?.identity
          )
        );
      const route = progressRead(q);
      if (!route) return report("need_one_matching_reference");
      if (!available.has(route.tool)) return report("unavailable");
      const response = await call(route.tool, route.args);
      if (
        z
          .object({ error: z.enum(["unknown_task", "unknown_run"]) })
          .safeParse(response).success
      )
        return report("unknown_task");
      const data = receipts[route.provider].parse(response);
      if (
        ("jobs" in data && data.jobs[0]?.jobId !== q.jobId) ||
        ("ref" in data && data.ref !== q.ref)
      )
        return report("unknown_task");
      results[route.provider] = data;
      remember(
        { intent: "progress", provider: route.provider, ...route.args },
        ("retained" in data && data.retained) ||
          ("verified" in data && data.verified)
      );
      return report("observed");
    }
    if (
      q.jobId ||
      q.runId ||
      q.ref ||
      q.provider === "pipeline" ||
      (q.season && q.type === "movie")
    )
      return report("invalid_request");
    if (q.intent !== "missing" && !q.query) return report("need_title");
    if (q.intent === "missing" && q.provider && q.provider !== "mediary")
      return report("unavailable");
    if (q.intent === "sources" && q.provider && !(q.provider in sources))
      return report("invalid_request");
    let matches = 0;
    let incomplete = false;
    if (q.intent !== "missing") {
      for (const [provider, native] of Object.entries(libraries)) {
        if (q.provider && provider !== q.provider) continue;
        const tool = provider === "jellyfin" ? jellyfin : native;
        if (!available.has(tool)) continue;
        const type = q.type === "movie" ? "Movie" : "Series";
        let page: z.infer<typeof catalog>;
        if (tool === jellyfinMcp) {
          const data = remoteCatalog.parse(
            await call(tool, {
              query: q.query,
              limit: 5,
              type: q.type ? type : "Movie,Series",
            })
          );
          if (data.total_count < data.items.length) return report("incomplete");
          page = {
            total: data.total_count,
            items: data.items.map(({ name, year, type }) => ({
              title: name,
              year,
              type,
            })),
          };
        } else {
          // A movie STRM with an NFO in a home-video library is a Video,
          // and Emby can index its TMDB ID without a production year.
          const movie = provider === "emby" && q.type === "movie";
          const search = {
            query: q.query,
            limit: 5,
            ...(q.year && !movie ? { year: q.year } : {}),
            ...(q.type
              ? { itemTypes: movie ? ["Movie", "Video"] : [type] }
              : {}),
          };
          let response = await call(tool, search);
          const prefix =
            movie && q.intent === "library"
              ? alternateTitle(q.query)
              : undefined;
          const firstPage = prefix
            ? catalog.safeParse(response).data
            : undefined;
          if (
            prefix &&
            firstPage &&
            firstPage.items.length < 5 &&
            (firstPage.total ?? firstPage.items.length) ===
              firstPage.items.length &&
            !firstPage.items.some((item) => item.title.trim() === q.query)
          ) {
            const expanded = await call(tool, {
              ...search,
              query: prefix,
              ...(q.year ? { year: q.year } : {}),
            });
            if (
              !firstPage.items.length ||
              catalog.safeParse(expanded).data?.items.length
            )
              response = expanded;
          }
          if (disconnected.safeParse(response).success) {
            results.recovery = {
              failed: tool,
              reason: "unreachable",
              fallback: jellyfin,
              scope: "catalog_only",
            };
            continue;
          }
          page = catalog.parse(response);
          if (
            movie &&
            q.intent === "library" &&
            page.items.length &&
            available.has("emby_item")
          )
            return report(await checkMovie(q, response, call, results));
        }
        matches += page.items.length;
        incomplete ||=
          (page.total ?? 0) > page.items.length ||
          (page.total === undefined && page.items.length >= 5);
        results[provider] = page.items.slice(0, 5);
        if (results.recovery || incomplete) return report("partial");
        if (provider === "emby" && matches) break;
      }
      // An unindexed STRM directory can already contain the requested season.
      // Paths can contain account names and signed URLs. Only expose counts.
      if (
        !q.provider &&
        !matches &&
        !incomplete &&
        available.has(strmTasks) &&
        available.has(strmSearch)
      ) {
        const list = tasks.parse(await call(strmTasks, {}));
        let folders = 0,
          files = 0,
          inspected = 0;
        for (const task of list.tasks.slice(0, 4)) {
          const data = hits.parse(
            await call(strmSearch, { task: task.id, query: q.query, limit: 10 })
          );
          inspected++;
          folders += data.hits.filter((x) => x.isDir).length;
          files += data.hits.filter(
            (x) => !x.isDir && x.kind === "strm"
          ).length;
          incomplete ||= Boolean(data.truncated);
          if (folders || files) break;
        }
        incomplete ||= inspected !== list.total;
        results.openstrm = { folders, files, inspected, total: list.total };
        matches += folders + files;
      }
    }
    // Resolve a plain title only for a connected publishing workflow after
    // checking holdings. Never widen a provider- or channel-specific search.
    const publish =
      q.intent === "sources" &&
      q.type === "movie" &&
      !q.provider &&
      available.has(movieOrder) &&
      available.has(movieStatus);
    if (publish && !matches && !incomplete && (!q.tmdbId || !q.year)) {
      if (
        !available.has(movieIdentify) ||
        !available.has(tracked) ||
        !available.has(sources.mediary)
      )
        return report("unavailable");
      const movie = await identifyMovie(q, call, results);
      if (typeof movie === "string") return report(movie);
      q = { ...q, ...movie };
    }
    if (
      (q.intent === "missing" ||
        q.tmdbId ||
        q.provider === "mediary" ||
        (q.intent === "library" && !matches && !incomplete)) &&
      (!q.provider || q.provider === "mediary") &&
      available.has(tracked)
    ) {
      const page = tracking.parse(
        await call(tracked, q.tmdbId ? { tmdbId: q.tmdbId } : {})
      );
      const rows = page.items.filter(
        (item) =>
          (q.tmdbId
            ? item.tmdbId === q.tmdbId
            : !q.query ||
              item.title.toLowerCase().includes(q.query.toLowerCase())) &&
          (!q.type || item.type === q.type) &&
          (!q.season || item.season === q.season)
      );
      const omitted = page.omitted + Math.max(0, rows.length - 5);
      const complete =
        omitted === 0 &&
        (q.intent !== "missing" ||
          rows.every(
            (item) =>
              item.missingCount !== null &&
              item.missingCount === item.missingAired?.length
          ));
      results.trackingCoverage = {
        inspected: page.items.length,
        matched: rows.length,
        omitted,
        complete,
      };
      incomplete ||= !complete;
      matches += rows.length;
      results.tracked = rows.slice(0, 5);
    }
    if (incomplete) return report("partial");
    if (matches) return report("review_existing");
    if (q.intent !== "sources")
      return report(checked.length ? "empty" : "unavailable");

    // Prefer the user's local indexer for a title, Mediary for a known work.
    // A named backend never falls through to a different backend.
    const order: (keyof typeof sources)[] =
      q.tmdbId && q.type
        ? ["mediary", "indexer", "cue"]
        : ["indexer", "cue", "mediary"];
    const mediaryTool = q.channel ? inspectSources : sources.mediary;
    const provider = order.find(
      (p) =>
        (!q.provider || p === q.provider) &&
        available.has(p === "mediary" ? mediaryTool : sources[p])
    );
    if (!provider) return report("unavailable");
    const params = { query: q.query };
    if (provider === "mediary") {
      const identity =
        q.type && q.tmdbId
          ? {
              type: q.type,
              tmdbId: q.tmdbId,
              ...(q.season ? { season: q.season } : {}),
            }
          : {};
      const response = await call(mediaryTool, {
        ...params,
        ...identity,
        ...(q.channel ? { channels: [q.channel] } : {}),
      });
      if (
        z
          .object({ error: z.literal("results_changed_restart_search") })
          .safeParse(response).success
      )
        return report("results_changed_restart_search");
      const found = candidates.mediary.parse(response);
      if (
        found.inspected > found.total ||
        (found.titleMatches ?? 0) > found.inspected ||
        found.inspected !==
          Object.values(found.channels).reduce(
            (sum, count) => sum + count,
            0
          ) ||
        found.samples.length > found.inspected ||
        (found.status === "empty" && found.total !== 0) ||
        (found.status === "found" && found.total === 0) ||
        (q.channel &&
          (Object.keys(found.channels).some((name) => name !== q.channel) ||
            found.samples.some((row) => row.channel !== q.channel)))
      )
        return report("incomplete");
      const { selection, ...summary } = found;
      results.mediary = q.channel
        ? { ...summary, channel: q.channel, readOnly: true }
        : summary;
      if (
        found.status === "partial" ||
        found.gaps.length ||
        found.reasons?.length ||
        found.inspected !== found.total
      )
        return report("partial");
      if (
        found.status === "found" &&
        !q.channel &&
        q.type &&
        q.tmdbId &&
        (!found.titleMatches || found.identityUnconfirmed)
      )
        return report("unverified_title");
      if (
        found.driveUnconfirmed ||
        (selection && (!found.drive || !found.channels[found.drive]))
      )
        return report("unverified_drive");
      if (
        selection &&
        found.titleMatches &&
        !found.identityUnconfirmed &&
        q.tmdbId &&
        (q.type === "movie" || (q.type === "tv" && q.season)) &&
        !q.channel &&
        found.status === "found" &&
        available.has("mcp__mediary__acquire")
      ) {
        results.selection = selection;
        if (publish && q.year) {
          results.canPublish = true;
          results.work = {
            query: q.query,
            year: q.year,
            tmdbId: q.tmdbId,
            drive: found.drive,
          };
        }
      }
      return report(found.status);
    }
    if (provider === "cue") {
      const found = candidates.cue.parse(await call(sources.cue, params));
      const readOnly =
        found.readOnly === true || !available.has("mcp__cue__enqueue");
      const partial = Boolean(found.failedSources || found.omitted);
      const items =
        partial || readOnly || found.items.some((item) => !item.choice)
          ? found.items.map(({ title, year, resolution, size }) => ({
              title,
              year,
              resolution,
              size,
            }))
          : found.items;
      results.cue = { ...found, items, readOnly };
      if (partial) return report("partial");
      return report(found.items.length ? "found" : "empty");
    }
    const found = candidates.indexer.parse(
      await call(sources.indexer, {
        query:
          q.year && !q.query?.includes(String(q.year))
            ? `${q.query} ${q.year}`
            : q.query,
        type: q.type ?? "any",
        limit: 6,
      })
    );
    results.indexer = found.releases;
    return report(found.releases.length ? "found" : "empty");
  } catch {
    return report("incomplete");
  }
}

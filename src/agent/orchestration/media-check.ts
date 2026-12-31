import { z } from "zod";

const positive = z.int().positive();
const ref = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .regex(/^[\w.:-]+$/);
const input = z.strictObject({
  intent: z.enum(["library", "missing", "sources", "progress"]),
  query: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .refine((s) => !/(?:\w+:\/\/|magnet:|cookie:|bearer\s|\p{Cc})/iu.test(s))
    .optional(),
  provider: z
    .enum(["emby", "jellyfin", "mediary", "cue", "indexer", "pipeline"])
    .optional(),
  type: z.enum(["movie", "tv"]).optional(),
  tmdbId: positive.optional(),
  season: positive.optional(),
  year: positive.optional(),
  jobId: ref.optional(),
  runId: ref.optional(),
  ref: ref.optional(),
});

export const mediaCheckParameters = z.toJSONSchema(input, { io: "input" });
type Check = z.infer<typeof input>;
const libraries = { emby: "emby_search", jellyfin: "jellyfin_search" } as const;
const jellyfinMcp = "mcp__jellyfin__jellyfin_search";
const strmTasks = "mcp__openstrm__tasks_list";
const strmSearch = "mcp__openstrm__strm_search";
const sources = {
  mediary: "mcp__mediary__search",
  cue: "mcp__cue__search",
  indexer: "resource_search",
} as const;
const tracked = "mcp__mediary__library";
const progress = {
  jobId: ["pipeline", "pipeline_status"],
  runId: ["mediary", "mcp__mediary__evidence"],
  ref: ["cue", "mcp__cue__status"],
} as const;
export const mediaReads = [
  ...Object.values(libraries),
  jellyfinMcp,
  strmTasks,
  strmSearch,
  ...Object.values(sources),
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
    items: z
      .array(
        z.object({
          title: label,
          choice: z.uuid(),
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
    total: n,
    inspected: n,
    gaps: z.array(label).max(10),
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

// Choose only registered reads. A failed/denied read cannot authorize a wider search.
export async function checkMedia(
  args: unknown,
  available: ReadonlySet<string>,
  read: Read
) {
  const parsed = input.safeParse(args);
  if (!parsed.success) return { status: "invalid_request" };
  const q = parsed.data;
  const checked: string[] = [];
  const results: Record<string, unknown> = {};
  const report = (status: string) => ({ status, checked, results });
  async function call(tool: string, params: Record<string, unknown>) {
    checked.push(tool);
    return read(tool, params);
  }
  try {
    if (q.intent === "progress") {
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
        const tool =
          provider === "jellyfin" && !available.has(native)
            ? jellyfinMcp
            : native;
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
        } else
          page = catalog.parse(
            await call(tool, {
              query: q.query,
              limit: 5,
              ...(q.year ? { year: q.year } : {}),
              ...(q.type
                ? { itemTypes: [q.type === "movie" ? "Movie" : "Series"] }
                : {}),
            })
          );
        matches += page.items.length;
        incomplete ||=
          (page.total ?? 0) > page.items.length ||
          (page.total === undefined && page.items.length >= 5);
        results[provider] = page.items.slice(0, 5);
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
    const provider = order.find(
      (p) => (!q.provider || p === q.provider) && available.has(sources[p])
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
      const response = await call(sources.mediary, { ...params, ...identity });
      if (
        z
          .object({ error: z.literal("results_changed_restart_search") })
          .safeParse(response).success
      )
        return report("results_changed_restart_search");
      const found = candidates.mediary.parse(response);
      const { selection, ...summary } = found;
      results.mediary = summary;
      if (
        found.status === "partial" ||
        found.gaps.length ||
        found.inspected !== found.total
      )
        return report("partial");
      if (
        selection &&
        found.status === "found" &&
        available.has("mcp__mediary__acquire")
      )
        results.selection = selection;
      return report(found.status);
    }
    if (provider === "cue") {
      const found = candidates.cue.parse(await call(sources.cue, params));
      const partial = Boolean(found.failedSources || found.omitted);
      const items =
        partial || !available.has("mcp__cue__enqueue")
          ? found.items.map(({ title, year, resolution, size }) => ({
              title,
              year,
              resolution,
              size,
            }))
          : found.items;
      results.cue = { ...found, items };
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

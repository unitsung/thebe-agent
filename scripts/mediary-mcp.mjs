import { randomUUID } from "node:crypto";
import { serveTools } from "./media-stdio.mjs";
import { mediaryOperations } from "./mediary-operations.mjs";
import { keptCount, loadMovieConfig, movieWorkflow } from "./mediary-movie.mjs";

const base = new URL(process.env.MEDIARY_BASE_URL);
const admin = process.env.MEDIARY_AGENT_TOKEN?.trim();
const discovery = process.env.MEDIARY_DISCOVERY_TOKEN?.trim() || admin;
const storageId = process.env.MEDIARY_STORAGE_ID?.trim();
const writable = admin && process.env.MEDIARY_ALLOW_ACQUIRE === "true";
if (
  !discovery ||
  base.username ||
  base.password ||
  base.search ||
  base.hash ||
  base.pathname !== "/" ||
  !(
    base.protocol === "https:" ||
    (base.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname))
  )
) {
  throw new Error(
    "Configure a Mediary token and an HTTPS or loopback HTTP origin"
  );
}

const string = { type: "string", minLength: 1, maxLength: 128 };
const positive = { type: "integer", minimum: 1 };
const identity = {
  query: string,
  type: { type: "string", enum: ["movie", "tv"] },
  tmdbId: positive,
  season: positive,
};
function tool(name, description, properties, required = []) {
  return {
    name,
    description,
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties,
      required,
    },
  };
}
const tools = [
  tool(
    "search",
    "Read authorized Mediary sources without ordering. For acquisition use the canonical title alone with type and TMDB ID. titleMatches counts lexical matches only. TV acquisition covers one season.",
    identity,
    ["query"]
  ),
  tool(
    "evidence",
    "Read transfer evidence for a Mediary run. Retained files do not establish playback.",
    { runId: { ...string, maxLength: 256 } },
    ["runId"]
  ),
];
if (admin)
  tools.push(
    tool(
      "library",
      "Read tracked works and missing aired episodes. Filter by TMDB ID when available.",
      { tmdbId: positive }
    ),
    tool(
      "activity",
      "Read active workflows for reconciliation. Absence is inconclusive.",
      {}
    )
  );
if (writable)
  tools.push(
    tool(
      "acquire",
      "Order one selected work after approval. Echo the exact search identity, drive and single-use selection. Mediary chooses the release.",
      { ...identity, drive: string, selection: string },
      ["query", "type", "tmdbId", "drive", "selection"]
    )
  );

const selections = new Map();
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const validId = (n) => count(n) && n > 0;
const label = (s) =>
  typeof s === "string" &&
  !/https?:|magnet:|\p{Cc}|\p{Bidi_Control}/iu.test(s) &&
  ![
    admin,
    discovery,
    process.env.MEDIARY_WEB_GATEWAY_TOKEN,
    process.env.MEDIARY_OPENLIST_KEY,
  ].some((key) => key && s.includes(key))
    ? s.trim().slice(0, 128)
    : "";
const validRun = (id) =>
  typeof id === "string" && /^[a-zA-Z0-9_.:-]{1,256}$/.test(id);
const validType = (type) => type === "movie" || type === "tv";

async function request(
  path,
  body,
  signal = AbortSignal.timeout(20000),
  method = body ? "POST" : "GET"
) {
  const token = path.startsWith("discovery") ? discovery : admin;
  const response = await fetch(new URL("/api/agent/" + path, base), {
    method,
    redirect: "error",
    signal,
    headers: {
      Authorization: "Bearer " + token,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    if (response.status === 409 && body?.operation === "search")
      return { error: "results_changed_restart_search" };
    if (response.status === 404 && path.startsWith("discovery?"))
      return { error: "unknown_run" };
    if (response.status === 429) return { error: "rate_limited" };
    if (response.status >= 500) throw new Error("Unavailable");
    return {
      error:
        {
          400: "invalid_request",
          401: "unauthorized",
          403: "forbidden",
          404: "not_found",
          409: path === "acquire" ? "order_conflict" : "revision_conflict",
          422: "unverified_source",
        }[response.status] ?? "request_rejected",
    };
  }
  const result = await response.json();
  if (
    !result ||
    typeof result !== "object" ||
    Array.isArray(result) ||
    result.error
  )
    throw new Error("Invalid response");
  return result;
}

function work(args) {
  const { type, tmdbId, season } = args;
  if (!label(args.query) || args.query.length > 128) return;
  if (type !== undefined || tmdbId !== undefined) {
    if (!validType(type) || !validId(tmdbId)) return;
  }
  if (season !== undefined && (type !== "tv" || !validId(season))) return;
  return { query: args.query.trim(), type, tmdbId, season };
}

const coverageReasons = new Set([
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
]);

function titleWords(value) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim();
}

async function search(input, filters) {
  const { query, type, tmdbId, season } = input;
  const title = titleWords(query);
  let titleMatches = 0;
  const matchingChannels = new Set();
  // Each next page reruns the upstream search. Keep the total sample bounded.
  const body = { operation: "search", keyword: query, limit: 200, ...filters };
  if (type) body.mediaContext = { tmdbId, mediaType: type, season };
  const samples = [];
  const channels = new Map();
  let inspected = 0;
  const gaps = new Set();
  const reasons = new Set();
  let total;
  const signal = AbortSignal.timeout(20000);
  for (let page = 0; page < 3 && inspected < 300; page++) {
    body.limit = Math.min(200, 300 - inspected);
    const data = await request("discovery", body, signal);
    if (data.error) return data;
    if (
      !Array.isArray(data.candidates) ||
      !Array.isArray(data.searches) ||
      !count(data.total) ||
      data.candidates.length > body.limit
    )
      throw new Error("Invalid search");
    if (page && (body.snapshotId !== data.snapshotId || total !== data.total))
      return { error: "results_changed_restart_search" };
    total = data.total;
    for (const observation of [data, ...data.searches]) {
      const outcome = observation.status;
      // Subtitle-only connectors cannot contribute a media release.
      if (
        observation !== data &&
        outcome === "skipped" &&
        observation.reason === "no_media"
      )
        continue;
      if (!["found", "empty"].includes(outcome)) {
        if (coverageReasons.has(observation.reason))
          reasons.add(observation.reason);
        gaps.add(
          ["skipped", "failed", "partial"].includes(outcome)
            ? outcome
            : "unknown"
        );
      }
    }
    if (data.status !== (total ? "found" : "empty") && !gaps.size)
      gaps.add("inconsistent");
    for (const item of data.candidates) {
      const channel = label(item.channel) || "unknown";
      if (filters?.channels && !filters.channels.includes(channel))
        throw new Error("Unexpected discovery channel");
      channels.set(channel, (channels.get(channel) ?? 0) + 1);
      const name = label(item.title);
      if (!name) continue;
      const words = " " + titleWords(name) + " ";
      const statedSeason = words.match(/ s(\d{1,3})(?:e\d+)? /)?.[1];
      const matches =
        type &&
        title &&
        words.includes(" " + title + " ") &&
        (!statedSeason || Number(statedSeason) === season);
      // Keep matching examples visible even if all early pages are noise.
      if (matches) {
        titleMatches++;
        matchingChannels.add(channel);
      }
      if (samples.length < 6 || (matches && titleMatches <= 6)) {
        const sample = {
          title: name,
          channel,
          sizeBytes: count(item.sizeBytes) ? item.sizeBytes : null,
        };
        if (matches) samples.splice(titleMatches - 1, 0, sample);
        else samples.push(sample);
        if (samples.length > 6) samples.pop();
      }
    }
    inspected += data.candidates.length;
    if (inspected > total) throw new Error("Invalid total");
    if (data.nextOffset === null) break;
    if (inspected >= total) throw new Error("Invalid total");
    if (
      !data.candidates.length ||
      data.nextOffset !== inspected ||
      !label(data.snapshotId) ||
      data.snapshotId.length > 128
    )
      throw new Error("Invalid cursor");
    body.offset = inspected;
    body.snapshotId = data.snapshotId;
  }
  if (inspected !== total) gaps.add("unread_pages");
  const status = gaps.size ? "partial" : inspected ? "found" : "empty";
  const result = {
    status,
    gaps: [...gaps],
    ...(reasons.size ? { reasons: [...reasons] } : {}),
    total,
    inspected,
    ...(type ? { titleMatches } : {}),
    channels: Object.fromEntries(channels),
    samples,
  };
  // Discovery IDs identify releases, while acquire accepts a work, never a release ID.
  if (
    writable &&
    !filters &&
    type &&
    (type === "movie" || season) &&
    titleMatches > 0 &&
    status === "found"
  ) {
    if (operations.has("metadata")) {
      const meta = await operations
        .run("metadata", { type, tmdbId })
        .catch(() => null);
      if (!meta?.title || titleWords(meta.title) !== title)
        return { ...result, identityUnconfirmed: true };
    }
    // Bind the exact connection before approval. A later default change must
    // never redirect an approved order to another account.
    const config = await request("config").catch(() => null);
    const targets = Array.isArray(config?.storages)
      ? config.storages.filter((s) => !storageId || s?.id === storageId)
      : [];
    const target = targets.length === 1 ? targets[0] : undefined;
    if (
      !validRun(target?.id) ||
      !/^[a-z0-9_-]{1,24}$/.test(label(target.brand)) ||
      !matchingChannels.has(target.brand)
    )
      return { ...result, driveUnconfirmed: true };
    result.drive = target.brand;
    if (selections.size >= 64)
      selections.delete(selections.keys().next().value);
    result.selection = randomUUID();
    selections.set(result.selection, {
      input,
      drive: result.drive,
      storageId: target.id,
      expires: Date.now() + 600000,
    });
  }
  return result;
}

function selectedWork(args, input) {
  const selected = selections.get(args.selection);
  if (
    !selected ||
    args.drive !== selected.drive ||
    selected.expires <= Date.now() ||
    JSON.stringify(selected.input) !== JSON.stringify(input)
  )
    return;
  return selected;
}

async function acquire(args, input) {
  const selected = selectedWork(args, input);
  if (!selected) return { error: "invalid_or_used_selection" };
  // Invalidate all previews of this work before dispatch, including on transport failure.
  for (const [key, { input: other }] of selections) {
    if (
      other.tmdbId === input.tmdbId &&
      other.type === input.type &&
      other.season === input.season
    )
      selections.delete(key);
  }
  const data = await request("acquire", {
    ...input,
    storageId: selected.storageId,
  });
  if (data.error) return data;
  if (
    ![
      "requested",
      "already_tracked",
      "reserved",
      "dispatched_to_peer",
      "queued_waiting_for_peer",
      "already_running_on_peer",
      "already_queued",
      "unsupported",
    ].includes(data.status)
  )
    throw new Error("Unknown submission");
  return {
    status: data.status,
    runId: validRun(data.workflowRunId) ? data.workflowRunId : null,
  };
}

const operations = mediaryOperations({
  admin,
  base,
  tool,
  string,
  positive,
  identity,
  request,
  label,
  work,
  count,
  search,
  storageId,
});
tools.push(...operations.tools);
const movieConfig = loadMovieConfig(process.env.MEDIARY_MOVIE_CONFIG);
let movies;
if (
  movieConfig &&
  writable &&
  operations.has("metadata") &&
  operations.has("organize_apply")
) {
  movies = movieWorkflow({
    config: movieConfig,
    run,
    acquire,
    selected: selectedWork,
  });
  const movie = {
    query: string,
    tmdbId: positive,
    year: { type: "integer", minimum: 1870, maximum: 9999 },
    drive: string,
  };
  tools.push(
    tool(
      "movie_order",
      "After approval, order one movie, add a new STRM/NFO for its single retained video and refresh only the configured Emby folder. Never retry.",
      { ...movie, selection: string },
      [...Object.keys(movie), "selection"]
    ),
    tool(
      "movie_status",
      "Read the saved movie receipt, waiting up to ten seconds. Does not restart work.",
      { tmdbId: positive },
      ["tmdbId"]
    ),
    tool(
      "movie_resume",
      "After approval, continue publishing the saved movie to the configured Emby folder. Never orders again.",
      movie,
      Object.keys(movie)
    )
  );
}

async function run(name, args) {
  if (!tools.some((t) => t.name === name)) return { error: "unsupported_tool" };
  if (operations.has(name)) return operations.run(name, args);
  if (movies && name.startsWith("movie_")) {
    const keys = tools.find((t) => t.name === name).inputSchema.required;
    if (
      !validId(args.tmdbId) ||
      Object.keys(args).length !== keys.length ||
      !keys.every((k) => Object.hasOwn(args, k))
    )
      return { error: "invalid_work" };
    if (name === "movie_status") return movies.status(args.tmdbId, true);
    if (
      !label(args.query) ||
      label(args.query) !== args.query ||
      !Number.isInteger(args.year) ||
      args.year < 1870 ||
      args.year > 9999 ||
      args.drive !== movieConfig.drive
    )
      return { error: "invalid_work" };
    return movies.start(args, name === "movie_resume");
  }
  if (name === "search" || name === "acquire") {
    if (
      Object.keys(args).some(
        (key) =>
          !Object.hasOwn(identity, key) &&
          !(name === "acquire" && (key === "selection" || key === "drive"))
      )
    )
      return { error: "invalid_work" };
    const input = work(args);
    if (!input) return { error: "invalid_work" };
    if (
      movies &&
      name === "acquire" &&
      input.type === "movie" &&
      (await movies.status(input.tmdbId)).status !== "no_order"
    )
      return { error: "check_movie_status_do_not_retry" };
    return name === "search" ? search(input) : acquire(args, input);
  }
  if (name === "evidence") {
    if (!validRun(args.runId)) return { error: "invalid_run" };
    const data = await request(
      "discovery?runId=" + encodeURIComponent(args.runId)
    );
    if (data.error) return data;
    if (!Array.isArray(data.attempts)) throw new Error("Invalid evidence");
    const rows = data.attempts;
    return {
      attempts: rows.length,
      kept: keptCount(rows),
      retained: rows.some(
        (a) =>
          a.status === "succeeded" &&
          validId(a.kept) &&
          count(a.materialized) &&
          a.materialized >= a.kept
      ),
    };
  }
  if (name === "library" && args.tmdbId !== undefined && !validId(args.tmdbId))
    return { error: "invalid_work" };
  const data = await request(
    name === "library" && storageId
      ? "library?storageId=" + encodeURIComponent(storageId)
      : name
  );
  if (data.error) return data;
  const rows = name === "library" ? data.items : data.active;
  if (!Array.isArray(rows)) throw new Error("Invalid inventory");
  const filtered = rows.filter((row) =>
    name === "library"
      ? !args.tmdbId || Number(row.tmdbId) === args.tmdbId
      : !storageId || row.connectedStorageId === storageId
  );
  const items = filtered.slice(0, 20).map((row) => {
    const common = {
      title: label(row.title),
      season: count(row.seasonNumber) ? row.seasonNumber : null,
      status: label(row.status),
    };
    if (name === "activity")
      return {
        ...common,
        runId: validRun(row.workflowRunId) ? row.workflowRunId : null,
      };
    return {
      ...common,
      tmdbId: validId(Number(row.tmdbId)) ? Number(row.tmdbId) : null,
      type: label(row.type),
      obtained: count(row.obtainedCount) ? row.obtainedCount : null,
      missingAired: Array.isArray(row.missingAired)
        ? row.missingAired.slice(0, 20).map(label)
        : null,
      missingCount: Array.isArray(row.missingAired)
        ? row.missingAired.length
        : null,
    };
  });
  return {
    items,
    omitted: filtered.length - items.length,
    ...(name === "activity" && !storageId && Array.isArray(data.recent)
      ? {
          recent: data.recent.slice(0, 20).map((r) => ({
            kind: label(r.kind),
            title: label(r.title),
            at: label(r.createdAt),
          })),
        }
      : {}),
  };
}

await serveTools("mediary", tools, run, (name) => ({
  error:
    name === "movie_order" || name === "movie_resume"
      ? "check_movie_status_do_not_retry"
      : name === "acquire"
        ? "submission_unknown_check_activity_do_not_retry"
        : operations.writes.has(name)
          ? "outcome_unknown_check_state_do_not_retry"
          : "mediary_unavailable",
}));

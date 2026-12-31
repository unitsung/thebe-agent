import { readFileSync, statSync } from "node:fs";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { movieName } from "./mediary-library.mjs";

const video = /\.(?:mkv|mp4|m4v|webm|mov|avi|ts)$/i;
const segment = (s) =>
  typeof s === "string" &&
  s.length > 0 &&
  !/[/\\%?#\p{Cc}\p{Bidi_Control}]/u.test(s) &&
  s !== "." &&
  s !== "..";

export function keptCount(rows) {
  if (!rows.length) return null;
  let total = 0;
  for (const { status, materialized, kept } of rows) {
    // Mediary leaves kept unset on failed candidates that produced no files.
    if (status === "failed" && materialized === 0 && kept === null) continue;
    if (
      !Number.isSafeInteger(kept) ||
      kept < 0 ||
      !Number.isSafeInteger(total + kept)
    )
      return null;
    total += kept;
  }
  return total;
}

async function read(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return;
    throw e;
  }
}

// A crash during a write leaves a reservation, never permission to retry.
async function record(path, value) {
  try {
    await writeFile(path, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    return true;
  } catch (e) {
    if (e.code === "EEXIST") return false;
    throw e;
  }
}

function origin(raw) {
  const u = new URL(raw);
  if (
    !["http:", "https:"].includes(u.protocol) ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    u.pathname !== "/"
  )
    throw Error("Expected a private service origin");
  return u;
}

function movieServices(c) {
  const openlist = origin(c.openlist);
  const emby = origin(c.emby);
  const endpoint = "/emby/Users/" + c.user + "/Items";
  const folder = c.embyFolder;
  const movies =
    process.env.MEDIARY_OPENLIST_ROOT.replace(/\/+$/, "") + "/Movies";
  async function list(path) {
    const response = await fetch(new URL("/api/fs/list", openlist), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: {
        "content-type": "application/json",
        Authorization: c.openlistKey,
      },
      body: JSON.stringify({ path, page: 1, per_page: 100, refresh: true }),
    });
    if (!response.ok) throw Error("OpenList unavailable");
    const { code, data } = await response.json();
    const rows = data?.content ?? [];
    if (
      code !== 200 ||
      !Array.isArray(rows) ||
      rows.length > 100 ||
      rows.length !== data?.total ||
      !rows.every((x) => segment(x?.name) && typeof x.is_dir === "boolean")
    )
      throw Error("Incomplete directory");
    return rows;
  }
  async function request(path, params = {}, method = "GET") {
    const u = new URL(path, emby);
    u.search = new URLSearchParams(params);
    const r = await fetch(u, {
      method,
      headers: { "X-Emby-Token": c.embyKey },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw Error("Emby unavailable");
    if (method === "GET") return r.json();
    await r.body?.cancel();
  }
  async function verifyFolder() {
    const item = await request(endpoint + "/" + c.folderId, { Fields: "Path" });
    if (
      item.Type !== "Folder" ||
      item.Path !== folder ||
      item.Id !== c.folderId
    )
      throw Error("Unexpected library folder");
  }
  async function holdings(work) {
    const page = await request(endpoint, {
      SearchTerm: work.query,
      Recursive: true,
      IncludeItemTypes: "Movie,Video",
      Fields: "Path,ProviderIds",
      Limit: 5,
    });
    if (
      !Array.isArray(page.Items) ||
      page.Items.length !== page.TotalRecordCount
    )
      throw Error("Incomplete holdings");
    return page.Items;
  }
  return {
    async ready(work) {
      await verifyFolder();
      if ((await holdings(work)).length) return false;
      return !(await list(movies)).some((row) =>
        row.name.includes("{tmdb-" + work.tmdbId + "}")
      );
    },
    async locate(work) {
      const expected =
        work.query + " (" + work.year + ") {tmdb-" + work.tmdbId + "}";
      const folders = (await list(movies)).filter((row) =>
        row.name.includes("{tmdb-" + work.tmdbId + "}")
      );
      if (!folders.length) return;
      if (
        folders.length !== 1 ||
        !folders[0].is_dir ||
        folders[0].name !== expected
      )
        throw Error("Ambiguous movie folder");
      const path = movies + "/" + expected;
      const files = await list(path);
      if (files.some((f) => f.is_dir)) throw Error("Nested movie folder");
      const videos = files.filter((f) => video.test(f.name));
      if (!videos.length) return;
      if (
        videos.length !== 1 ||
        !Number.isSafeInteger(videos[0].size) ||
        videos[0].size <= 0
      )
        throw Error("Ambiguous movie file");
      return { source: path + "/" + videos[0].name, size: videos[0].size };
    },
    async refresh() {
      await verifyFolder();
      await request(
        "/emby/Items/" + c.folderId + "/Refresh",
        {
          Recursive: true,
          ReplaceAllMetadata: false,
          ReplaceAllImages: false,
          MetadataRefreshMode: "Default",
          ImageRefreshMode: "Default",
        },
        "POST"
      );
    },
    async indexed(work, entry, link) {
      const items = await holdings(work);
      if (!items.length) return;
      if (items.length !== 1 || !/^\d+$/.test(items[0].Id))
        throw Error("Ambiguous movie");
      const item = await request(endpoint + "/" + items[0].Id, {
        Fields: "MediaSources,Path,ProviderIds",
      });
      if (
        item.Id !== items[0].Id ||
        item.Name !== work.query ||
        !["Movie", "Video"].includes(item.Type) ||
        item.Path !== folder + "/" + entry ||
        Number(item.ProviderIds?.Tmdb) !== work.tmdbId ||
        (item.ProductionYear != null && item.ProductionYear !== work.year) ||
        item.MediaSources?.length !== 1 ||
        item.MediaSources[0]?.Path !== link
      )
        throw Error("Wrong indexed source");
      return item.Id;
    },
  };
}

export function movieWorkflow({
  config,
  run,
  acquire,
  selected,
  services = movieServices(config),
}) {
  const root = process.env.MEDIARY_STRM_ROOT;
  const jobs = new Map();
  const journal = (id) => join(config.stateDir, String(id));
  const scope = JSON.stringify([
    config.drive,
    config.storageId,
    config.openlist,
    process.env.MEDIARY_OPENLIST_ROOT,
    root,
    config.emby,
    config.user,
    config.folderId,
    config.embyFolder,
  ]);
  const same = (a, b) =>
    a.query === b.query &&
    a.tmdbId === b.tmdbId &&
    a.year === b.year &&
    a.drive === b.drive;
  const identity = (w) => ({ tmdbId: w.tmdbId, type: "movie" });
  const name = (w) => movieName(w.query, w.year, w.tmdbId);
  const target = (w) => name(w) + "/" + name(w) + ".strm";
  async function checkMetadata(w) {
    const m = await run("metadata", identity(w));
    if (
      m.tmdbId !== w.tmdbId ||
      m.title !== w.query ||
      m.type !== "movie" ||
      m.year !== w.year
    )
      throw Error("Mismatched work");
    return m;
  }
  async function locate(w, runId) {
    const evidence = await run("evidence", { runId });
    if (evidence.error) throw Error("Unavailable run");
    if (!evidence.retained) return;
    const m = await checkMetadata(w);
    if (m.state !== "acquired" || m.acquiring) return;
    if (evidence.kept !== 1) throw Error("Incomplete file counts");
    return services.locate(w);
  }

  async function publish(w, folder, file) {
    const path = target(w);
    const planned = await read(join(folder, "entry.json"));
    if (!planned) {
      const preview = await run("organize_preview", {
        source: file.source,
        ...identity(w),
      });
      if (
        !preview.selection ||
        preview.source !== file.source ||
        preview.size !== file.size ||
        preview.target !== path ||
        !preview.nfo
      )
        return "review_source";
      if (!(await record(join(folder, "entry.json"), file)))
        return "review_entry";
      const made = await run("organize_apply", {
        selection: preview.selection,
        source: preview.source,
        target: path,
      });
      if (
        made.status !== "created" ||
        made.target !== path ||
        !made.nfo ||
        made.size !== file.size
      )
        return "review_entry";
    } else if (planned.source !== file.source || planned.size !== file.size)
      return "review_source";
    const local = join(root, path);
    if ((await realpath(local)) !== local || !(await lstat(local)).isFile())
      return "review_entry";
    const link = (await readFile(local, "utf8")).trim();
    const url = new URL(link);
    if (
      url.origin !== new URL(process.env.MEDIARY_OPENLIST_PLAYER).origin ||
      decodeURIComponent(url.pathname) !== "/p" + file.source ||
      !url.searchParams.get("sign")
    )
      return "review_entry";
    const nfo = local.slice(0, -5) + ".nfo";
    if (
      (await realpath(nfo)) !== nfo ||
      !(await readFile(nfo, "utf8")).includes(
        'type="tmdb" default="true">' + w.tmdbId + "</uniqueid>"
      )
    )
      return "review_entry";
    const indexed = () => services.indexed(w, path, link);
    let item = await indexed();
    if (
      !item &&
      (await record(join(folder, "refresh.json"), { requestedAt: Date.now() }))
    )
      await services.refresh();
    for (let i = 0; !item && i < 15; i++) {
      await delay(2000);
      item = await indexed();
    }
    if (!item) return "index_pending";
    await record(join(folder, "indexed.json"), {
      itemId: item,
      size: file.size,
    });
    return "indexed";
  }

  function follow(w, folder, runId) {
    if (jobs.get(w.tmdbId)?.active) return;
    const job = { active: true, status: "transferring" };
    jobs.set(w.tmdbId, job);
    job.done = (async () => {
      for (let i = 0; i < 45; i++) {
        const file = await locate(w, runId);
        if (file) {
          job.status = "publishing";
          job.status = await publish(w, folder, file);
          return;
        }
        await delay(4000);
      }
      job.status = "transfer_pending";
    })()
      .catch(() => {
        job.status = "review_required";
      })
      .finally(() => {
        job.active = false;
      });
  }

  async function status(id, wait = false) {
    const folder = journal(id);
    const order = await read(join(folder, "order.json"));
    if (!order) {
      try {
        await lstat(folder);
        return { status: "submission_unconfirmed" };
      } catch (e) {
        if (e.code === "ENOENT") return { status: "no_order" };
        throw e;
      }
    }
    if (order.scope !== scope || order.work?.tmdbId !== id)
      return { status: "configuration_changed" };
    const result = { ...order.work };
    const receipt = await read(join(folder, "receipt.json"));
    if (!receipt?.runId) return { ...result, status: "submission_unconfirmed" };
    const job = jobs.get(id);
    if (wait && job?.active)
      await Promise.race([job.done, delay(10000, undefined, { ref: false })]);
    const indexed = await read(join(folder, "indexed.json"));
    if (indexed)
      return {
        ...result,
        status: "indexed",
        size: indexed.size,
        itemId: indexed.itemId,
      };
    return { ...result, status: job?.status ?? "resume_required" };
  }
  async function start(args, resume = false) {
    const { tmdbId, query, year, drive } = args;
    const work = { tmdbId, query, year, drive };
    const folder = journal(tmdbId);
    const previous = await status(tmdbId);
    if (resume) {
      if (
        !same(previous, work) ||
        ![
          "resume_required",
          "index_pending",
          "transfer_pending",
          "review_required",
        ].includes(previous.status)
      )
        return previous;
      const receipt = await read(join(folder, "receipt.json"));
      follow(work, folder, receipt.runId);
      return status(tmdbId);
    }
    if (previous.status !== "no_order") return previous;
    const input = { query, type: "movie", tmdbId, season: undefined };
    const choice = selected(args, input);
    if (
      !choice ||
      choice.storageId !== config.storageId ||
      drive !== config.drive
    )
      return { error: "invalid_or_used_selection" };
    const metadata = await checkMetadata(work);
    if (
      metadata.state !== "untracked" ||
      metadata.acquiring ||
      !segment(query) ||
      !name(work) ||
      (await realpath(root)) !== root ||
      (await lstat(join(root, name(work))).then(
        () => true,
        (e) => {
          if (e.code === "ENOENT") return false;
          throw e;
        }
      )) ||
      !(await services.ready(work))
    )
      return { status: "review_existing" };
    await mkdir(config.stateDir, { recursive: true, mode: 0o700 });
    if ((await realpath(config.stateDir)) !== config.stateDir)
      throw Error("Unsafe state directory");
    await mkdir(folder, { mode: 0o700 });
    if (!(await record(join(folder, "order.json"), { work, scope })))
      return { status: "submission_unconfirmed" };
    const receipt = await acquire(args, input);
    if (receipt.status !== "requested" || !receipt.runId)
      return { ...work, status: "submission_unconfirmed" };
    await record(join(folder, "receipt.json"), { runId: receipt.runId });
    follow(work, folder, receipt.runId);
    return { ...work, status: "transferring" };
  }
  return { status, start };
}

export function loadMovieConfig(path) {
  if (!path) return;
  if (!isAbsolute(path) || (statSync(path).mode & 0o077) !== 0)
    throw Error("Expected private movie configuration");
  const c = JSON.parse(readFileSync(path, "utf8"));
  if (
    ![
      "drive",
      "storageId",
      "user",
      "folderId",
      "stateDir",
      "embyFolder",
      "openlistKey",
      "embyKey",
    ].every((k) => typeof c[k] === "string" && c[k].trim()) ||
    !isAbsolute(c.stateDir) ||
    c.stateDir === "/" ||
    !isAbsolute(c.embyFolder) ||
    c.embyFolder === "/" ||
    !/^\d+$/.test(c.folderId) ||
    !/^[a-zA-Z0-9_-]+$/.test(c.user)
  )
    throw Error("Invalid movie configuration");
  return c;
}

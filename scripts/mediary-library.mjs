import { randomUUID } from "node:crypto";
import { mkdir, realpath, lstat, readFile, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
const bad = { error: "invalid_source_or_identity" };
const clean = (s) =>
  s
    .normalize("NFC")
    .replace(/[<>:"/\\|?*\p{Cc}\p{Bidi_Control}]/gu, " ")
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, 60)
    .trim();
const pad = (n) => String(n).padStart(2, "0");
export function movieName(title, year, id) {
  const name = clean(title);
  return name ? name + " (" + year + ") [tmdbid-" + id + "]" : "";
}
const exists = async (p) =>
  lstat(p).then(
    () => true,
    (e) => {
      if (e.code === "ENOENT") return false;
      throw e;
    }
  );
const xml = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

export function registerLibrary({ add, positive, string, identity, metadata }) {
  const env = process.env;
  if (
    !env.MEDIARY_STRM_ROOT ||
    !env.MEDIARY_OPENLIST_ROOT ||
    !env.MEDIARY_OPENLIST_API ||
    !env.MEDIARY_OPENLIST_KEY ||
    !env.MEDIARY_OPENLIST_PLAYER
  )
    return;
  const root = resolve(env.MEDIARY_STRM_ROOT),
    prefix = env.MEDIARY_OPENLIST_ROOT.replace(/\/+$/, "");
  const api = new URL(env.MEDIARY_OPENLIST_API),
    player = new URL(env.MEDIARY_OPENLIST_PLAYER);
  if (
    root === "/" ||
    !prefix.startsWith("/") ||
    [api, player].some(
      (u) =>
        !["http:", "https:"].includes(u.protocol) ||
        u.username ||
        u.password ||
        u.search ||
        u.hash ||
        u.pathname !== "/"
    )
  )
    throw Error("Invalid library configuration");
  const plans = new Map();
  const source = { type: "string", maxLength: 768 };
  function invalidPath(path) {
    return (
      !path.startsWith(prefix + "/") ||
      /[\\?#%]|\p{Cc}|\p{Bidi_Control}/u.test(path) ||
      path
        .slice(1)
        .split("/")
        .some((s) => !s || s === "." || s === "..") ||
      !/\.(mp4|mkv|mov|m4v|webm|avi|ts)$/i.test(path)
    );
  }
  async function inspect(path) {
    if (invalidPath(path)) return;
    const res = await fetch(new URL("/api/fs/get", api), {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: env.MEDIARY_OPENLIST_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify({ path }),
    });
    if (!res.ok) throw Error("OpenList unavailable");
    const { data: f, code } = await res.json();
    if (
      code !== 200 ||
      f?.is_dir !== false ||
      f.name !== basename(path) ||
      !Number.isSafeInteger(f.size) ||
      f.size <= 0
    )
      return;
    // Only persist non-expiring signed proxy links, never a temporary CDN URL.
    if (!/^[a-zA-Z0-9_=-]+:0$/.test(f.sign)) return;
    const url = new URL(
      "/p" + path.split("/").map(encodeURIComponent).join("/"),
      player
    );
    url.searchParams.set("sign", f.sign);
    const r = await fetch(url, {
      redirect: "error",
      headers: { Range: "bytes=0-31" },
      signal: AbortSignal.timeout(15000),
    });
    await r.body?.cancel();
    if (
      r.status !== 206 ||
      r.headers.get("content-range") !== "bytes 0-31/" + f.size
    )
      return;
    return { link: url.href, size: f.size, modified: f.modified };
  }
  add(
    "organize_preview",
    "Preview one OpenList video as a new STRM. Pass a verified TMDB identity for NFO, or omit identity for an unclassified clip. Does not move originals.",
    {
      source,
      type: identity.type,
      tmdbId: positive,
      season: positive,
      episode: positive,
    },
    ["source"],
    async (a) => {
      if (
        invalidPath(a.source) ||
        !!a.type !== !!a.tmdbId ||
        (a.type === "tv" ? !a.season || !a.episode : a.season || a.episode)
      )
        return bad;
      const original = await inspect(a.source);
      if (!original)
        return { error: "source_missing_or_not_durably_streamable" };
      let name = clean(basename(a.source, extname(a.source))),
        nfo;
      if (a.type) {
        const item = await metadata(a);
        if (item.error) return item;
        if (!item.title || !item.year) return bad;
        const episode = a.type === "tv";
        const title = clean(item.title);
        if (!title) return bad;
        name =
          movieName(item.title, item.year, a.tmdbId) +
          (episode ? " S" + pad(a.season) + "E" + pad(a.episode) : "");
        const tag = episode ? "episodedetails" : "movie";
        const info = episode
          ? "<showtitle>" +
            xml(item.title) +
            "</showtitle><season>" +
            a.season +
            "</season><episode>" +
            a.episode +
            "</episode>"
          : "<title>" +
            xml(item.title) +
            "</title><year>" +
            item.year +
            '</year><uniqueid type="tmdb" default="true">' +
            a.tmdbId +
            "</uniqueid>";
        nfo =
          '<?xml version="1.0" encoding="UTF-8"?>\n<' +
          tag +
          ">" +
          info +
          "</" +
          tag +
          ">\n";
      }
      if (!name || Buffer.byteLength(name) > 245) return bad;
      const folder = join(root, name);
      if ((await realpath(root)) !== root || (await exists(folder)))
        return { error: "target_exists_or_unsafe" };
      if (plans.size >= 64) plans.delete(plans.keys().next().value);
      const selection = randomUUID(),
        target = name + "/" + name + ".strm";
      plans.set(selection, {
        original,
        source: a.source,
        folder,
        target,
        nfo,
        expires: Date.now() + 600000,
      });
      return {
        selection,
        source: a.source,
        target,
        nfo: !!nfo,
        size: original.size,
      };
    }
  );
  const target = { type: "string", maxLength: 512 };
  add(
    "organize_apply",
    "After approval create only the previewed directory, STRM and optional NFO. Never replace or delete. Do not retry uncertain outcomes.",
    { selection: string, source, target },
    ["selection", "source", "target"],
    async (a) => {
      const p = plans.get(a.selection);
      if (
        !p ||
        p.expires <= Date.now() ||
        p.target !== a.target ||
        p.source !== a.source
      )
        return { error: "invalid_or_used_selection" };
      plans.delete(a.selection);
      const current = await inspect(p.source);
      if (!current || JSON.stringify(current) !== JSON.stringify(p.original))
        return { error: "source_changed" };
      if ((await realpath(root)) !== root || (await exists(p.folder)))
        return { error: "target_exists_or_unsafe" };
      await mkdir(p.folder, { mode: 0o750 });
      const dest = join(root, p.target),
        options = { flag: "wx", mode: 0o640 };
      if (p.nfo) await writeFile(dest.slice(0, -5) + ".nfo", p.nfo, options);
      await writeFile(dest, current.link + "\n", options);
      if ((await readFile(dest, "utf8")).trim() !== current.link)
        throw Error("Unverified output");
      return {
        status: "created",
        target: p.target,
        nfo: !!p.nfo,
        size: current.size,
      };
    },
    true
  );
}

import type { AdminApi, Json } from "../../shared/types.ts";
import { field } from "../tasks/catalog.ts";

export const libraries = {
  seerr: "Seerr",
  radarr: "Radarr",
  sonarr: "Sonarr",
};
export type Library = keyof typeof libraries;
export type CloudType = "115" | "quark";

/** The service accepted the call but did not confirm the change. */
export class Unconfirmed extends Error {}

// Release and share names often carry site addresses. Keep the name, drop the link.
function label(value: unknown) {
  return typeof value === "string"
    ? value
        .replace(/(?:https?:\/\/|magnet:)\S+/gi, "")
        .replace(/[\p{Cc}\p{Cf}]/gu, "")
        .trim()
        .slice(0, 250)
    : "";
}
const text = (value: unknown) => (typeof value === "string" ? value : "");
const count = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
const list = (value: unknown): Json[] => {
  if (!Array.isArray(value)) throw new Error("Unavailable");
  return value.map(field);
};
function confirm(receipt: Json) {
  if (receipt.ok !== true) throw new Unconfirmed();
}
function failedSource(data: Json, source: string) {
  const message = field(data.errors)[source];
  if (message) throw new Error(label(message) || "Unavailable");
}

export async function availableSources(api: AdminApi) {
  const [personal, resources] = await Promise.allSettled([
    api("/v1/personal/status"),
    api("/v1/resources/search"),
  ]);
  if (personal.status === "rejected" && resources.status === "rejected")
    throw personal.reason;
  const arr =
    personal.status === "fulfilled" ? field(personal.value.configured) : {};
  const search =
    resources.status === "fulfilled" ? field(resources.value.configured) : {};
  return {
    libraries: (Object.keys(libraries) as Library[]).filter(
      (key) => arr[key] === true
    ),
    torrent: search.prowlarr === true,
    mediary: arr.mediary === true,
    drive: search.cloudsaver === true,
    music: search.sqmusic === true,
  };
}
export type Sources = Awaited<ReturnType<typeof availableSources>>;

export async function searchLibrary(
  api: AdminApi,
  service: Library,
  query: string
) {
  const data = await api(
    "/v1/personal/arr/search?service=" +
      service +
      "&q=" +
      encodeURIComponent(query)
  );
  return list(data.results).flatMap((row) => {
    const title = label(row.title);
    if (!title || (row.mediaType !== "movie" && row.mediaType !== "tv"))
      return [];
    return [
      {
        title,
        year: count(row.year),
        mediaType: row.mediaType as "movie" | "tv",
        inLibrary: row.inLibrary === true,
        // Sent back unchanged when adding; never rendered.
        item: row.raw ? field(row.raw) : { tmdbId: row.tmdbId, id: row.id },
      },
    ];
  });
}
export type LibraryItem = Awaited<ReturnType<typeof searchLibrary>>[number];

export async function libraryOptions(api: AdminApi, service: Library) {
  const data = await api("/v1/personal/arr/options?service=" + service);
  return {
    folders: list(data.rootFolders).map((row) => text(row.path)),
    profiles: list(data.qualityProfiles).map((row) => ({
      id: Number(row.id),
      name: label(row.name),
    })),
  };
}

export async function addToLibrary(
  api: AdminApi,
  service: Library,
  row: LibraryItem,
  target: { folder?: string; profile?: number }
) {
  confirm(
    await api("/v1/personal/arr/request", "POST", {
      service,
      mediaType: row.mediaType,
      item: row.item,
      ...(target.folder ? { rootFolderPath: target.folder } : {}),
      ...(target.profile ? { qualityProfileId: target.profile } : {}),
    })
  );
}

export async function searchTorrents(api: AdminApi, query: string) {
  const data = await api(
    "/v1/resources/search?source=prowlarr&limit=30&q=" +
      encodeURIComponent(query)
  );
  failedSource(data, "prowlarr");
  return list(data.prowlarr).flatMap((row) => {
    const title = label(row.title);
    const url = text(row.downloadUrl);
    if (!title || !url) return [];
    return [
      {
        title,
        url,
        indexer: label(row.indexer),
        quality: label(row.quality),
        size: count(row.sizeBytes),
        seeders: count(row.seeders),
      },
    ];
  });
}
export type Torrent = Awaited<ReturnType<typeof searchTorrents>>[number];

export async function downloadEngines(api: AdminApi) {
  const { engines } = await api("/v1/downloads?limit=1");
  if (!Array.isArray(engines)) throw new Error("Unavailable");
  return engines.filter(
    (engine): engine is "qbittorrent" | "aria2" =>
      engine === "qbittorrent" || engine === "aria2"
  );
}

export async function download(api: AdminApi, engine: string, url: string) {
  const receipt = await api("/v1/downloads", "POST", { urls: [url], engine });
  confirm(receipt);
  if (receipt.submitted !== 1) throw new Unconfirmed();
}

export async function searchDrive(api: AdminApi, query: string) {
  const data = await api(
    "/v1/resources/search?source=cloudsaver&q=" + encodeURIComponent(query)
  );
  failedSource(data, "cloudsaver");
  return list(data.cloudsaver).flatMap((row) => {
    const title = label(row.title);
    const shareCode = text(row.shareCode);
    if (
      !title ||
      !shareCode ||
      (row.cloudType !== "115" && row.cloudType !== "quark")
    )
      return [];
    return [
      {
        title,
        shareCode,
        receiveCode: text(row.receiveCode),
        cloudType: row.cloudType as CloudType,
        size: label(row.fileSize),
        channel: label(row.channel),
      },
    ];
  });
}
export type Share = Awaited<ReturnType<typeof searchDrive>>[number];

export async function shareFiles(api: AdminApi, share: Share) {
  const data = await api("/v1/personal/cloudsaver/share-info", "POST", {
    cloudType: share.cloudType,
    shareCode: share.shareCode,
    receiveCode: share.receiveCode,
  });
  return {
    receiveCode: text(data.receiveCode),
    files: list(data.files).map((row) => ({
      ...row,
      fileId: text(row.fileId),
      name: label(row.fileName) || text(row.fileId),
    })),
  };
}
export type ShareContent = Awaited<ReturnType<typeof shareFiles>>;

export async function driveFolders(
  api: AdminApi,
  cloudType: CloudType,
  parent: string
) {
  const data = await api(
    "/v1/personal/cloudsaver/folders?cloudType=" +
      cloudType +
      "&parentCid=" +
      encodeURIComponent(parent)
  );
  return list(data.folders).map((row) => ({
    id: text(row.cid),
    name: label(row.name) || text(row.cid),
  }));
}

export async function saveShare(
  api: AdminApi,
  share: Share,
  content: ShareContent,
  fileIds: string[],
  folderId: string
) {
  confirm(
    await api("/v1/personal/cloudsaver/save", "POST", {
      cloudType: share.cloudType,
      shareCode: share.shareCode,
      receiveCode: content.receiveCode,
      folderId,
      files: content.files
        .filter((file) => fileIds.includes(file.fileId))
        .map(({ name: _name, ...file }) => file),
    })
  );
}

export async function musicPlatforms(api: AdminApi) {
  const { plugins } = await api("/v1/resources/sqmusic/plugins");
  return list(
    Array.isArray(plugins) ? plugins : field(plugins).plugins
  ).flatMap((row) =>
    text(row.value)
      ? [{ value: text(row.value), label: label(row.label) || text(row.value) }]
      : []
  );
}

export type MusicKind = "song" | "album";
export async function searchMusic(
  api: AdminApi,
  platform: string,
  kind: MusicKind,
  query: string
) {
  const data = await api(
    "/v1/resources/search?source=sqmusic&limit=30&plugin=" +
      encodeURIComponent(platform) +
      "&kind=" +
      kind +
      "&q=" +
      encodeURIComponent(query)
  );
  failedSource(data, "sqmusic");
  const items = field(field(data.sqmusic).items);
  return list(kind === "song" ? items.songs : items.albums).flatMap((row) => {
    const name = label(row.name);
    const id = text(row.id);
    if (!name || !id) return [];
    return [
      {
        id,
        name,
        // The download call replays this search to find the same record.
        platform,
        kind,
        query,
        artists: Array.isArray(row.artists)
          ? row.artists.map(label).filter(Boolean).join(" / ")
          : "",
        album: label(row.album),
        songCount: count(row.songCount),
        qualities: Array.isArray(row.qualities)
          ? row.qualities.map(label).filter(Boolean)
          : [],
      },
    ];
  });
}
export type Music = Awaited<ReturnType<typeof searchMusic>>[number];

/** Returns whether SQMusic already lists the new task. */
export async function downloadMusic(
  api: AdminApi,
  music: Music,
  quality?: string
) {
  const receipt = await api("/v1/resources/sqmusic/download", "POST", {
    plugin: music.platform,
    id: music.id,
    query: music.query,
    kind: music.kind,
    ...(quality ? { quality } : {}),
  });
  confirm(receipt);
  return field(receipt.result).verified === true;
}

export async function musicTasks(api: AdminApi) {
  const data = await api("/v1/resources/sqmusic/tasks");
  if (data.configured !== true) return;
  return list(data.tasks).map((row) => ({
    id: String(row.id ?? ""),
    song: label(row.song),
    artist: label(row.artist),
    status: label(row.status),
    message: label(row.message),
  }));
}

const POSTER = /^[A-Za-z0-9_-]{1,120}\.(?:jpg|jpeg|png|webp)$/i;
export const posterPath = (file: string) =>
  "/v1/personal/mediary/poster/w342/" + file;

function mediaryTitles(data: Json) {
  return list(data.items).flatMap((row) => {
    const title = label(row.title);
    const tmdbId = count(row.tmdbId);
    if (!title || !tmdbId) return [];
    const file = text(row.poster);
    return [
      {
        tmdbId,
        title,
        type: row.type === "movie" ? ("movie" as const) : ("tv" as const),
        year: count(row.year),
        overview: label(row.overview),
        poster: POSTER.test(file) ? file : undefined,
        inLibrary: row.inLibrary === true,
        orderable: row.orderable === true,
        status: label(row.status),
        seasons: Array.isArray(row.seasons)
          ? row.seasons.map(Number).filter((n) => n > 0)
          : [],
      },
    ];
  });
}
export type MediaryTitle = ReturnType<typeof mediaryTitles>[number];

export async function searchMediary(api: AdminApi, query: string) {
  const data = await api(
    "/v1/personal/mediary/search?q=" + encodeURIComponent(query)
  );
  const titles = mediaryTitles(data);
  if (!titles.length && data.warning) throw new Error(label(data.warning));
  return titles;
}

export async function mediaryLibrary(api: AdminApi) {
  return mediaryTitles(await api("/v1/personal/mediary/library"));
}

/** Returns 巡影's own wording for what happened. */
export async function orderTitle(
  api: AdminApi,
  work: MediaryTitle,
  season?: number
) {
  const receipt = await api("/v1/personal/mediary/acquire", "POST", {
    tmdbId: work.tmdbId,
    type: work.type,
    title: work.title,
    ...(season ? { season } : {}),
  });
  confirm(receipt);
  if (receipt.status === "unsupported" || receipt.status === "not_found")
    throw new Error(label(receipt.message) || "Unavailable");
  return label(receipt.message);
}

import { containsCredential } from "../../../../src/agent/security/redaction.ts";
import type { AdminApi, Json } from "../../shared/types.ts";
import { field } from "../tasks/catalog.ts";

export type ResourceProps = {
  apiCall: AdminApi;
  paused: boolean;
  onPair: () => void;
};
export type LanguageCopy = (zh: string, en: string) => string;
export const mediaProviders = {
  radarr: "Radarr",
  sonarr: "Sonarr",
  seerr: "Seerr",
  autobangumi: "AutoBangumi",
  cloudsaver: "CloudSaver",
};
export type Provider = keyof typeof mediaProviders;
export type Category = "movies" | "tv" | "files" | "downloads";
export type MediaItem = {
  title: string;
  category: Category;
  year?: number;
  inLibrary?: boolean;
};
export function appLink(category: Category) {
  switch (category) {
    case "movies":
      return "thebe://library?category=movies";
    case "tv":
      return "thebe://library?category=tv";
    case "files":
      return "thebe://library?category=files";
    case "downloads":
      return "thebe://downloads/list";
    default:
      throw new Error("Unsupported category");
  }
}

export function cleanText(raw: unknown) {
  if (
    typeof raw !== "string" ||
    raw.length > 250 ||
    !raw.trim() ||
    /[\p{Cc}\p{Cf}]|:\/\/|magnet:|www\.|(?:密码|提取码|访问码|口令)\s*[:：]?\s*\S+|\b(?:password|passcode|token|secret|api[_-]?key)\b\s*[:=]/iu.test(
      raw
    ) ||
    containsCredential(raw)
  )
    return;
  return raw.trim();
}

export async function paired(api: AdminApi) {
  const { devices } = await api("/v1/push/devices");
  if (!Array.isArray(devices)) throw new Error("Unavailable");
  return devices.some(
    (d) =>
      typeof d?.registrationId === "string" &&
      !!d.registrationId &&
      /^(?:ios|ipados)$/i.test(d.platform) &&
      !d.revocation
  );
}
export async function services(api: AdminApi) {
  const configured = field((await api("/v1/personal/status")).configured);
  const options = Object.keys(mediaProviders) as Provider[];
  if (!options.some((key) => typeof configured[key] === "boolean"))
    throw new Error("Unavailable");
  return options.filter((key) => configured[key] === true);
}

// The Web Next search adapters return raw provider payloads and poster URLs.
// Only this small display projection may enter cards or the clipboard.
export async function searchMedia(
  api: AdminApi,
  provider: Provider,
  query: string
) {
  const input = cleanText(query);
  if (!input || !Object.hasOwn(mediaProviders, provider))
    throw new Error("Invalid search");
  const personal = provider === "cloudsaver" || provider === "autobangumi";
  const path = personal
    ? provider + "/search?"
    : "arr/search?service=" + provider + "&";
  const data = await api(
    "/v1/personal/" + path + "q=" + encodeURIComponent(input)
  );
  if (!Array.isArray(data.results)) throw new Error("Unavailable");
  const items: MediaItem[] = [];
  for (const raw of data.results) {
    const row: Json = field(raw);
    const title = cleanText(row.title);
    if (
      !title ||
      (!personal && row.mediaType !== "movie" && row.mediaType !== "tv")
    )
      continue;
    items.push({
      title,
      category:
        provider === "cloudsaver"
          ? "files"
          : provider === "autobangumi" || row.mediaType === "tv"
            ? "tv"
            : "movies",
      year:
        typeof row.year === "number" &&
        Number.isInteger(row.year) &&
        row.year > 1800 &&
        row.year < 3000
          ? row.year
          : undefined,
      inLibrary:
        !personal && typeof row.inLibrary === "boolean"
          ? row.inLibrary
          : undefined,
    });
  }
  return {
    items,
    hidden: data.results.length - items.length,
    more: data.hasMore === true,
  };
}

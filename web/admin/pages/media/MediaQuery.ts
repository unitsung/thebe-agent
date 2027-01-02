import { containsCredential } from "../../../../src/agent/security/redaction.ts";
import type { AdminApi } from "../../shared/types.ts";

export type ResourceProps = {
  apiCall: AdminApi;
  paused: boolean;
  onPair: () => void;
};
export type LanguageCopy = (zh: string, en: string) => string;
export type Category = "movies" | "tv" | "files" | "downloads";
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

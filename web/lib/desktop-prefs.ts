import * as z from "zod";
import type { Locale } from "../i18n/index.ts";
import { LocaleSchema, safeParseJson } from "./schemas.ts";

const TOKEN_KEY = "thebe.agent.token";
const LOCALE_KEY = "thebe.agent.locale";
export const DEFAULT_LOCALE: Locale = "zh";
const DOCK_PREFS_KEY = "thebe.desktop.dockPrefs.v1";
const RECENT_APPS_KEY = "thebe.desktop.recentApps.v1";
const CHAT_PREFS_KEY = "thebe.agent.chat";

/** Built-in desktop wallpapers; each id maps to a CSS background. */
export const WALLPAPERS = [
  "dusk",
  "aurora",
  "ocean",
  "graphite",
  "ember",
] as const;

export type WallpaperId = (typeof WALLPAPERS)[number];

/** Prefix that marks a wallpaper id as a user-provided image. */
export const CUSTOM_WALLPAPER_PREFIX = "custom:";

/**
 * A user wallpaper: either an `https:` image URL or a small inline data URL
 * produced by the local upload. Custom entries live in this browser only.
 */
export interface CustomWallpaper {
  id: string;
  name: string;
  url: string;
}

const CUSTOM_WALLPAPER_URL_MAX = 2_100_000;

export const CustomWallpaperSchema = z.object({
  id: z.string().min(1).max(60),
  name: z.string().min(1).max(60),
  url: z.string().min(1).max(CUSTOM_WALLPAPER_URL_MAX),
});

export const DEFAULT_DOCK_PREFS = {
  pinned: ["chat", "tickets", "skills", "settings"] as string[],
  showSearch: true,
  showDesktopButton: false,
  showRecent: true,
  maxRecent: 3,
  magnification: true,
  minimizeEffect: "genie" as const,
  wallpaper: "dusk" as string,
  customWallpapers: [] as CustomWallpaper[],
};

export const DockPrefsSchema = z.object({
  pinned: z.array(z.string()).catch([...DEFAULT_DOCK_PREFS.pinned]),
  showSearch: z.boolean().catch(DEFAULT_DOCK_PREFS.showSearch),
  showDesktopButton: z.boolean().catch(DEFAULT_DOCK_PREFS.showDesktopButton),
  showRecent: z.boolean().catch(DEFAULT_DOCK_PREFS.showRecent),
  maxRecent: z.number().int().min(1).max(5).catch(DEFAULT_DOCK_PREFS.maxRecent),
  magnification: z.boolean().catch(DEFAULT_DOCK_PREFS.magnification),
  minimizeEffect: z
    .enum(["genie", "scale"])
    .catch(DEFAULT_DOCK_PREFS.minimizeEffect),
  wallpaper: z.string().max(80).catch(DEFAULT_DOCK_PREFS.wallpaper),
  customWallpapers: z
    .array(CustomWallpaperSchema)
    .max(8)
    .catch(DEFAULT_DOCK_PREFS.customWallpapers),
});

/** Resolve a stored wallpaper id to a built-in variant or a custom image. */
export function resolveWallpaper(
  wallpaper: string,
  customWallpapers: CustomWallpaper[]
):
  | { kind: "builtin"; id: WallpaperId }
  | { kind: "custom"; wallpaper: CustomWallpaper } {
  if (wallpaper.startsWith(CUSTOM_WALLPAPER_PREFIX)) {
    const found = customWallpapers.find(
      (item) => `${CUSTOM_WALLPAPER_PREFIX}${item.id}` === wallpaper
    );
    if (found) return { kind: "custom", wallpaper: found };
  }
  const builtin = (WALLPAPERS as readonly string[]).includes(wallpaper)
    ? (wallpaper as WallpaperId)
    : "dusk";
  return { kind: "builtin", id: builtin };
}

export type DockPrefs = z.infer<typeof DockPrefsSchema>;

const RecentAppsSchema = z.array(z.string()).catch([]);

export const ChatTargetSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("main") }),
    z.object({ kind: z.literal("new") }),
    z.object({ kind: z.literal("session"), id: z.string().min(1) }),
  ])
  .catch({ kind: "main" });

export type ChatTarget = z.infer<typeof ChatTargetSchema>;

export const ChatPrefsSchema = z.object({
  target: ChatTargetSchema,
  drafts: z
    .record(z.string(), z.unknown())
    .transform((entries) => {
      const cleaned: Record<string, string> = {};
      for (const [key, value] of Object.entries(entries)) {
        if (typeof value === "string" && value.trim()) {
          cleaned[key] = value;
        }
      }
      return cleaned;
    })
    .catch({}),
  modelKey: z.string().catch(""),
  hideThinking: z.boolean().catch(false),
});

export type ChatPrefs = z.infer<typeof ChatPrefsSchema>;

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Reads `localStorage` lazily so restricted and non-browser contexts are safe. */
function storage(): StorageLike | undefined {
  return (globalThis as { localStorage?: StorageLike }).localStorage;
}

function dedupeValidIds(ids: string[], valid: Set<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (valid.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/** UI language: `zh` (default) or `en`. */
export function loadLocale(): Locale {
  try {
    const value = storage()?.getItem(LOCALE_KEY);
    const result = LocaleSchema.safeParse(value);
    return result.success ? result.data : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

export function saveLocale(locale: Locale): void {
  try {
    if (LocaleSchema.safeParse(locale).success) {
      storage()?.setItem(LOCALE_KEY, locale);
    }
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

export function loadSavedToken(): string {
  try {
    return storage()?.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function saveToken(token: string): void {
  try {
    if (token) storage()?.setItem(TOKEN_KEY, token);
    else storage()?.removeItem(TOKEN_KEY);
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

export function clearSavedToken(): void {
  saveToken("");
}

export function loadDockPrefs(validAppIds: Iterable<string>): DockPrefs {
  const valid = new Set(validAppIds);
  try {
    const raw = storage()?.getItem(DOCK_PREFS_KEY);
    if (!raw) return { ...DEFAULT_DOCK_PREFS };
    const parsed = safeParseJson(raw, DockPrefsSchema);
    if (!parsed) return { ...DEFAULT_DOCK_PREFS };
    return {
      ...parsed,
      pinned: dedupeValidIds(parsed.pinned, valid),
    };
  } catch {
    return { ...DEFAULT_DOCK_PREFS };
  }
}

export function saveDockPrefs(prefs: DockPrefs): void {
  try {
    storage()?.setItem(DOCK_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage failures.
  }
}

export function loadRecentApps(validAppIds: Iterable<string>): string[] {
  const valid = new Set(validAppIds);
  try {
    const raw = storage()?.getItem(RECENT_APPS_KEY);
    if (!raw) return [];
    const parsed = safeParseJson(raw, RecentAppsSchema);
    return parsed ? dedupeValidIds(parsed, valid) : [];
  } catch {
    return [];
  }
}

export function saveRecentApps(ids: string[]): void {
  try {
    storage()?.setItem(RECENT_APPS_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage failures.
  }
}

/** Last open chat target and unsent drafts, so a reload resumes where you were. */
export function loadChatPrefs(): ChatPrefs {
  const fallback: ChatPrefs = {
    target: { kind: "main" },
    drafts: {},
    modelKey: "",
    hideThinking: false,
  };
  try {
    const raw = storage()?.getItem(CHAT_PREFS_KEY);
    if (!raw) return fallback;
    return safeParseJson(raw, ChatPrefsSchema) ?? fallback;
  } catch {
    return fallback;
  }
}

export function saveChatPrefs({
  target,
  drafts,
  modelKey,
  hideThinking,
}: ChatPrefs): void {
  try {
    storage()?.setItem(
      CHAT_PREFS_KEY,
      JSON.stringify({ target, drafts, modelKey, hideThinking })
    );
  } catch {
    // Ignore storage failures.
  }
}

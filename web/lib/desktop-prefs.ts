import type { Locale } from "../i18n/index.ts";

const TOKEN_KEY = "thebe.agent.token";
const LOCALE_KEY = "thebe.agent.locale";
export const DEFAULT_LOCALE: Locale = "zh";
const DOCK_PREFS_KEY = "thebe.desktop.dockPrefs.v1";
const RECENT_APPS_KEY = "thebe.desktop.recentApps.v1";
const CHAT_PREFS_KEY = "thebe.agent.chat";

export interface DockPrefs {
  pinned: string[];
  showStartPanel: boolean;
  showDesktopButton: boolean;
  showRecent: boolean;
  maxRecent: number;
  magnification: boolean;
  minimizeEffect: "genie" | "scale";
}

export const DEFAULT_DOCK_PREFS: DockPrefs = {
  pinned: ["chat", "tickets", "skills", "settings"],
  showStartPanel: true,
  showDesktopButton: false,
  showRecent: true,
  maxRecent: 3,
  magnification: true,
  minimizeEffect: "genie",
};

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Reads `localStorage` lazily so restricted and non-browser contexts are safe. */
function storage(): StorageLike | undefined {
  return (globalThis as { localStorage?: StorageLike }).localStorage;
}

/** UI language: `zh` (default) or `en`. */
export function loadLocale(): Locale {
  try {
    const value = storage()?.getItem(LOCALE_KEY);
    return value === "en" || value === "zh" ? value : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

export function saveLocale(locale: Locale): void {
  try {
    if (locale === "zh" || locale === "en")
      storage()?.setItem(LOCALE_KEY, locale);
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
    const parsed = JSON.parse(raw);
    const pinned = Array.isArray(parsed.pinned)
      ? parsed.pinned.filter(
          (id: string, idx: number, arr: string[]) =>
            valid.has(id) && arr.indexOf(id) === idx
        )
      : [...DEFAULT_DOCK_PREFS.pinned];
    const maxRecent =
      typeof parsed.maxRecent === "number" &&
      Number.isInteger(parsed.maxRecent) &&
      parsed.maxRecent >= 1 &&
      parsed.maxRecent <= 5
        ? parsed.maxRecent
        : DEFAULT_DOCK_PREFS.maxRecent;
    return {
      pinned,
      showStartPanel:
        typeof parsed.showStartPanel === "boolean"
          ? parsed.showStartPanel
          : DEFAULT_DOCK_PREFS.showStartPanel,
      showDesktopButton:
        typeof parsed.showDesktopButton === "boolean"
          ? parsed.showDesktopButton
          : DEFAULT_DOCK_PREFS.showDesktopButton,
      showRecent:
        typeof parsed.showRecent === "boolean"
          ? parsed.showRecent
          : DEFAULT_DOCK_PREFS.showRecent,
      maxRecent,
      magnification:
        typeof parsed.magnification === "boolean"
          ? parsed.magnification
          : DEFAULT_DOCK_PREFS.magnification,
      minimizeEffect: parsed.minimizeEffect === "scale" ? "scale" : "genie",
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
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (id, idx, arr) => valid.has(id) && arr.indexOf(id) === idx
    );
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

export type ChatTarget =
  | { kind: "main" }
  | { kind: "new" }
  | { kind: "session"; id: string };

export interface ChatPrefs {
  target: ChatTarget;
  drafts: Record<string, string>;
  modelKey: string;
  hideThinking: boolean;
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
    const parsed = JSON.parse(raw);
    const target: ChatTarget =
      parsed?.target?.kind === "session" &&
      typeof parsed.target.id === "string" &&
      parsed.target.id
        ? { kind: "session", id: parsed.target.id }
        : { kind: "main" };
    const drafts: Record<string, string> = {};
    if (parsed?.drafts && typeof parsed.drafts === "object") {
      for (const [key, value] of Object.entries(parsed.drafts)) {
        if (typeof value === "string" && value.trim()) drafts[key] = value;
      }
    }
    return {
      target,
      drafts,
      modelKey: typeof parsed?.modelKey === "string" ? parsed.modelKey : "",
      hideThinking: parsed?.hideThinking === true,
    };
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

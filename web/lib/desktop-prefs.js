const TOKEN_KEY = "thebe.agent.token";
const LOCALE_KEY = "thebe.agent.locale";
export const DEFAULT_LOCALE = "zh";
const DOCK_PREFS_KEY = "thebe.desktop.dockPrefs.v1";
const RECENT_APPS_KEY = "thebe.desktop.recentApps.v1";
const CHAT_PREFS_KEY = "thebe.agent.chat";

export const DEFAULT_DOCK_PREFS = {
  pinned: ["chat", "tickets", "skills", "settings"],
  showStartPanel: true,
  showDesktopButton: false,
  showRecent: true,
  maxRecent: 3,
  magnification: true,
  minimizeEffect: "genie",
};

/** UI language: `zh` (default) or `en`. */
export function loadLocale() {
  try {
    const value = localStorage.getItem(LOCALE_KEY);
    return value === "en" || value === "zh" ? value : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

export function saveLocale(locale) {
  try {
    if (locale === "zh" || locale === "en")
      localStorage.setItem(LOCALE_KEY, locale);
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

export function loadSavedToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function saveToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

export function clearSavedToken() {
  saveToken("");
}

export function loadDockPrefs(validAppIds) {
  const valid = new Set(validAppIds);
  try {
    const raw = localStorage.getItem(DOCK_PREFS_KEY);
    if (!raw) return { ...DEFAULT_DOCK_PREFS };
    const parsed = JSON.parse(raw);
    const pinned = Array.isArray(parsed.pinned)
      ? parsed.pinned.filter(
          (id, idx, arr) => valid.has(id) && arr.indexOf(id) === idx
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

export function saveDockPrefs(prefs) {
  try {
    localStorage.setItem(DOCK_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage failures.
  }
}

export function loadRecentApps(validAppIds) {
  const valid = new Set(validAppIds);
  try {
    const raw = localStorage.getItem(RECENT_APPS_KEY);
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

export function saveRecentApps(ids) {
  try {
    localStorage.setItem(RECENT_APPS_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage failures.
  }
}

/** Last open chat target and unsent drafts, so a reload resumes where you were. */
export function loadChatPrefs() {
  const fallback = {
    target: { kind: "main" },
    drafts: {},
    modelKey: "",
    hideThinking: false,
  };
  try {
    const raw = localStorage.getItem(CHAT_PREFS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    const target =
      parsed?.target?.kind === "session" &&
      typeof parsed.target.id === "string" &&
      parsed.target.id
        ? { kind: "session", id: parsed.target.id }
        : { kind: "main" };
    const drafts = {};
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

export function saveChatPrefs({ target, drafts, modelKey, hideThinking }) {
  try {
    localStorage.setItem(
      CHAT_PREFS_KEY,
      JSON.stringify({ target, drafts, modelKey, hideThinking })
    );
  } catch {
    // Ignore storage failures.
  }
}

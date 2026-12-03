const TOKEN_KEY = "thebe.agent.token";
const DOCK_PREFS_KEY = "thebe.desktop.dockPrefs.v1";

export const DEFAULT_DOCK_PREFS = {
  pinned: ["chat", "tickets", "skills", "settings"],
  showDesktopButton: false,
  showRecent: true,
  magnification: true,
  minimizeEffect: "genie",
};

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
    return {
      pinned,
      showDesktopButton:
        typeof parsed.showDesktopButton === "boolean"
          ? parsed.showDesktopButton
          : DEFAULT_DOCK_PREFS.showDesktopButton,
      showRecent:
        typeof parsed.showRecent === "boolean"
          ? parsed.showRecent
          : DEFAULT_DOCK_PREFS.showRecent,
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

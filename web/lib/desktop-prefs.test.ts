import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_DOCK_PREFS,
  DEFAULT_LOCALE,
  loadChatPrefs,
  loadDockPrefs,
  loadLocale,
  loadRecentApps,
  resolveWallpaper,
  saveChatPrefs,
  saveDockPrefs,
  saveLocale,
  saveRecentApps,
} from "./desktop-prefs.ts";

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

describe("desktop-prefs (Zod validated)", () => {
  const originalStorage = (globalThis as { localStorage?: unknown })
    .localStorage;

  beforeEach(() => {
    (globalThis as { localStorage?: unknown }).localStorage =
      new MemoryStorage();
  });

  afterEach(() => {
    (globalThis as { localStorage?: unknown }).localStorage = originalStorage;
  });

  it("loads and saves locale with fallback to default", () => {
    expect(loadLocale()).toBe(DEFAULT_LOCALE);
    saveLocale("en");
    expect(loadLocale()).toBe("en");
    (globalThis as { localStorage: MemoryStorage }).localStorage.setItem(
      "thebe.agent.locale",
      "fr"
    );
    expect(loadLocale()).toBe(DEFAULT_LOCALE);
  });

  it("recovers partial dockPrefs and filters invalid or duplicate app IDs", () => {
    (globalThis as { localStorage: MemoryStorage }).localStorage.setItem(
      "thebe.desktop.dockPrefs.v1",
      JSON.stringify({
        pinned: ["chat", "unknown", "chat", "settings"],
        maxRecent: 99,
        minimizeEffect: "invalid-effect",
        magnification: false,
      })
    );
    const prefs = loadDockPrefs(["chat", "tickets", "settings"]);
    expect(prefs).toEqual({
      ...DEFAULT_DOCK_PREFS,
      pinned: ["chat", "settings"],
      maxRecent: DEFAULT_DOCK_PREFS.maxRecent,
      minimizeEffect: DEFAULT_DOCK_PREFS.minimizeEffect,
      magnification: false,
    });
  });

  it("falls back to default dockPrefs on malformed JSON", () => {
    (globalThis as { localStorage: MemoryStorage }).localStorage.setItem(
      "thebe.desktop.dockPrefs.v1",
      "{not-json"
    );
    expect(loadDockPrefs(["chat"])).toEqual(DEFAULT_DOCK_PREFS);
  });

  it("defaults wallpaper and the search entry for prefs saved before them", () => {
    (globalThis as { localStorage: MemoryStorage }).localStorage.setItem(
      "thebe.desktop.dockPrefs.v1",
      JSON.stringify({ pinned: ["chat"], showStartPanel: false })
    );
    const prefs = loadDockPrefs(["chat"]);
    expect(prefs.wallpaper).toBe(DEFAULT_DOCK_PREFS.wallpaper);
    expect(prefs.showSearch).toBe(true);
  });

  it("round-trips wallpaper choice and rejects unknown wallpaper ids", () => {
    saveDockPrefs({
      ...DEFAULT_DOCK_PREFS,
      wallpaper: "aurora",
      showSearch: false,
    });
    expect(loadDockPrefs(["chat"])).toMatchObject({
      wallpaper: "aurora",
      showSearch: false,
    });

    (globalThis as { localStorage: MemoryStorage }).localStorage.setItem(
      "thebe.desktop.dockPrefs.v1",
      JSON.stringify({ wallpaper: "neon-vaporwave" })
    );
    const stored = loadDockPrefs(["chat"]);
    expect(stored.wallpaper).toBe("neon-vaporwave");
    expect(resolveWallpaper(stored.wallpaper, stored.customWallpapers)).toEqual(
      { kind: "builtin", id: DEFAULT_DOCK_PREFS.wallpaper }
    );
  });

  it("round-trips custom wallpapers and resolves a missing one to the default", () => {
    const custom = {
      id: "w1",
      name: "Sky",
      url: "https://example.com/sky.jpg",
    };
    saveDockPrefs({
      ...DEFAULT_DOCK_PREFS,
      customWallpapers: [custom],
      wallpaper: "custom:w1",
    });
    const prefs = loadDockPrefs(["chat"]);
    expect(prefs.customWallpapers).toEqual([custom]);
    expect(resolveWallpaper(prefs.wallpaper, prefs.customWallpapers)).toEqual({
      kind: "custom",
      wallpaper: custom,
    });
    expect(resolveWallpaper("custom:missing", prefs.customWallpapers)).toEqual({
      kind: "builtin",
      id: DEFAULT_DOCK_PREFS.wallpaper,
    });
  });

  it("round-trips valid dockPrefs and recentApps with deduplication", () => {
    saveDockPrefs({
      ...DEFAULT_DOCK_PREFS,
      pinned: ["settings", "chat"],
      maxRecent: 5,
      minimizeEffect: "scale",
    });
    expect(loadDockPrefs(["chat", "settings"])).toMatchObject({
      pinned: ["settings", "chat"],
      maxRecent: 5,
      minimizeEffect: "scale",
    });

    saveRecentApps(["chat", "bad", "chat", "files"]);
    expect(loadRecentApps(["chat", "files"])).toEqual(["chat", "files"]);
  });

  it("sanitizes chatPrefs targets and drafts", () => {
    saveChatPrefs({
      target: { kind: "session", id: "sess-1" },
      drafts: { main: "hello", empty: "   ", bad: 123 as unknown as string },
      modelKey: "openai\0gpt-5",
      hideThinking: true,
    });
    expect(loadChatPrefs()).toEqual({
      target: { kind: "session", id: "sess-1" },
      drafts: { main: "hello" },
      modelKey: "openai\0gpt-5",
      hideThinking: true,
    });

    (globalThis as { localStorage: MemoryStorage }).localStorage.setItem(
      "thebe.agent.chat",
      JSON.stringify({
        target: { kind: "session", id: "" },
        drafts: "corrupted",
        hideThinking: "yes",
      })
    );
    expect(loadChatPrefs()).toEqual({
      target: { kind: "main" },
      drafts: {},
      modelKey: "",
      hideThinking: false,
    });
  });
});

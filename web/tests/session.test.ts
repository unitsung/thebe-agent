import { afterEach, expect, it, vi } from "vitest";
import {
  forgetSession,
  readSession,
  rememberSession,
} from "../admin/shared/session.ts";

afterEach(() => vi.unstubAllGlobals());

const token = "web_" + "1".repeat(64);
function browser() {
  const storage = new Map<string, string>();
  vi.stubGlobal("window", {
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  vi.stubGlobal("location", { origin: "http://nas.local:8789" });
  vi.stubGlobal("document", { querySelector: () => ({ content: "8787" }) });
  return storage;
}
it("restores only Web sessions for the original API and removes them on logout", () => {
  const storage = browser();
  rememberSession("owner-access-key", "Overview");
  expect(storage.size).toBe(0);
  expect(rememberSession(token, "Chat")).toBe(true);
  expect(readSession()).toEqual({ token, section: "Chat" });
  vi.stubGlobal("document", { querySelector: () => ({ content: "9797" }) });
  expect(readSession()).toBeNull();
  forgetSession();
  expect(storage.size).toBe(0);
});
it("ignores damaged session data and permits in-memory sign-in with storage blocked", () => {
  const storage = browser();
  rememberSession(token, "Overview");
  for (const key of storage.keys()) storage.set(key, "{");
  expect(readSession()).toBeNull();
  vi.stubGlobal("window", {
    get sessionStorage() {
      throw new Error("blocked");
    },
  });
  expect(rememberSession(token, "Overview")).toBe(false);
  expect(readSession()).toBeNull();
  forgetSession();
});

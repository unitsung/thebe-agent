import { apiOrigin } from "./api.ts";

const key = "thebe-admin-session";
const isSession = (value: unknown): value is string =>
  typeof value === "string" && /^web_[a-f0-9]{64}$/.test(value);

export function readSession() {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(key) ?? "null");
    if (saved?.origin === apiOrigin() && isSession(saved.token))
      return { token: saved.token, section: saved.section };
  } catch {
    // Storage may be disabled for this tab.
  }
  return null;
}

export function rememberSession(token: string, section: string) {
  if (!isSession(token)) return false;
  try {
    window.sessionStorage.setItem(
      key,
      JSON.stringify({ origin: apiOrigin(), token, section })
    );
    return true;
  } catch {
    return false;
  }
}

export function forgetSession() {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Sign-out still invalidates the session on the server.
  }
}

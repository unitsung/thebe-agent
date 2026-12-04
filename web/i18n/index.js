import { useSyncExternalStore } from "react";
import zh from "./messages/zh.js";
import en from "./messages/en.js";
import { loadLocale, saveLocale } from "../lib/desktop-prefs.js";

/**
 * Dependency-free i18n for the admin web UI.
 *
 * Source strings are the Simplified Chinese msgids used across `web/`. The
 * English dictionary maps each msgid to its translation; Chinese falls back to
 * the msgid itself, so a missing entry never blanks the UI. Non-React helpers
 * call `translate()` directly; components call `useI18n()` so they re-render
 * when the locale changes.
 */
const DICTIONARIES = { zh, en };
const HTML_LANG = { zh: "zh-CN", en: "en" };
const INTL_LOCALE = { zh: "zh-CN", en: "en-US" };
const WEEKDAYS_ZH = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];
const WEEKDAYS_ZH_SHORT = [
  "周日",
  "周一",
  "周二",
  "周三",
  "周四",
  "周五",
  "周六",
];

let locale = loadLocale();
const listeners = new Set();

if (typeof document !== "undefined") {
  document.documentElement.lang = HTML_LANG[locale];
}

export function getLocale() {
  return locale;
}

export function setLocale(next) {
  if (!DICTIONARIES[next] || next === locale) return;
  locale = next;
  saveLocale(next);
  if (typeof document !== "undefined") {
    document.documentElement.lang = HTML_LANG[next];
  }
  for (const listener of listeners) listener();
}

function subscribeLocale(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Translates a Chinese msgid, interpolating `{name}` placeholders. */
export function translate(key, vars) {
  if (typeof key !== "string") return key;
  const text = DICTIONARIES[locale]?.[key] ?? key;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : match
  );
}

export function intlLocale() {
  return INTL_LOCALE[locale] ?? INTL_LOCALE.zh;
}

/** Locale-aware date/time. Accepts a Date, ISO string or epoch millis. */
export function formatDateTime(
  value,
  options = { dateStyle: "short", timeStyle: "short" }
) {
  if (value === null || value === undefined || value === "") return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(intlLocale(), options).format(date);
}

export function formatNumber(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return value.toLocaleString(intlLocale());
}

/** Header line in the notification drawer: date plus weekday. */
export function formatHeaderDate(date) {
  if (locale === "zh") {
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS_ZH[date.getDay()]}`;
  }
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(date);
}

/** Compact status-bar clock. */
export function formatClock(date) {
  if (locale === "zh") {
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");
    return `${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS_ZH_SHORT[date.getDay()]} ${hours}:${minutes}`;
  }
  // Menu-bar style, e.g. "Fri Dec 4 20:30" — shorter and calmer than the
  // comma-separated Intl default.
  const parts = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("weekday")} ${part("month")} ${part("day")} ${part("hour")}:${part("minute")}`;
}

/** Uptime with localized day/hour/minute units. */
export function formatUptime(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return "—";
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  if (locale === "en") {
    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0 || days > 0) parts.push(`${hours}h`);
    parts.push(`${minutes}m`);
    return parts.join(" ");
  }
  const parts = [];
  if (days > 0) parts.push(`${days}天`);
  if (hours > 0 || days > 0) parts.push(`${hours}小时`);
  parts.push(`${minutes}分`);
  return parts.join(" ");
}

export function useI18n() {
  const current = useSyncExternalStore(subscribeLocale, getLocale, getLocale);
  return {
    locale: current,
    setLocale,
    t: translate,
    intlLocale: INTL_LOCALE[current] ?? INTL_LOCALE.zh,
    formatDateTime,
    formatNumber,
  };
}

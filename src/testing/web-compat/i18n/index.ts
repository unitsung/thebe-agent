import { useSyncExternalStore } from "react";
import zh from "./messages/zh.ts";
import en from "./messages/en.ts";
import { loadLocale, saveLocale } from "../lib/desktop-prefs.ts";

/**
 * Dependency-free i18n for the admin web UI.
 *
 * Source strings are the Simplified Chinese msgids used across `web/`. The
 * English dictionary maps each msgid to its translation; Chinese falls back to
 * the msgid itself, so a missing entry never blanks the UI. Non-React helpers
 * call `translate()` directly; components call `useI18n()` so they re-render
 * when the locale changes.
 */
export type Locale = "zh" | "en";

const DICTIONARIES: Record<Locale, Record<string, string>> = { zh, en };
const HTML_LANG: Record<Locale, string> = { zh: "zh-CN", en: "en" };
const INTL_LOCALE: Record<Locale, string> = { zh: "zh-CN", en: "en-US" };
const WEEKDAYS_ZH: string[] = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];
const WEEKDAYS_ZH_SHORT: string[] = [
  "周日",
  "周一",
  "周二",
  "周三",
  "周四",
  "周五",
  "周六",
];

let locale: Locale = loadLocale();
const listeners = new Set<() => void>();

/** Keeps `<html lang>` in sync without requiring DOM types at the module boundary. */
function setDocumentLang(lang: string): void {
  const doc = (
    globalThis as {
      document?: { documentElement: { lang: string } };
    }
  ).document;
  if (doc) doc.documentElement.lang = lang;
}

setDocumentLang(HTML_LANG[locale]);

export function getLocale(): Locale {
  return locale;
}

export function setLocale(next: Locale): void {
  if (!DICTIONARIES[next] || next === locale) return;
  locale = next;
  saveLocale(next);
  setDocumentLang(HTML_LANG[next]);
  for (const listener of listeners) listener();
}

function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Translates a Chinese msgid, interpolating `{name}` placeholders. */
export function translate(
  key: string,
  vars?: Record<string, string | number>
): string {
  if (typeof key !== "string") return key;
  const text = DICTIONARIES[locale]?.[key] ?? key;
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : match
  );
}

export function intlLocale(): string {
  return INTL_LOCALE[locale] ?? INTL_LOCALE.zh;
}

/** Locale-aware date/time. Accepts a Date, ISO string or epoch millis. */
export function formatDateTime(
  value: Date | string | number | null | undefined,
  options: Intl.DateTimeFormatOptions = {
    dateStyle: "short",
    timeStyle: "short",
  }
): string {
  if (value === null || value === undefined || value === "") return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(intlLocale(), options).format(date);
}

export function formatNumber(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return value.toLocaleString(intlLocale());
}

/** Header line in the notification drawer: date plus weekday. */
export function formatHeaderDate(date: Date): string {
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
export function formatClock(date: Date): string {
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
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("weekday")} ${part("month")} ${part("day")} ${part("hour")}:${part("minute")}`;
}

/** Uptime with localized day/hour/minute units. */
export function formatUptime(totalSeconds: number | null | undefined): string {
  if (
    totalSeconds === null ||
    totalSeconds === undefined ||
    !Number.isFinite(totalSeconds) ||
    totalSeconds < 0
  )
    return "—";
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

export interface I18n {
  locale: Locale;
  setLocale: typeof setLocale;
  t: typeof translate;
  intlLocale: string;
  formatDateTime: typeof formatDateTime;
  formatNumber: typeof formatNumber;
}

export function useI18n(): I18n {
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

export type Locale = "zh" | "en";

export function getLocale(): Locale;
export function setLocale(next: Locale): void;
export function translate(
  key: string,
  vars?: Record<string, string | number>
): string;
export function intlLocale(): string;
export function formatDateTime(
  value: Date | string | number | null | undefined,
  options?: Intl.DateTimeFormatOptions
): string;
export function formatNumber(value: number): string;
export function formatHeaderDate(date: Date): string;
export function formatClock(date: Date): string;
export function formatUptime(totalSeconds: number): string;

export function useI18n(): {
  locale: Locale;
  setLocale: typeof setLocale;
  t: typeof translate;
  intlLocale: string;
  formatDateTime: typeof formatDateTime;
  formatNumber: typeof formatNumber;
};

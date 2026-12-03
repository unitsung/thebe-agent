export const REDACTED: string;
export const CATEGORIES: ReadonlyArray<readonly [string, string]>;
export const PRIORITIES: ReadonlyArray<readonly [string, string]>;

export interface QuietHoursValue {
  start: string;
  end: string;
  timeZone?: string;
}
export interface QuietHoursInput {
  start: string;
  end: string;
  timeZone: string;
}
export type Parsed<T> = ({ ok: true } & T) | { ok: false; error: string };

export interface ChannelCatalogEntry {
  id: string;
  label?: string;
  addressFields?: Array<{
    key: string;
    label?: string;
    required?: boolean;
    secret?: boolean;
    kind?: string;
  }>;
  available?: boolean;
  setup?: string;
}

export interface TargetForm {
  id: string;
  label: string;
  channel: string;
  thread: string;
  address: Record<string, string>;
  allCategories: boolean;
  categories: string[];
  minPriority: string;
  quiet: QuietHoursInput;
  enabled: boolean;
}

export type NotificationTargetLike = Record<string, any>;

export function isRedacted(value: unknown): boolean;
export function redactedEqual(a: unknown, b: unknown): boolean;
export function categoryLabel(id: string): string;
export function categoriesSummary(categories: unknown): string;
export function priorityLabel(priority: unknown): string;
export function formatQuietHours(quietHours: unknown): string;
export function parseQuietHoursInput(
  input: Partial<QuietHoursInput> | undefined
): { ok: true; value: QuietHoursValue | null } | { ok: false; error: string };
export function quietHoursToInput(quietHours: unknown): QuietHoursInput;
export function emptyTargetForm(channelId?: string): TargetForm;
export function formFromTarget(target: NotificationTargetLike): TargetForm;
export function buildTargetFromForm(
  form: TargetForm,
  channel: ChannelCatalogEntry | undefined,
  options?: { existing?: NotificationTargetLike; takenIds?: string[] }
): { ok: true; target: NotificationTargetLike } | { ok: false; error: string };
export function applyConfigEdits(
  config: Record<string, Record<string, string>> | undefined,
  edits: Record<string, string> | undefined
): Record<string, Record<string, string>>;
export function describeTestResult(result: unknown): string;
export function describeImTestResult(result: unknown): string;
export function parseDailyTokens(
  input: unknown
): { ok: true; value: number; pauses: boolean } | { ok: false; error: string };
export function isLoginTerminal(state: unknown): boolean;
export function isLoginPolling(state: unknown): boolean;
export function safeHttpUrl(content: unknown): string | null;
export function formatTimestamp(value: unknown): string;

import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { appendFile, chmod, mkdir, rename, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { createInterface } from "node:readline";

export const AUDIT_RESULTS = ["ok", "error", "denied"] as const;
export type AuditResult = (typeof AUDIT_RESULTS)[number];

export const DEFAULT_AUDIT_LIMIT = 100;
export const MAX_AUDIT_LIMIT = 200;
export const DEFAULT_AUDIT_MAX_BYTES = 10 * 1024 * 1024;
export const DEFAULT_AUDIT_MAX_BACKUPS = 3;

export type AuditLogOptions = {
  maxBytes?: number;
  maxBackups?: number;
};

export type AuditRecord = {
  id: string;
  timestamp: string;
  method: string;
  parameterHash: string;
  /** For a call that changes something: its arguments, redacted and shortened, to read what it did. */
  summary?: string;
  responseBytes: number;
  budgetConsumed: number;
  redactionFired: boolean;
  identity?: string;
  version?: string;
  source?: string;
  sessionId?: string;
  subjectId?: string;
  result?: AuditResult;
  durationMs?: number;
};

/** Product query for the append-only audit stream. Cursor is an opaque line offset. */
export type AuditQuery = {
  limit?: number;
  cursor?: number;
  sessionId?: string;
  method?: string;
  result?: AuditResult;
  /** Who made the call: for `/mcp`, the name of the token the external agent used. */
  identity?: string;
};

export type AuditPage = {
  entries: AuditRecord[];
  nextCursor?: string;
};

export function hashParameters(args: unknown): string {
  return createHash("sha256")
    .update(canonicalJson(args ?? {}))
    .digest("hex");
}

/** Canonical JSON with sorted keys. Hash this after argument validation. */
export function canonicalJson(
  value: unknown,
  seen: WeakSet<object> = new WeakSet()
): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (seen.has(value)) {
    return '"[Circular]"';
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item, seen)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v, seen)}`);
  return `{${entries.join(",")}}`;
}

export function createAuditLog(
  path: string,
  now: () => Date,
  options?: AuditLogOptions
) {
  const maxBytes = options?.maxBytes ?? DEFAULT_AUDIT_MAX_BYTES;
  const maxBackups = Math.max(
    1,
    Math.floor(options?.maxBackups ?? DEFAULT_AUDIT_MAX_BACKUPS)
  );
  let appendChain = Promise.resolve();

  function enqueueAppend(work: () => Promise<void>): Promise<void> {
    const run = appendChain.then(work, work);
    appendChain = run.catch(() => {});
    return run;
  }

  async function tightenPermissions(target: string): Promise<void> {
    if (process.platform === "win32") return;
    await chmod(target, 0o600);
  }

  async function rotateIfNeeded(nextBytes: number): Promise<void> {
    if (maxBytes <= 0) return;
    let size = 0;
    try {
      size = (await stat(path)).size;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    if (size === 0 || size + nextBytes <= maxBytes) return;
    for (let index = maxBackups - 1; index >= 1; index -= 1) {
      const from = `${path}.${index}`;
      const to = `${path}.${index + 1}`;
      try {
        await rename(from, to);
        await tightenPermissions(to).catch(() => {});
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    const primaryBackup = `${path}.1`;
    await rename(path, primaryBackup);
    await tightenPermissions(primaryBackup);
  }

  return {
    async append(record: Omit<AuditRecord, "id" | "timestamp">): Promise<void> {
      const row: AuditRecord = {
        id: randomUUID(),
        timestamp: now().toISOString(),
        ...record,
      };
      const line = `${JSON.stringify(row)}\n`;
      await enqueueAppend(async () => {
        await mkdir(dirname(path), { recursive: true });
        await rotateIfNeeded(Buffer.byteLength(line, "utf8"));
        await appendFile(path, line, { encoding: "utf8", mode: 0o600 });
        await tightenPermissions(path);
      });
    },
    async get(id: string): Promise<AuditRecord | undefined> {
      if (!id.trim()) return undefined;
      const input = createReadStream(path, { encoding: "utf8" });
      const lines = createInterface({ input, crlfDelay: Infinity });
      try {
        for await (const raw of lines) {
          const record = parseAuditRecord(raw);
          if (record?.id === id) return record;
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT")
          return undefined;
        throw error;
      } finally {
        lines.close();
        input.destroy();
      }
      return undefined;
    },
    async scanRetained(visit: (record: AuditRecord) => void) {
      await appendChain;
      let skipped = 0;
      for (let index = maxBackups; index >= 0; index--) {
        const input = createReadStream(index ? path + "." + index : path, {
          encoding: "utf8",
        });
        const lines = createInterface({ input, crlfDelay: Infinity });
        try {
          for await (const line of lines) {
            const record = parseAuditRecord(line);
            if (record) visit(record);
            else if (line.trim()) skipped++;
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        } finally {
          lines.close();
          input.destroy();
        }
      }
      return skipped;
    },
    async list(query: AuditQuery = {}): Promise<AuditPage> {
      const input = createReadStream(path, { encoding: "utf8" });
      const lines = createInterface({ input, crlfDelay: Infinity });
      const limit = normalizeLimit(query.limit);
      const cursor = query.cursor ?? Number.MAX_SAFE_INTEGER;
      const matches: Array<{ line: number; record: AuditRecord }> = [];
      let line = 0;
      let hasOlder = false;
      try {
        for await (const raw of lines) {
          if (line < cursor) {
            const record = parseAuditRecord(raw);
            if (record && matchesQuery(record, query)) {
              if (matches.length >= limit) {
                matches.shift();
                hasOlder = true;
              }
              matches.push({ line, record });
            }
          }
          line += 1;
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return { entries: [] };
        }
        throw error;
      } finally {
        lines.close();
        input.destroy();
      }
      return {
        entries: matches.reverse().map((item) => item.record),
        ...(hasOlder && matches.at(-1)
          ? { nextCursor: String(matches.at(-1)?.line) }
          : {}),
      };
    },
  };
}

function normalizeLimit(value: number | undefined): number {
  if (!Number.isInteger(value) || (value as number) <= 0) {
    return DEFAULT_AUDIT_LIMIT;
  }
  return Math.min(value as number, MAX_AUDIT_LIMIT);
}

function matchesQuery(record: AuditRecord, query: AuditQuery): boolean {
  if (query.sessionId && record.sessionId !== query.sessionId) return false;
  if (query.method && record.method !== query.method) return false;
  if (query.result && record.result !== query.result) return false;
  if (query.identity && record.identity !== query.identity) return false;
  return true;
}

/** Parse only the stable audit shape; malformed or future-incompatible rows are skipped. */
function parseAuditRecord(raw: string): AuditRecord | undefined {
  if (!raw.trim()) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const row = value as Record<string, unknown>;
  if (
    typeof row.timestamp !== "string" ||
    typeof row.method !== "string" ||
    typeof row.parameterHash !== "string" ||
    typeof row.responseBytes !== "number" ||
    !Number.isFinite(row.responseBytes) ||
    typeof row.budgetConsumed !== "number" ||
    !Number.isFinite(row.budgetConsumed) ||
    typeof row.redactionFired !== "boolean"
  ) {
    return undefined;
  }
  if (
    row.result !== undefined &&
    (typeof row.result !== "string" ||
      !(AUDIT_RESULTS as readonly string[]).includes(row.result))
  ) {
    return undefined;
  }
  if (
    row.durationMs !== undefined &&
    (typeof row.durationMs !== "number" || !Number.isFinite(row.durationMs))
  ) {
    return undefined;
  }

  const record: AuditRecord = {
    id:
      typeof row.id === "string" && row.id.trim() ? row.id : legacyAuditId(raw),
    timestamp: row.timestamp,
    method: row.method,
    parameterHash: row.parameterHash,
    responseBytes: row.responseBytes,
    budgetConsumed: row.budgetConsumed,
    redactionFired: row.redactionFired,
  };
  for (const key of [
    "identity",
    "version",
    "source",
    "sessionId",
    "subjectId",
  ] as const) {
    if (typeof row[key] === "string") record[key] = row[key];
  }
  if (typeof row.summary === "string") record.summary = row.summary;
  if (typeof row.result === "string") record.result = row.result as AuditResult;
  if (typeof row.durationMs === "number") record.durationMs = row.durationMs;
  return record;
}

function legacyAuditId(raw: string): string {
  return `legacy-${createHash("sha256").update(raw).digest("hex")}`;
}

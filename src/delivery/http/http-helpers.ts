import type { Server } from "node:http";
import type { ThebeAgent, ThebePromptResult } from "../../agent/index.ts";
import { normalizedPath } from "./context.ts";
import type { createThebeHttpHandler } from "./handler.ts";
import { isProtectedResourceMetadataPath } from "./oauth/metadata.ts";
import { httpError } from "../../agent/types.ts";

// --- drain.ts ---

function closeHttpServer(server: Pick<Server, "close">): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

/**
 * Quiesce then wait for `server.close` (and any auxiliary listeners such as
 * the dedicated web or MCP gateway server) so in-flight HTTP requests can
 * finish and bound ports release before respawn. Callers own process.exit / force timers.
 */
export async function drainThebeHttpServer(
  server: Pick<Server, "close">,
  quiesce: () => Promise<void>,
  extraServers: ReadonlyArray<Pick<Server, "close"> | undefined> = []
): Promise<void> {
  await quiesce().catch(() => {});
  const servers = [
    server,
    ...extraServers.filter((item): item is Pick<Server, "close"> =>
      Boolean(item)
    ),
  ];
  const results = await Promise.allSettled(servers.map(closeHttpServer));
  const failed = results.find(
    (result): result is PromiseRejectedResult => result.status === "rejected"
  );
  if (failed) {
    throw failed.reason;
  }
}

// --- mcp-only.ts ---

/**
 * Fetch routes the gateway handler owns. OAuth discovery, authorization, token,
 * revocation, registration, and interaction routes run in the listener's Node
 * middleware before this handler.
 */
const GATEWAY_PATHS = new Set(["/mcp"]);

/**
 * The same handler, narrowed to the routes an external agent needs. Put on its own port it is the
 * public-facing listener: `/v1/*`, the OpenAPI document and `/docs` answer `404`, while `/mcp` and
 * protected-resource metadata keep the same token, Host, and scope checks.
 */
export function createMcpOnlyHandler(
  app: Pick<ReturnType<typeof createThebeHttpHandler>, "handle">
) {
  return {
    async handle(request: Request): Promise<Response> {
      const path = normalizedPath(new URL(request.url));
      if (!GATEWAY_PATHS.has(path) && !isProtectedResourceMetadataPath(path)) {
        return json({ ok: false, error: "Not found", code: "not_found" }, 404);
      }
      return app.handle(request);
    },
  };
}

// --- product-paths.ts ---

/** Product HTTP prefixes and path segments. Routes and OpenAPI share these. */
export const PRODUCT_HTTP_PATH = {
  capabilities: "/v1/capabilities",
  audit: "/v1/audit",
  metricsSummary: "/v1/metrics/summary",
  tokenUsage: "/v1/usage/tokens",
  costBudget: "/v1/usage/cost-budget",
  modelPrice: "/v1/usage/model-price",
  usageSummary: "/v1/usage/summary",
  backgroundBudget: "/v1/usage/budget",
  backgroundBudgetSuggestion: "/v1/usage/budget/suggestion",
  agentSettings: "/v1/settings/agent",
  storageSettings: "/v1/settings/storage",
  integrationsSettings: "/v1/settings/integrations",
  securitySettings: "/v1/settings/security",
  sourcesSettings: "/v1/settings/sources",
  downloads: "/v1/downloads",
  resourceSearch: "/v1/resources/search",
  personal: "/v1/personal",
  homelab: "/v1/homelab",
  memory: "/v1/memory",
  subagents: "/v1/subagents",
  permissions: "/v1/permissions",
  skills: "/v1/skills",
  plugins: "/v1/plugins",
  files: "/v1/files",
  mcpExtensions: "/v1/extensions/mcp",
  enabledResources: "/v1/resources/enabled",
  artifacts: "/v1/artifacts",
  tickets: "/v1/tickets",
  mainSession: "/v1/main-session",
  policy: "/v1/policy",
  decisions: "/v1/decisions",
  permissionSettings: "/v1/settings/permissions",
  fullAccessSettings: "/v1/settings/full-access",
} as const;

export const PRODUCT_HTTP_SEGMENT = {
  invoke: "invoke",
  runs: "runs",
  profiles: "profiles",
  log: "log",
  execution: "execution",
  cancel: "cancel",
  resolve: "resolve",
  reply: "reply",
  note: "note",
  pause: "pause",
  resume: "resume",
  stop: "stop",
  retry: "retry",
  dismiss: "dismiss",
  messages: "messages",
  interrupt: "interrupt",
  servers: "servers",
  tools: "tools",
} as const;

// --- push-status.ts ---

/** What the push outbox reports; `/v1/health` shows it under `push`. */
export type PushOutboxStatus = {
  quiet?: {
    held: number;
    overflow: number;
    releaseAt?: string;
    expiresBeforeRelease?: number;
    storageError?: boolean;
  };
  storage?: {
    state: "saved" | "memory_only" | "write_error" | "read_error";
    unsavedChanges: number;
    lastSavedAt?: string;
    reason?:
      | "disk_full"
      | "permission_denied"
      | "io_error"
      | "corrupt_file"
      | "unsupported_version";
    quarantined?: boolean;
  };
  /** Notices waiting for the relay, across all devices. */
  pending: number;
  /** Failed attempts in a row since the relay last answered. */
  consecutiveFailures: number;
  /** Notices skipped or given up on, among those remembered. */
  dropped: number;
  /** UTC timestamp for the relay's active daily quota reset. */
  quotaResetsAt?: string;
  lastError?: string;
  lastFailureAt?: string;
  /** UTC timestamp when the relay most recently accepted a notice. */
  lastDeliveredAt?: string;
  lastDrop?: { id: string; reason: string; at: string };
};

// --- json.ts ---

export function json(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "x-content-type-options": "nosniff",
      ...extraHeaders,
    },
  });
}

/**
 * The request body as an object. No body is `{}`; a body that is not JSON is a 400, not an empty
 * request: treating it as `{}` turned a client's malformed approval or patch into a silent no-op.
 */
export async function readJson(
  request: Request
): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    return asObject(JSON.parse(text));
  } catch {
    throw httpError(400, "Request body must be valid JSON", "invalid_body");
  }
}

export function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asStringMap(
  value: unknown
): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string") {
      out[key] = item;
    }
  }
  return out;
}

// --- rate-limit.ts ---

/**
 * A fixed-window counter per caller. A caller over the limit is refused at once with how long to
 * wait; nothing is queued, in keeping with "a call either runs or fails where you can see it".
 */
export type RateLimiter = {
  /** `undefined` when the call may go ahead, else the seconds until the window resets. */
  take(key: string): number | undefined;
};

export const MCP_RATE_LIMIT_ENV = "THEBE_MCP_RATE_LIMIT";
/** Calls a minute for an external agent (a scoped token). Full-access tokens are not limited. */
export const DEFAULT_MCP_RATE_LIMIT = 120;

export function createRateLimiter(options: {
  limit: number;
  windowMs?: number;
  now?: () => number;
}): RateLimiter {
  const windowMs = options.windowMs ?? 60_000;
  const now = options.now ?? Date.now;
  const windows = new Map<string, { start: number; count: number }>();
  return {
    take(key) {
      if (options.limit <= 0) return undefined;
      const at = now();
      let window = windows.get(key);
      if (!window || at - window.start >= windowMs) {
        window = { start: at, count: 0 };
        windows.set(key, window);
        // A long-running Core sees few distinct callers, but do not let the map grow without bound.
        if (windows.size > 1024) {
          for (const [name, other] of windows) {
            if (at - other.start >= windowMs) windows.delete(name);
          }
        }
      }
      if (window.count >= options.limit) {
        return Math.max(1, Math.ceil((window.start + windowMs - at) / 1000));
      }
      window.count += 1;
      return undefined;
    },
  };
}

/** The per-minute limit: the env value when it is a whole number (0 turns it off), else the default. */
export function mcpRateLimitFromEnv(
  env: NodeJS.ProcessEnv = process.env
): number {
  const raw = env[MCP_RATE_LIMIT_ENV]?.trim();
  if (!raw) return DEFAULT_MCP_RATE_LIMIT;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : DEFAULT_MCP_RATE_LIMIT;
}

export function acceptsListingCards(request: Request) {
  return request.headers.get("X-Thebe-Listing-Cards") === "1";
}

export function promptListings(agent: ThebeAgent, result: ThebePromptResult) {
  const listings = result.events.flatMap((event) =>
    event.type === "tool_end" && !event.isError
      ? agent.listingRefs(result.thebeSessionId, event.toolCallId)
      : []
  );
  return listings.length ? { listings } : {};
}

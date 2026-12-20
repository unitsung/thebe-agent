import type { ThebeAgent } from "../../agent/index.ts";
import { createHash, timingSafeEqual } from "node:crypto";
import type { DeviceRegistry } from "./devices.ts";
import { normalizedPath, type ThebeHttpContext } from "./context.ts";
import { json } from "./http-helpers.ts";
import { agentError } from "./parsing/parsing.ts";
import { createThebeHttpRouter } from "./router.ts";
import { validateRequestSecurity } from "./security.ts";
import { createAgentAccess, type AccessOptions } from "./agent-access.ts";
import { bearerChallenge } from "./oauth/metadata.ts";
import type { OAuthHttpIntegration } from "./oauth/service.ts";
import type { NotificationChannelConfigService } from "../../agent/notifications/channel-config-service.ts";
import type { MachineServices } from "../../app/machines.ts";
import type {
  AsyncTokenVerifier,
  TokenCaller,
  TokenSource,
  TokenVerifier,
} from "./token-store.ts";

export { validateRequestSecurity } from "./security.ts";

export type ThebeHttpHandlerOptions = {
  version: string;
  access?: AccessOptions;
  /** A fixed token, or a source asked on every request so rotation needs no restart. */
  token?: string | TokenSource | TokenVerifier | AsyncTokenVerifier;
  agent?: ThebeAgent;
  allowedHosts?: string[];
  deviceStoreDir?: string;
  /** Use this registry instead of opening one on `deviceStoreDir`, so the push notifier shares it. */
  deviceRegistry?: DeviceRegistry;
  pushIdentity?: ThebeHttpContext["pushIdentity"];
  /** Push delivery state for `/v1/health`; absent when push is off. */
  pushOutbox?: ThebeHttpContext["pushOutbox"];
  quietHours?: import("../../agent/notifications/quiet-hours.ts").QuietHoursStore;
  notifications?: import("./context.ts").ThebeHttpContext["notifications"];
  notificationConfig?: NotificationChannelConfigService;
  im?: import("./context.ts").ThebeHttpContext["im"];
  workspacePath?: string;
  runtimeSettings?: ThebeHttpContext["runtimeSettings"];
  onRestart?: ThebeHttpContext["onRestart"];
  restartMode?: ThebeHttpContext["restartMode"];
  plugins?: ThebeHttpContext["plugins"];
  files?: ThebeHttpContext["files"];
  homelab?: ThebeHttpContext["homelab"];
  machines?: MachineServices;
  /** Calls a minute a scoped token may make over `/mcp`; 0 is no limit. Default: `THEBE_MCP_RATE_LIMIT`, else 120. */
  mcpRateLimit?: number;
  /** OAuth access-token verification and the public resource metadata for the gateway. */
  oauth?: OAuthHttpIntegration;
};

/** Stable public composition shell for the HTTP agent. */
export function createThebeHttpHandler(options: ThebeHttpHandlerOptions) {
  const identifyStatic:
    | ((
        received: string
      ) => TokenCaller | undefined | Promise<TokenCaller | undefined>)
    | undefined =
    typeof options.token === "object" && options.token !== null
      ? (received) =>
          (options.token as TokenVerifier | AsyncTokenVerifier).verify(received)
      : typeof options.token === "function"
        ? (received) => {
            // A source with no token (revoked, unreadable) refuses everything rather than opening up.
            const expected = (options.token as TokenSource)();
            return expected && tokensEqual(received, expected)
              ? { name: "default" }
              : undefined;
          }
        : options.token?.trim()
          ? (received) =>
              tokensEqual(received, (options.token as string).trim())
                ? { name: "default" }
                : undefined
          : undefined;
  const identify:
    | ((received: string) => Promise<TokenCaller | undefined>)
    | undefined =
    identifyStatic || options.oauth
      ? async (received) =>
          (await identifyStatic?.(received)) ??
          (await options.oauth?.verify(received))
      : undefined;
  const access =
    options.access && identifyStatic
      ? createAgentAccess(options.access)
      : undefined;
  const allowedHostsSet = options.allowedHosts
    ? new Set(options.allowedHosts)
    : undefined;
  const router = createThebeHttpRouter({
    version: options.version,
    agent: options.agent,
    deviceStoreDir: options.deviceStoreDir,
    deviceRegistry: options.deviceRegistry,
    pushIdentity: options.pushIdentity,
    pushOutbox: options.pushOutbox,
    quietHours: options.quietHours,
    notifications: options.notifications,
    notificationConfig: options.notificationConfig,
    im: options.im,
    workspacePath: options.workspacePath,
    allowedHosts: options.allowedHosts,
    tokenConfigured: Boolean(options.token),
    runtimeSettings: options.runtimeSettings,
    onRestart: options.onRestart,
    restartMode: options.restartMode,
    plugins: options.plugins,
    files: options.files,
    homelab: options.homelab,
    machines: options.machines,
    mcpRateLimit: options.mcpRateLimit,
    oauth: options.oauth,
  });

  return {
    async handle(request: Request): Promise<Response> {
      const security = validateRequestSecurity(request, allowedHostsSet);
      if (!security.ok) {
        return json({ ok: false, error: security.reason }, 403);
      }
      // Documentation is intentionally readable without the shared token so
      // a client's "Open API docs" link can launch Safari. Swagger UI still asks
      // for X-Thebe-Token through its Authorize control when trying requests.
      let caller: TokenCaller | undefined;
      const path = pathOf(request);
      if (access && (path === "/v1/access" || path.startsWith("/v1/access/"))) {
        try {
          const key = receivedToken(request);
          const principal = key ? await identifyStatic?.(key) : undefined;
          return await access.handle(request, path, principal, key, () =>
            Boolean(options.agent?.isQuiesced())
          );
        } catch (error) {
          if (hasHttpStatus(error)) return agentError(error);
          return json({ error: "Unable to process access request" }, 503);
        }
      }
      if (
        identify &&
        !isDocumentationRequest(request) &&
        !options.oauth?.isPublicPath(path)
      ) {
        const credential = receivedToken(request);
        caller =
          (path.startsWith("/v1/") ? access?.verify(credential) : undefined) ??
          (await identify(credential));
        if (!caller) {
          return json(
            {
              ok: false,
              error:
                "Missing or invalid token (send X-Thebe-Token, or Authorization: Bearer)",
              code: "unauthorized",
            },
            401,
            oauthChallenge(options.oauth, path)
          );
        }
        if (
          !caller.fingerprint &&
          (path === "/mcp" ||
            path === "/v1/messages" ||
            path.startsWith("/v1/write-plans") ||
            path.startsWith("/v1/session/"))
        ) {
          caller = {
            ...caller,
            fingerprint: createHash("sha256").update(credential).digest("hex"),
          };
        }
        if (caller.scopes && path !== "/mcp") {
          // A valid token, but not one for this route: 403, so the caller can tell it from a bad token.
          return json(
            {
              ok: false,
              error: `This token (${caller.name}) is limited to /mcp (${caller.scopes.join(", ")}). Use a token made without --scope for other routes.`,
              code: "token_scope",
            },
            403
          );
        }
      }
      try {
        return await router.handle(request, caller);
      } catch (error) {
        // A failure that names its own status (a bad body, an unknown id) is an answer, not a crash.
        if (hasHttpStatus(error)) return agentError(error);
        throw error;
      }
    },
  };
}

function pathOf(request: Request): string {
  try {
    return normalizedPath(new URL(request.url));
  } catch {
    return "";
  }
}

/**
 * The token a request carries: `X-Thebe-Token`, or else `Authorization: Bearer`, the form Claude's
 * API and most agent clients send. When both are present the header wins, so one request is never
 * checked against two tokens.
 */
function receivedToken(request: Request): string {
  const header = request.headers.get("X-Thebe-Token");
  if (header !== null) return header;
  const bearer = /^bearer[ \t]+(\S+)$/i.exec(
    request.headers.get("Authorization")?.trim() ?? ""
  );
  return bearer?.[1] ?? "";
}

function isDocumentationRequest(request: Request): boolean {
  let pathname: string;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return false;
  }
  return (
    pathname === "/openapi.json" ||
    pathname === "/docs" ||
    pathname === "/swagger" ||
    pathname.startsWith("/docs/")
  );
}

/** Compares digests, so the time taken does not depend on how much of the token matched. */
function tokensEqual(received: string, expected: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(received), digest(expected));
}

function hasHttpStatus(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return (
    typeof status === "number" &&
    Number.isInteger(status) &&
    status >= 400 &&
    status < 600
  );
}

function oauthChallenge(
  oauth: OAuthHttpIntegration | undefined,
  path: string
): Record<string, string> | undefined {
  return oauth && path === "/mcp"
    ? { "www-authenticate": bearerChallenge(oauth.resource) }
    : undefined;
}

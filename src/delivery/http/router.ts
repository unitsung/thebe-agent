import { handleMaintenance } from "./routes/system/maintenance.ts";
import { handleReportRoutes } from "./routes/operations/reports.ts";
import { createDeviceRegistry } from "./access/devices.ts";
import {
  createThebeHttpContext,
  type ThebeHttpContext,
  type ThebeHttpRoute,
  type HttpContextOptions,
} from "./context.ts";
import { handleHealthEventsCompatibility } from "./routes/system/health.ts";
import { handleMcp } from "./routes/extensions/mcp.ts";
import { handleAgentRoutes } from "./routes/sessions/agent-api.ts";
import { handleActionRoutes } from "./routes/operations/action.ts";
import { handleActivityRoutes } from "./routes/operations/activity.ts";
import { handleArtifactRoutes } from "./routes/operations/artifacts.ts";
import { handleAuditRoutes } from "./routes/operations/audit.ts";
import { handleCapabilityRoutes } from "./routes/operations/capability.ts";
import { handleDiagnosisRoutes } from "./routes/operations/diagnosis.ts";
import { handleTicketRoutes } from "./routes/work/tickets.ts";
import { handleMainSessionRoutes } from "./routes/sessions/main-session.ts";
import { handleEvalRoutes } from "./routes/work/eval.ts";
import { handleScheduleRoutes } from "./routes/work/schedules.ts";
import { handleMcpProductRoutes } from "./routes/extensions/mcp-product.ts";
import { handlePermissionRoutes } from "./routes/operations/permission.ts";
import { handleMcpApprovalRoutes } from "./routes/extensions/mcp-approvals.ts";
import { handleWritePlans } from "./routes/operations/write-plans.ts";
import { handleResourceRoutes } from "./routes/services/resources.ts";
import { handleMemoryRoutes } from "./routes/sessions/memory.ts";
import { handleNotificationRoutes } from "./routes/settings/notifications.ts";
import { handleImRoutes } from "./routes/settings/im.ts";
import { handleSettingsRoutes } from "./routes/settings/settings.ts";
import { handleRuntimeRoutes } from "./routes/settings/runtime.ts";
import { handleStorageRoutes } from "./routes/settings/storage.ts";
import { handleIntegrationsRoutes } from "./routes/services/integrations.ts";
import { handleDownloadsRoutes } from "./routes/services/downloads.ts";
import { handlePersonalRoutes } from "./routes/services/personal.ts";
import { handleHomelabRoutes } from "./routes/services/homelab.ts";
import { handlePluginRoutes } from "./routes/extensions/plugins.ts";
import { handleFileRoutes } from "./routes/services/files.ts";
import { handleSkillRoutes } from "./routes/extensions/skills.ts";
import { handleIconRoutes } from "./routes/extensions/icons.ts";
import { handleSubagentRoutes } from "./routes/sessions/subagent.ts";
import { handleSystemRoutes } from "./routes/system/system.ts";
import { handleMetricsRoutes } from "./routes/system/metrics.ts";
import { handleUsageRoutes } from "./routes/system/usage.ts";
import {
  createOpenApiDocument,
  swaggerUiAsset,
  swaggerUiHtml,
} from "./openapi.ts";
import {
  json,
  createRateLimiter,
  mcpRateLimitFromEnv,
} from "./http-helpers.ts";
import type { TokenCaller } from "./access/token-store.ts";
import type { OAuthHttpIntegration } from "./oauth/service.ts";
import { handleOAuthRoutes } from "./routes/extensions/oauth.ts";
import { handleMachineRoutes } from "./routes/services/machines.ts";
import type { MachineServices } from "../../app/instances/machines.ts";

export type ThebeHttpRouterOptions = Omit<
  HttpContextOptions,
  "caller" | "path" | "mcpOAuth"
> & {
  deviceStoreDir?: string;
  machines?: MachineServices;
  /** Calls a minute an external agent (a scoped token) may make over `/mcp`; 0 is no limit. */
  mcpRateLimit?: number;
  oauth?: OAuthHttpIntegration;
};

export function createThebeHttpRouter(options: ThebeHttpRouterOptions) {
  const deviceRegistry =
    options.deviceRegistry ??
    createDeviceRegistry({ dir: options.deviceStoreDir });
  const mcpLimiter = createRateLimiter({
    limit: options.mcpRateLimit ?? mcpRateLimitFromEnv(),
  });
  // The first matching handler owns the response, including compatibility routes.
  const routes: ThebeHttpRoute[] = [
    handleHealthEventsCompatibility,
    (context) => handleOAuthRoutes(context, options.oauth),
    handleSystemRoutes,
    handleMaintenance,
    handleMetricsRoutes,
    handleUsageRoutes,
    handleDiagnosisRoutes,
    handleActionRoutes,
    handleArtifactRoutes,
    handleActivityRoutes,
    handleReportRoutes,
    handleAuditRoutes,
    handleCapabilityRoutes,
    handleSubagentRoutes,
    handlePermissionRoutes,
    handleWritePlans,
    handleMcpApprovalRoutes,
    handleSkillRoutes,
    handleIconRoutes,
    handleMcpProductRoutes,
    handleResourceRoutes,
    handleNotificationRoutes,
    handleImRoutes,
    handleStorageRoutes,
    handleIntegrationsRoutes,
    handleDownloadsRoutes,
    handlePersonalRoutes,
    handleHomelabRoutes,
    handlePluginRoutes,
    handleFileRoutes,
    (context) => handleMachineRoutes(context, options.machines),
    handleRuntimeRoutes,
    handleSettingsRoutes,
    handleMemoryRoutes,
    handleEvalRoutes,
    handleTicketRoutes,
    handleMainSessionRoutes,
    handleScheduleRoutes,
  ];
  return {
    async handle(request: Request, caller?: TokenCaller): Promise<Response> {
      const context = createThebeHttpContext(request, {
        ...options,
        caller,
        deviceRegistry,
        mcpOAuth: options.oauth !== undefined,
      });

      const oauthPublic = options.oauth?.publicResponse(request);
      if (oauthPublic) return oauthPublic;

      if (request.method === "GET" && context.path === "/openapi.json") {
        return json(createOpenApiDocument(options.version), 200, {
          "cache-control": "no-cache",
        });
      }
      if (request.method === "GET") {
        const assetResponse = swaggerUiAsset(context.path);
        if (assetResponse) return assetResponse;
      }
      if (
        request.method === "GET" &&
        (context.path === "/docs" || context.path === "/swagger")
      ) {
        return new Response(swaggerUiHtml(options.version), {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "content-security-policy":
              "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'",
            "x-content-type-options": "nosniff",
          },
        });
      }

      if (context.path.startsWith("/docs/")) return routeNotFound(context);

      for (const route of routes) {
        const response = await route(context);
        if (response) return response;
      }
      if (isAgentRoute(context.path)) {
        return (await handleAgentRoutes(context)) ?? routeNotFound(context);
      }
      if (context.path === "/mcp") {
        // Stateless: no server-initiated SSE stream (GET) and no session to end (DELETE).
        if (request.method !== "POST") {
          return json(
            {
              ok: false,
              error: "/mcp accepts POST only",
              code: "method_not_allowed",
            },
            405,
            { allow: "POST" }
          );
        }
        // A scoped token is an external agent; the app and the operator's own tokens are not throttled.
        const wait = caller?.scopes ? mcpLimiter.take(caller.name) : undefined;
        if (wait !== undefined) {
          return json(
            {
              ok: false,
              error: `Too many calls over /mcp for ${caller?.name}; try again in ${wait}s (THEBE_MCP_RATE_LIMIT sets the limit)`,
              code: "rate_limited",
            },
            429,
            { "retry-after": String(wait) }
          );
        }
        return handleMcp(context);
      }
      return routeNotFound(context);
    },
  };
}

function routeNotFound(context: ThebeHttpContext): Response {
  return json(
    {
      ok: false,
      error: `No such route: ${context.request.method} ${context.path}`,
      code: "not_found",
    },
    404
  );
}

function isAgentRoute(path: string): boolean {
  return (
    path.startsWith("/v1/session") ||
    path.startsWith("/v1/provider") ||
    path.startsWith("/v1/model") ||
    path.startsWith("/v1/auth")
  );
}

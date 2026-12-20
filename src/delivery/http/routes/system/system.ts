import type { ThebeHttpContext } from "../../context.ts";
import { json, PRODUCT_HTTP_PATH } from "../../http-helpers.ts";
import { buildIsolationReport } from "../../../../agent/security/isolation.ts";
import {
  mcpWritesAllowed,
  remoteBashAllowed,
} from "../../../../agent/security/session-policies.ts";
import { resolveThebeListen } from "../../server/bind.ts";
import { sampleHostTelemetry } from "../../../../app/telemetry.ts";

/** System lifecycle controls and the running-session compatibility view. */
export async function handleSystemRoutes(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  const { request, path, agent } = context;
  if (request.method === "GET" && path === "/v1/system/status") {
    return json({ ok: true, quiesced: Boolean(agent?.isQuiesced()) });
  }
  if (request.method === "GET" && path === "/v1/system/telemetry") {
    return json(await sampleHostTelemetry());
  }
  if (request.method === "GET" && path === "/v1/system/isolation") {
    return json(
      buildIsolationReport({
        workspacePath: context.workspacePath,
        runtimeId: agent?.runtime.runtimeId,
      })
    );
  }
  if (request.method === "GET" && path === PRODUCT_HTTP_PATH.securitySettings) {
    const listen = resolveThebeListen();
    return json({
      remoteBashAllowed: remoteBashAllowed(),
      mcpWritesAllowed: mcpWritesAllowed(),
      allowedHosts: context.allowedHosts ?? listen.allowedHosts,
      bindHost: listen.host,
      bindPort: listen.port,
      tokenConfigured:
        context.tokenConfigured ?? Boolean(process.env.THEBE_TOKEN?.trim()),
      oauthEnabled: Boolean(context.mcpOAuth),
      quiesced: Boolean(agent?.isQuiesced()),
      isolation: buildIsolationReport({
        workspacePath: context.workspacePath,
        runtimeId: agent?.runtime.runtimeId,
      }),
    });
  }
  if (
    request.method !== "POST" ||
    !(
      path === "/v1/system/quiesce" ||
      path === "/v1/system/unquiesce" ||
      path === "/v1/system/reap" ||
      path === "/v1/system/restart"
    )
  ) {
    if (request.method === "GET" && path === "/v1/agent/running") {
      if (!agent) {
        return json({ ok: false, error: "agent service unavailable" }, 503);
      }
      return json({
        sessions: await agent.listSessions({ status: "running" }),
      });
    }
    return undefined;
  }
  if (path === "/v1/system/restart") {
    if (context.caller?.scopes) {
      return json(
        {
          ok: false,
          error: "Full-access Core token required to restart Core",
          code: "token_scope",
        },
        403
      );
    }
    if (!context.onRestart) {
      return json(
        {
          ok: false,
          error: "Restart is not supported by this host runner",
          code: "restart_unsupported",
        },
        501
      );
    }
    const mode = context.restartMode ?? "exit";
    const timer = setTimeout(() => {
      void context.onRestart?.();
    }, 150);
    timer.unref?.();
    return json({ ok: true, status: "restarting", mode }, 202);
  }
  if (!agent) {
    return json({ ok: false, error: "agent service unavailable" }, 503);
  }
  if (path === "/v1/system/quiesce") {
    await agent.quiesce();
    return json({ ok: true, status: "quiesced" });
  }
  if (path === "/v1/system/unquiesce") {
    await agent.unquiesce();
    return json({ ok: true, status: "active" });
  }
  return json({ ok: true, ...(await agent.reapIdleSessions()) });
}

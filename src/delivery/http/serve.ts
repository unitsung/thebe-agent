import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvLocal } from "../../app/config/env.ts";
import { bootstrapThebe } from "../../app/bootstrap.ts";
import {
  buildIsolationReport,
  coreRunsInContainer,
} from "../../agent/security/isolation.ts";
import { prepareInitialWebAccount } from "./access/agent-access.ts";
import { resolveThebeListen } from "./server/bind.ts";
import { drainThebeHttpServer } from "./http-helpers.ts";
import { listenThebeHttp } from "./index.ts";
import { createMcpOnlyHandler } from "./http-helpers.ts";
import {
  splitAdminListeners,
  withAdminWeb,
  withWebFrontDoor,
} from "./server/admin-web.ts";

const here = dirname(fileURLToPath(import.meta.url));
loadEnvLocal(here);

const listen = resolveThebeListen(process.env);
const explicitRestartMode =
  process.env.THEBE_RESTART_MODE?.trim().toLowerCase();
const restartMode: "respawn" | "exit" =
  explicitRestartMode === "exit"
    ? "exit"
    : explicitRestartMode === "respawn"
      ? "respawn"
      : coreRunsInContainer()
        ? "exit"
        : "respawn";
let restartCallback: (() => Promise<void>) | undefined;

const {
  handler: app,
  runtime,
  version,
  token,
  tokenGenerated,
  tokenPath,
  configDir,
  workspacePath,
  quiesce,
  disposeSandboxVms,
  allowedHosts,
  oauth,
} = await bootstrapThebe({
  fromDir: here,
  allowedHosts: listen.allowedHosts,
  webOrigin: listen.webOrigin,
  restartMode,
  onRestart: () => restartCallback?.(),
});

const isolation = buildIsolationReport({
  workspacePath,
  runtimeId: runtime.runtimeId,
});
for (const warning of isolation.warnings) {
  console.warn(`SECURITY: ${warning}`);
}
if (isolation.sandbox.reason) {
  console.warn(`SECURITY: ${isolation.sandbox.reason}`);
}

try {
  const path = await prepareInitialWebAccount(configDir, token);
  if (path) console.log(`THEBE_WEB_INITIAL_PASSWORD_FILE ${path} (admin)`);
} catch {
  console.warn(
    "Could not provision the initial Web password. Use the shared owner key for setup."
  );
}

const split = listen.webOrigin
  ? splitAdminListeners(
      app,
      join(here, "web"),
      allowedHosts,
      listen.webOrigin,
      listen.port
    )
  : undefined;
const main = split?.main ?? withAdminWeb(app, join(here, "web"), allowedHosts);
const { server, url, bind } = await listenThebeHttp(main, {
  host: listen.host,
  port: listen.port,
  ...(oauth
    ? {
        nodeMiddleware: (request, response) =>
          oauth.handleNode(request, response),
      }
    : {}),
});
console.log(`THEBE_LISTEN ${url} (${version}) bind=${bind}`);
console.log(`THEBE_DOCS ${url}/docs`);
if (!split) console.log(`THEBE_WEB ${url}/web/`);
const web = listen.webPort
  ? await listenThebeHttp(
      split?.browser ?? withWebFrontDoor(app, join(here, "web"), allowedHosts),
      { host: listen.host, port: listen.webPort }
    )
  : undefined;
if (web) {
  console.log(`THEBE_WEB_LISTEN ${web.url}/ bind=${web.bind}`);
}
const gateway = listen.mcpPort
  ? await listenThebeHttp(createMcpOnlyHandler(app), {
      host: listen.mcpHost,
      port: listen.mcpPort,
      ...(oauth
        ? {
            nodeMiddleware: (request, response) =>
              oauth.handleNode(request, response),
          }
        : {}),
    })
  : undefined;
if (gateway) {
  console.log(`THEBE_MCP_LISTEN ${gateway.url}/mcp bind=${gateway.bind}`);
}
if (tokenGenerated) {
  console.log(`THEBE_TOKEN ${token}`);
  if (tokenPath) {
    console.log(`THEBE_TOKEN_FILE ${tokenPath}`);
  }
  console.log(
    "New token generated; paste it into the app. It is saved and reused on restart."
  );
}

let shuttingDown = false;
const shutdown = (signal: string) => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.error(`received ${signal}; draining`);
  const force = setTimeout(() => process.exit(1), 8_000);
  force.unref?.();
  void drainThebeHttpServer(server, () => quiesce(), [
    web?.server,
    gateway?.server,
  ])
    .catch(() => {})
    .finally(async () => {
      // Requests have drained. Close the OS-sandbox proxies so they do not
      // outlive Core.
      await disposeSandboxVms().catch(() => {});
      clearTimeout(force);
      process.exit(0);
    });
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

restartCallback = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.error(`restarting Core (mode=${restartMode})...`);
  const force = setTimeout(() => process.exit(1), 8_000);
  force.unref?.();
  try {
    await drainThebeHttpServer(server, () => quiesce(), [
      web?.server,
      gateway?.server,
    ]);
  } catch {
    // ignore drain error on restart
  }
  await disposeSandboxVms().catch(() => {});
  clearTimeout(force);
  if (restartMode === "respawn") {
    const child = spawn(process.execPath, process.argv.slice(1), {
      cwd: process.cwd(),
      env: process.env,
      detached: true,
      stdio: "ignore",
    });
    child.unref();
  }
  process.exit(0);
};

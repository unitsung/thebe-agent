import type { ThebeAgent } from "../../agent/index.ts";
import type { NotificationService } from "../../agent/notifications/service.ts";
import type { NotificationChannelConfigService } from "../../agent/notifications/channel-config-service.ts";
import type { ImGateway } from "../../agent/im/gateway.ts";
import { json } from "./http-helpers.ts";
import type { DeviceRegistry } from "./devices.ts";
import type { PushOutboxStatus } from "./http-helpers.ts";
import type { QuietHoursStore } from "../../agent/notifications/quiet-hours.ts";
import type { TokenCaller } from "./token-store.ts";
import type { PushInvitations } from "../../app/push/invitations.ts";
import type { NotificationDeliveryRecord } from "../../agent/notifications/types.ts";
import type { RuntimeSettings } from "../../app/runtime-settings.ts";
import type { PluginsService } from "../../app/plugins-service.ts";
import type { FilesService } from "../../app/files-service.ts";
import type { HomelabService } from "../../app/homelab-service.ts";

/** The shared seam between HTTP dispatch and focused route modules. */
export type ThebeHttpContext = {
  request: Request;
  url: URL;
  path: string;
  parts: string[];
  version: string;
  agent?: ThebeAgent;
  /** Who sent the request and what their token may do; absent when no token is configured. */
  caller?: TokenCaller;
  /** Durable device registration state used by the device push endpoint. */
  deviceRegistry?: DeviceRegistry;
  /** Where devices register for push and the key Core signs events with; absent when push is off. */
  pushIdentity?: {
    publicKey: string;
    relayUrl: string;
    signPairingChallenge?: (challenge: string) => string;
    invitations?: PushInvitations;
  };
  /** Push delivery state for the health response; absent when push is off. */
  pushOutbox?: {
    status(): PushOutboxStatus;
    history?(limit: number): NotificationDeliveryRecord[];
    sendTest?(relayDeviceId: string): Promise<string>;
    syncRevocations?(): Promise<void>;
  };
  /** The daily window in which Core holds its pushes. */
  quietHours?: QuietHoursStore;
  /** Multi-channel notifications: settings, routing, and the durable outbox. */
  notifications?: NotificationService;
  /** Owner-only channel credential config and its live adapter rebuild. */
  notificationConfig?: NotificationChannelConfigService;
  /** Two-way IM channels, their bindings and durable inbound queue. */
  im?: ImGateway;
  /** Whether the optional MCP OAuth authorization server is configured. */
  mcpOAuth?: boolean;
  /** The authorization boundary, used by the isolation report. */
  workspacePath?: string;
  /** Host allowlist configured on this Core listener. */
  allowedHosts?: string[];
  /** Whether token authentication is configured on this Core listener. */
  tokenConfigured?: boolean;
  /** The next-start runtime preference persisted in config.json. */
  runtimeSettings?: RuntimeSettings;
  /** Host restart hook for `/v1/system/restart`. */
  onRestart?: () => Promise<void> | void;
  restartMode?: "respawn" | "exit";
  plugins?: PluginsService;
  files?: FilesService;
  homelab?: HomelabService;
};

export type ThebeHttpRoute = (
  context: ThebeHttpContext
) => Response | undefined | Promise<Response | undefined>;

/** The path as routes match it: no trailing slash. The token scope gate uses this same function. */
export function normalizedPath(url: URL): string {
  return url.pathname.replace(/\/$/, "") || "/";
}

export function createThebeHttpContext(
  request: Request,
  options: {
    version: string;
    agent?: ThebeAgent;
    caller?: TokenCaller;
    path?: string;
    deviceRegistry?: DeviceRegistry;
    pushIdentity?: ThebeHttpContext["pushIdentity"];
    pushOutbox?: ThebeHttpContext["pushOutbox"];
    quietHours?: QuietHoursStore;
    notifications?: ThebeHttpContext["notifications"];
    notificationConfig?: ThebeHttpContext["notificationConfig"];
    im?: ThebeHttpContext["im"];
    mcpOAuth?: boolean;
    workspacePath?: string;
    allowedHosts?: string[];
    tokenConfigured?: boolean;
    runtimeSettings?: RuntimeSettings;
    onRestart?: () => Promise<void> | void;
    restartMode?: "respawn" | "exit";
    plugins?: PluginsService;
    files?: FilesService;
    homelab?: HomelabService;
  }
): ThebeHttpContext {
  const url = new URL(request.url);
  const path = options.path ?? normalizedPath(url);
  return {
    request,
    url,
    path,
    parts: path.split("/").filter(Boolean),
    version: options.version,
    agent: options.agent,
    caller: options.caller,
    deviceRegistry: options.deviceRegistry,
    pushIdentity: options.pushIdentity,
    pushOutbox: options.pushOutbox,
    quietHours: options.quietHours,
    notifications: options.notifications,
    notificationConfig: options.notificationConfig,
    im: options.im,
    mcpOAuth: options.mcpOAuth,
    workspacePath: options.workspacePath,
    allowedHosts: options.allowedHosts,
    tokenConfigured: options.tokenConfigured,
    runtimeSettings: options.runtimeSettings,
    onRestart: options.onRestart,
    restartMode: options.restartMode,
    plugins: options.plugins,
    files: options.files,
    homelab: options.homelab,
  };
}

export function agentUnavailable(): Response {
  return json({ ok: false, error: "agent service unavailable" }, 503);
}

export function quiescedWrite(context: ThebeHttpContext): Response | undefined {
  if (!context.agent?.isQuiesced()) {
    return undefined;
  }
  return json(
    {
      ok: false,
      error:
        "System is quiesced for maintenance; write operations are temporarily disabled",
    },
    503
  );
}

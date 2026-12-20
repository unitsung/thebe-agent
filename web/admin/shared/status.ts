import { AdminApiError, errorMessage } from "./api.ts";
import type {
  AdminApi,
  Device,
  OAuthConnection,
  Json,
  MachineService,
  McpServer,
  McpTool,
  PushIdentity,
  Schedule,
  Skill,
} from "./types.ts";

export function isPairedForPush(device: Device) {
  return Boolean(device.relayDeviceId) && !device.revocation;
}

export async function loadAdminStatus(apiCall: AdminApi) {
  const [health, system] = await Promise.all([
    apiCall("/v1/health"),
    apiCall("/v1/system/status"),
  ]);
  const oauthEnabled =
    Array.isArray(health.capabilities) &&
    health.capabilities.includes("mcp-oauth");
  const errors: string[] = [];

  async function load<T>(path: string, read: (data: Json) => T) {
    try {
      return read(await apiCall(path));
    } catch (reason) {
      if (reason instanceof AdminApiError && reason.status === 401)
        throw reason;
      errors.push(`${path} · ${errorMessage(reason)}`);
      return null;
    }
  }

  function loadList<T>(path: string, key: string) {
    return load(path, (data) => {
      const rows = data[key];
      if (!Array.isArray(rows))
        throw new Error(`The server did not return ${key}`);
      return rows as T[];
    });
  }

  const [
    security,
    skills,
    schedules,
    servers,
    machineServices,
    devices,
    pushIdentity,
    oauth,
  ] = await Promise.all([
    load("/v1/settings/security", (data) => data),
    loadList<Skill>("/v1/skills", "skills"),
    loadList<Schedule>("/v1/schedules", "schedules"),
    loadList<McpServer>("/v1/extensions/mcp/servers", "servers"),
    loadList<MachineService>("/v1/machines/services", "services"),
    loadList<Device>("/v1/push/devices", "devices"),
    load<PushIdentity>("/v1/push/identity", (data) => ({
      invitationsAvailable: data.invitationsAvailable === true,
      testAvailable: data.testPushAvailable === true,
    })),
    oauthEnabled
      ? loadList<OAuthConnection>("/v1/oauth/connections", "connections")
      : null,
  ]);
  return {
    version: { ...health, ...system } as Json,
    security,
    skills,
    schedules,
    servers,
    machineServices,
    devices,
    pushIdentity,
    oauthEnabled,
    connections: oauth,
    errors,
  };
}

export type AdminStatus = Awaited<ReturnType<typeof loadAdminStatus>>;

export async function loadMcpTools(apiCall: AdminApi) {
  const { tools } = await apiCall("/v1/extensions/mcp/tools");
  if (!Array.isArray(tools)) throw new Error("The server did not return tools");
  return tools as McpTool[];
}

export function mcpConnectionStatus(
  server: McpServer,
  services: MachineService[] | null
) {
  if (server.disabled) return "Disabled";
  return connectionStatus(
    services?.find((item) => item.id === "mcp:" + server.name)?.check?.status ??
      "configured"
  );
}
export function connectionStatus(status: unknown) {
  switch (status) {
    case "configured":
      return "Configured";
    case "online":
      return "Online";
    case "unauthorized":
      return "Unauthorized";
    case "offline":
      return "Offline";
    case "no_schema":
      return "No schema";
    case "error":
      return "Failed";
    case "disabled":
      return "Disabled";
    default:
      return "Not tested";
  }
}

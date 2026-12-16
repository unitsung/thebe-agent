import { AdminApiError, errorMessage } from "./api.ts";
import type {
  AdminApi,
  Device,
  Json,
  MachineService,
  McpServer,
  McpTool,
  PushIdentity,
  Schedule,
  Skill,
} from "./types.ts";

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
      if (!Array.isArray(rows)) throw new Error(`Core did not return ${key}`);
      return rows as T[];
    });
  }

  const [
    security,
    skills,
    schedules,
    servers,
    tools,
    machineServices,
    devices,
    pushIdentity,
    oauth,
  ] = await Promise.all([
    load("/v1/settings/security", (data) => data),
    loadList<Skill>("/v1/skills", "skills"),
    loadList<Schedule>("/v1/schedules", "schedules"),
    loadList<McpServer>("/v1/extensions/mcp/servers", "servers"),
    loadList<McpTool>("/v1/extensions/mcp/tools", "tools"),
    loadList<MachineService>("/v1/machines/services", "services"),
    loadList<Device>("/v1/push/devices", "devices"),
    load<PushIdentity>("/v1/push/identity", (data) => ({
      invitationsAvailable: data.invitationsAvailable === true,
      testAvailable: data.testPushAvailable === true,
    })),
    oauthEnabled
      ? loadList<Json>("/v1/oauth/connections", "connections")
      : null,
  ]);
  return {
    version: { ...health, ...system } as Json,
    security,
    skills,
    schedules,
    servers,
    tools,
    machineServices,
    devices,
    pushIdentity,
    oauthEnabled,
    connections: oauth,
    errors,
  };
}

export type AdminStatus = Awaited<ReturnType<typeof loadAdminStatus>>;

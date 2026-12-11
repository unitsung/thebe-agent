import { errorMessage, list } from "./api.ts";
import type {
  AdminApi,
  Device,
  Json,
  McpServer,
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

  async function load(path: string) {
    try {
      return await apiCall(path);
    } catch (reason) {
      errors.push(`${path} · ${errorMessage(reason)}`);
      return null;
    }
  }

  const [
    security,
    skills,
    schedules,
    servers,
    tools,
    devices,
    pushIdentity,
    oauth,
  ] = await Promise.all([
    load("/v1/settings/security"),
    load("/v1/skills"),
    load("/v1/schedules"),
    load("/v1/extensions/mcp/servers"),
    load("/v1/extensions/mcp/tools"),
    load("/v1/push/devices"),
    load("/v1/push/identity"),
    oauthEnabled ? load("/v1/oauth/connections") : null,
  ]);
  return {
    version: { ...health, ...system },
    security,
    skills: skills && list<Skill>(skills, "skills"),
    schedules: schedules && list<Schedule>(schedules, "schedules"),
    servers: servers && list<McpServer>(servers, "servers"),
    tools: tools && list<Json>(tools, "tools"),
    devices: devices && list<Device>(devices, "devices"),
    invitationsAvailable: pushIdentity?.invitationsAvailable === true,
    oauthEnabled,
    connections: oauth && list<Json>(oauth, "connections"),
    errors,
  };
}

export type AdminStatus = Awaited<ReturnType<typeof loadAdminStatus>>;

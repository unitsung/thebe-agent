import type { GoalSchedule } from "../../../src/agent/schedules/types.ts";
import type {
  HomelabCapability,
  McpServerInfo,
} from "../../../src/agent/extensions/mcp.ts";

export type Json = Record<string, unknown>;
export type Skill = {
  name: string;
  description: string;
  scope: string;
  editable: boolean;
  enabled: boolean;
};
export type Schedule = GoalSchedule;
export type McpTool = Pick<
  HomelabCapability,
  "id" | "name" | "description" | "serverName" | "permission"
>;
export type McpServer = McpServerInfo;
export type MachineService = {
  id: string;
  canCheck: boolean;
  check?: Json | null;
};
export type Device = {
  registrationId: string;
  alias?: string;
  platform: string;
  categories: string[];
  relayDeviceId?: string;
  revocation?: string;
};
export type PushIdentity = {
  invitationsAvailable: boolean;
  testAvailable: boolean;
};
export type AdminApi = (
  path: string,
  method?: string,
  body?: unknown
) => Promise<Json>;
export type AdminAction = (
  run: () => Promise<unknown>,
  success: string,
  refreshAfter?: boolean
) => Promise<boolean>;

export const pathName = (name: string) => encodeURIComponent(name);
export const when = (value?: string, language = "zh-CN") =>
  value ? new Date(value).toLocaleString(language) : "—";

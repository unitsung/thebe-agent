import type { GoalSchedule } from "../../../src/agent/schedules/types.ts";

export type Json = Record<string, unknown>;
export type Skill = {
  name: string;
  description: string;
  scope: string;
  editable: boolean;
  enabled: boolean;
};
export type Schedule = GoalSchedule;
export type McpServer = {
  name: string;
  command?: string;
  url?: string;
  status?: string;
  disabled?: boolean;
  configSource?: string;
};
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

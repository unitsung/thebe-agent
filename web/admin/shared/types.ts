import type { NotificationDeliveryRecord } from "../../../src/agent/communication/notifications/types.ts";
import type { GoalSchedule } from "../../../src/agent/orchestration/schedules/types.ts";
import type {
  HomelabCapability,
  McpServerInfo,
} from "../../../src/agent/extensions/mcp.ts";
import { formatDateTime } from "./format.ts";

export type Json = Record<string, unknown>;
export type Skill = {
  name: string;
  description: string;
  scope: string;
  editable: boolean;
  enabled: boolean;
  title?: string;
  kind?: "expert";
  sourceUrl?: string;
};
export type Schedule = GoalSchedule;
export type McpTool = Pick<
  HomelabCapability,
  "id" | "name" | "description" | "serverName" | "permission" | "originalName"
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
  revocationCheck?: { lastAt: string; nextAt: string };
  delivery?: {
    latestTest?: NotificationDeliveryRecord;
    latestAlert?: NotificationDeliveryRecord;
    lastFailure?: NotificationDeliveryRecord;
  };
};
export interface OAuthConnection {
  id: string;
  clientId: string;
  clientName: string;
  scopes: string[];
  createdAt: string;
  expiresAt?: string;
  refreshToken: boolean;
}
export type PushIdentity = {
  invitationsAvailable: boolean;
  testAvailable: boolean;
  ticketAlertsAvailable: boolean;
  relayStatus?: "approval_only" | "extended" | "unknown";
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
export const when = (value?: string, _language?: string) =>
  formatDateTime(value);

export function expiryDelay(expiresAt: string, now = Date.now()) {
  const expiresMs = Date.parse(expiresAt);
  return Number.isFinite(expiresMs) ? Math.max(0, expiresMs - now) : undefined;
}
export function healthWarnings(
  health: Json | null,
  security: Json | null,
  t: (value: string) => string
) {
  const warnings: string[] = [];
  const isolation = security?.isolation as Json | undefined;
  if (Array.isArray(isolation?.warnings))
    warnings.push(
      ...isolation.warnings.filter((v): v is string => typeof v === "string")
    );
  if (Array.isArray(health?.sources))
    for (const source of health.sources) {
      if (source?.state === "failing" || source?.consecutiveFailures > 0)
        warnings.push(
          String(source.id) + " · " + String(source.lastError || t("Failed"))
        );
    }
  const push = health?.push as Json | undefined;
  const storage = push?.storage as Json | undefined;
  if (storage?.state === "write_error" || storage?.state === "read_error") {
    warnings.push(t("Unsaved push changes") + " · " + storage.unsavedChanges);
  }
  if (
    typeof push?.consecutiveFailures === "number" &&
    push.consecutiveFailures > 0
  )
    warnings.push(t("Push failures") + " · " + push.consecutiveFailures);
  return warnings;
}

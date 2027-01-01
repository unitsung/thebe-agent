import type {
  NoticeCategory,
  NoticePriority,
  NotificationSettings,
  NotificationTarget,
  QuietHours,
} from "../../../../src/agent/communication/notifications/types.ts";
import type { AdminApi } from "../../shared/types.ts";
import { AdminApiError } from "../../shared/api.ts";

export const decisions = [
  "disabled",
  "filtered",
  "duplicate",
  "unavailable",
  "digest",
  "rate_limited",
  "quiet",
  "queue",
] as const;
export type Route = {
  targetId: string;
  available: boolean;
  decision: (typeof decisions)[number];
  notBefore?: string;
};

export async function previewRoutes(
  api: AdminApi,
  settings: NotificationSettings,
  category: NoticeCategory,
  priority: NoticePriority
) {
  const response = await api("/v1/notifications/preview", "POST", {
    category,
    priority,
  });
  const targets = response.targets;
  if (
    response.updatedAt !== settings.updatedAt ||
    response.category !== category ||
    response.priority !== priority ||
    !Array.isArray(targets) ||
    targets.length !== settings.targets.length ||
    typeof response.adapterRevision !== "string" ||
    !response.adapterRevision ||
    targets.some(
      (row, index) =>
        row?.targetId !== settings.targets[index]?.id ||
        typeof row.available !== "boolean" ||
        !decisions.includes(row.decision)
    )
  )
    throw new AdminApiError(
      409,
      "Notification targets changed",
      "notification_settings_changed"
    );
  return {
    targets: targets as Route[],
    updatedAt: settings.updatedAt,
    adapterRevision: response.adapterRevision as string,
  };
}

export async function prepareTest(
  api: AdminApi,
  settings: NotificationSettings,
  target: NotificationTarget,
  trackReceipt: boolean
) {
  const preview = await previewRoutes(api, settings, "pipeline", "normal");
  if (!preview.targets.find((row) => row.targetId === target.id)?.available)
    throw new AdminApiError(409, "Notification channel unavailable");
  return {
    targetId: target.id,
    expectedUpdatedAt: preview.updatedAt,
    adapterRevision: preview.adapterRevision,
    requestId: Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) =>
      v.toString(16).padStart(2, "0")
    ).join(""),
    ...(trackReceipt ? { trackReceipt: true } : {}),
  };
}
export type TestRequest = Awaited<ReturnType<typeof prepareTest>>;
export async function submitTest(api: AdminApi, request: TestRequest) {
  const data = await api("/v1/notifications/test", "POST", request);
  if (
    data.targetId !== request.targetId ||
    typeof data.eventId !== "string" ||
    !data.eventId ||
    typeof data.recorded !== "boolean" ||
    typeof data.status !== "string" ||
    !["sent", "unknown", "retry", "discard"].includes(data.status) ||
    data.ok !== (data.status === "sent")
  )
    throw new Error("Unconfirmed test");
  return data;
}
export function validQuiet(value?: QuietHours) {
  if (!value) return true;
  if (
    value.start === value.end ||
    ![value.start, value.end].every((item) =>
      /^([01]\d|2[0-3]):[0-5]\d$/.test(item)
    )
  )
    return false;
  if (value.timeZone !== undefined) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value.timeZone });
    } catch {
      return false;
    }
  }
  return true;
}
export function validMinutes(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= 1440;
}
export function allowsReport(
  categories: NotificationTarget["categories"],
  priority?: NoticePriority
) {
  return (
    priority !== "critical" &&
    (categories === "all" || categories.includes("completed"))
  );
}
export function wechatLoginPath(id: unknown) {
  if (typeof id !== "string" || !id || id === "." || id === "..")
    throw new Error("Invalid login");
  return "/v1/im/logins/" + encodeURIComponent(id);
}

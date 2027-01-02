import { string } from "../tasks/catalog.ts";
import { containsCredential } from "../../../../src/agent/security/redaction.ts";
import { AdminApiError } from "../../shared/api.ts";

export type Copy = (zh: string, en: string) => string;
export class Changed extends Error {}
export class UnknownResult extends Error {}
export function failure(error: unknown, copy: Copy) {
  if (
    error instanceof Changed ||
    (error instanceof AdminApiError && error.status === 409)
  )
    return copy(
      "目标或配置已变化，请刷新后重试。",
      "Target or configuration changed. Refresh before retrying."
    );
  if (error instanceof UnknownResult)
    return copy(
      "操作结果未确认，请刷新核对，不要重复提交。",
      "Outcome unconfirmed. Refresh and check before resubmitting."
    );
  if (error instanceof AdminApiError) {
    if (error.status === 403 || error.status === 401)
      return copy("需要所有者权限。", "Owner access required.");
    if (error.status === 404 || error.status === 405)
      return copy(
        "当前版本或服务不支持此功能。",
        "Unsupported by this version or service."
      );
    if (error.status === 400)
      return copy(
        "检查参数、连接和服务配置。",
        "Check the input and service configuration."
      );
  }
  return copy(
    "无法获取结果，请检查连接并刷新。",
    "Result unavailable. Check connectivity and refresh."
  );
}
export function safe(value: unknown) {
  const text = string(value);
  return text &&
    !containsCredential(text) &&
    !/https?:\/\/\S*[@?#]|[\p{Cc}\p{Cf}]/iu.test(text)
    ? text
    : "";
}

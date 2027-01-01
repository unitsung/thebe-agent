import type { RuntimeModelRef } from "../../runtime/interface.ts";

export const expertReadTools = [
  "ls",
  "find",
  "grep",
  "read",
  "container_list",
  "container_inspect",
  "container_logs",
  "download_list",
  "download_status",
  "files_list",
  "files_largest",
  "storage_space",
];
export const expertWriteTools = ["edit", "write"];
export const expertName = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function validExpertModel(value: unknown): value is RuntimeModelRef {
  if (!value || typeof value !== "object") return false;
  const { providerId, modelId } = value as Record<string, unknown>;
  return (
    typeof providerId === "string" &&
    /^[^\s/"'\p{Cc}]+$/u.test(providerId) &&
    typeof modelId === "string" &&
    /^[^\s"'\p{Cc}]+$/u.test(modelId)
  );
}

export function validExpertLimit(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function validExpertTools(
  value: unknown,
  allowWrites: boolean
): value is string[] {
  return (
    Array.isArray(value) &&
    value.every(
      (tool) =>
        typeof tool === "string" &&
        (expertReadTools.includes(tool) ||
          (allowWrites && expertWriteTools.includes(tool)))
    )
  );
}

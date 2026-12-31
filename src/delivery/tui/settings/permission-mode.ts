import {
  parsePermissionMode,
  type PermissionMode,
} from "../../../agent/runtime/interface.ts";

export function permissionModeLabel(mode: PermissionMode) {
  if (mode === "manual") return "Manual";
  if (mode === "auto") return "Auto";
  if (mode === "bypassPermissions") return "Full Access";
  return mode;
}

export function parseTuiPermissionMode(value: string) {
  const name = value.toLowerCase();
  if (name === "full access" || name === "fullaccess")
    return "bypassPermissions";
  if (name === "manual" || name === "auto") return name;
  return parsePermissionMode(value);
}

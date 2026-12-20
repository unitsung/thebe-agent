export function budgetInput(daily: string, ratios: string) {
  const dailyTokens = Number(daily);
  if (!daily.trim() || !Number.isSafeInteger(dailyTokens) || dailyTokens < 0)
    throw new Error("Enter a non-negative integer.");
  const thresholds = ratios.trim() ? ratios.split(/[,，]/).map(Number) : [];
  if (thresholds.some((n) => !Number.isFinite(n) || n <= 0 || n > 1))
    throw new Error("Each threshold must be greater than 0 and at most 1.");
  return { dailyTokens, thresholds };
}

export function policyInput(acceptMode: string, fields: string[]) {
  const rules = fields.map((text) => text.trim()).filter(Boolean);
  if (rules.length > 20 || rules.some((text) => text.length > 500))
    throw new Error("Use up to 20 rules of 500 characters each.");
  if (!["off", "observe", "auto"].includes(acceptMode))
    throw new Error("Invalid mode");
  return { acceptMode, rules };
}

export const permissionLabels: Record<string, string> = {
  plan: "Plan only",
  manual: "Ask each time",
  acceptEdits: "Allow edits",
  bypassPermissions: "Bypass permissions",
};
export const permissionModes = Object.keys(permissionLabels);
export function permissionChange(mode: string) {
  if (!permissionModes.includes(mode)) throw new Error("Invalid mode");
  return { mode, confirm: mode === "bypassPermissions" };
}

export type AuditFilters = { identity: string; method: string; result: string };
export function auditPath(filters: AuditFilters, cursor?: string) {
  const params = new URLSearchParams({ limit: "25" });
  for (const key of ["identity", "method", "result"] as const) {
    const value = filters[key].trim();
    if (value) params.set(key, value);
  }
  if (cursor) params.set("cursor", cursor);
  return "/v1/audit?" + params;
}

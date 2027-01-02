/** Blank weekly or monthly text removes that limit; omitted arguments leave it unchanged. */
export function budgetInput(
  daily: string,
  ratios: string,
  weekly?: string,
  monthly?: string
) {
  const limit = (text: string) => {
    const tokens = Number(text);
    if (!text.trim() || !Number.isSafeInteger(tokens) || tokens < 0)
      throw new Error("Enter a non-negative integer.");
    return tokens;
  };
  const longer = (text: string) => (text.trim() ? limit(text) : null);
  const dailyTokens = limit(daily);
  const thresholds = ratios.trim() ? ratios.split(/[,，]/).map(Number) : [];
  if (thresholds.some((n) => !Number.isFinite(n) || n <= 0 || n > 1))
    throw new Error("Each threshold must be greater than 0 and at most 1.");
  return {
    dailyTokens,
    thresholds,
    ...(weekly === undefined ? {} : { weeklyTokens: longer(weekly) }),
    ...(monthly === undefined ? {} : { monthlyTokens: longer(monthly) }),
  };
}

export function classifierName(model: unknown) {
  if (
    model &&
    typeof model === "object" &&
    "providerId" in model &&
    typeof model.providerId === "string" &&
    "modelId" in model &&
    typeof model.modelId === "string"
  )
    return `${model.providerId}/${model.modelId}`;
  return "";
}

export function classifierMode(model: unknown) {
  return model &&
    typeof model === "object" &&
    "mode" in model &&
    model.mode === "chat"
    ? "chat"
    : "native";
}

export function classifierChange(
  value: string,
  current?: unknown,
  mode: unknown = classifierMode(current)
) {
  const name = value.trim();
  if (!name) return classifierName(current) ? { classifier: null } : {};
  if (mode !== "chat" && mode !== "native") throw new Error("Invalid mode");
  if (name === classifierName(current) && mode === classifierMode(current))
    return {};
  const slash = name.indexOf("/");
  const providerId = name.slice(0, slash).trim();
  const modelId = name.slice(slash + 1).trim();
  if (slash < 1 || !providerId || !modelId || modelId.startsWith("/"))
    throw new Error("Enter a provider and model separated by a slash.");
  return {
    classifier: { providerId, modelId, ...(mode === "chat" ? { mode } : {}) },
  };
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
  manual: "Manual (ask each time)",
  auto: "Auto (model decides)",
  acceptEdits: "Allow edits",
};
export const permissionModes = Object.keys(permissionLabels);
export function permissionChange(mode: string) {
  if (!permissionModes.includes(mode)) throw new Error("Invalid mode");
  return { mode };
}

export type AuditFilters = { identity: string; method: string; result: string };
export function auditPath(filters: AuditFilters, cursor?: string, limit = 25) {
  const params = new URLSearchParams({ limit: String(limit) });
  for (const key of ["identity", "method", "result"] as const) {
    const value = filters[key].trim();
    if (value) params.set(key, value);
  }
  if (cursor) params.set("cursor", cursor);
  return "/v1/audit?" + params;
}

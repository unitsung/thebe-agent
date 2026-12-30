import type {
  RecipeInput,
  RecipeSchedule,
} from "../../../../src/agent/orchestration/schedules/recipe-schema.ts";

export type Instance = {
  instanceId: string;
  connectionRevision: string;
  displayName: string;
  serviceType: string;
  capabilities: string[];
};
export function inspectionTarget(instance: Instance) {
  const { serviceType, capabilities } = instance;
  if (!Array.isArray(capabilities)) return;
  if (serviceType === "local" && capabilities.includes("storage_space"))
    return "storage_space";
  if (
    ["arcane", "docker_proxy"].includes(serviceType) &&
    capabilities.includes("container_list")
  )
    return "container_list";
  if (
    ["aria2", "qbittorrent"].includes(serviceType) &&
    capabilities.includes("download_list")
  )
    return "download_list";
}

export function inspectionInput(
  target: Instance,
  data: FormData,
  current?: RecipeSchedule
): RecipeInput {
  const capability = inspectionTarget(target);
  if (!capability) throw new Error("Choose a configured instance");
  const binding = {
    instanceId: target.instanceId,
    connectionRevision: target.connectionRevision,
    contract: "inspection.v1",
    assertion: "no_anomalies",
  } as const;
  const base = {
    kind: "recipe" as const,
    title: String(data.get("title") ?? "").trim(),
    startAt: current?.startAt ?? new Date(Date.now() + 300000).toISOString(),
    ...(current?.cron
      ? { cron: current.cron, timeZone: current.timeZone }
      : data.get("interval")
        ? { intervalMinutes: Number(data.get("interval")) }
        : {}),
  };
  if (capability === "storage_space") {
    const alertBelowPercent = Number(data.get("alert"));
    const recoverAtPercent = Number(data.get("recover"));
    const consecutiveChecks = Number(data.get("checks"));
    if (!(recoverAtPercent > alertBelowPercent))
      throw new Error("Recovery must be above the alert threshold");
    return {
      ...base,
      recipe: {
        ...binding,
        capability,
        alertBelowPercent,
        recoverAtPercent,
        consecutiveChecks,
      },
    };
  }
  return {
    ...base,
    recipe: {
      ...binding,
      capability,
      ...(data.get("minimum")
        ? { minimumChecked: Number(data.get("minimum")) }
        : {}),
    },
  };
}

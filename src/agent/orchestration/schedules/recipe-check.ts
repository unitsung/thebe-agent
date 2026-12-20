import {
  DOWNLOAD_ENGINES,
  type DownloadProvider,
} from "../../capabilities/pipeline/interface.ts";
import type { Recipe, Evidence, Finding } from "./recipe-schema.ts";
import type { CreateThebeAgentOptions } from "../../interface.ts";
import { inspectContainers } from "../../capabilities/inspections/containers.ts";
import { inspectDownloads } from "../../capabilities/inspections/downloads.ts";
import {
  inspectionCoverage,
  type Inspection,
} from "../../capabilities/inspections/page.ts";
import { key } from "../tickets/helpers.ts";
import type { InstanceBinding } from "./types.ts";
import { ProviderError } from "../../capabilities/containers.ts";

export type InspectionProviders = Pick<
  CreateThebeAgentOptions,
  "provider" | "containerBinding"
> & { downloads?: DownloadProvider };

function evaluate<T extends { id: string }>(
  input: Recipe,
  trigger: Evidence["trigger"],
  source: Inspection<T>,
  reason: (item: T) => Finding["reason"]
): Evidence {
  const coverage = inspectionCoverage(source, false);
  const status = source.anomalies
    ? "anomaly"
    : source.unreachable?.length
      ? "offline"
      : source.windows?.length
        ? "window_limited"
        : source.checked < (input.minimumChecked ?? 0)
          ? "assertion_failed"
          : "passed";
  return {
    trigger,
    status,
    ...coverage,
    anomalies: source.anomalies,
    findings: source.rows
      .slice(0, Math.min(source.anomalies, 10))
      .map((item) => ({
        resource: key("recipe-resource", input.instanceId, item.id),
        reason: reason(item),
      })),
  };
}

export function bindInspection(options: InspectionProviders, input: Recipe) {
  const matches = (target?: InstanceBinding) =>
    target?.instanceId === input.instanceId &&
    target.connectionRevision === input.connectionRevision;
  if (input.capability === "container_list") {
    if (!matches(options.containerBinding?.())) return;
    return async (trigger: Evidence["trigger"]) =>
      evaluate(
        input,
        trigger,
        inspectContainers(
          await options.provider.listContainers({ inspection: true })
        ),
        (item) =>
          item.health === "unhealthy"
            ? "unhealthy"
            : item.state !== "running"
              ? "non_running"
              : item.health === "starting"
                ? "starting"
                : "missing_health"
      );
  }
  const { downloads } = options;
  if (!downloads?.connection) return;
  for (const engine of DOWNLOAD_ENGINES) {
    const bound = downloads.connection(engine);
    if (matches(bound) && bound?.capabilities?.includes("download_list")) {
      return async (trigger: Evidence["trigger"]) =>
        evaluate(
          input,
          trigger,
          await inspectDownloads(downloads, { engine }),
          (item) => (item.phase === "error" ? "errored" : "no_progress")
        );
    }
  }
}

export async function checkInspection(
  options: InspectionProviders,
  input: Recipe,
  manual: boolean
): Promise<Evidence> {
  const trigger = manual ? "manual" : "scheduled";
  const unavailable: Evidence = {
    trigger,
    status: "binding_changed",
    checked: 0,
    anomalies: 0,
    flags: [],
    findings: [],
  };
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = bindInspection(options, input);
    if (!read) return unavailable;
    // One unresponsive provider must not block every other scheduled occurrence.
    const timeout = new Promise<never>((_, reject) => {
      deadline = setTimeout(
        () => reject(new ProviderError("UNREACHABLE", "Inspection timed out")),
        30_000
      );
    });
    const result = await Promise.race([read(trigger), timeout]).catch(
      (error): Evidence => {
        if (error instanceof ProviderError && error.code === "CONTRACT_DRIFT")
          return { ...unavailable, status: "contract_drift" };
        if (error instanceof ProviderError && error.code === "UNAUTHORIZED")
          return { ...unavailable, status: "unauthorized" };
        return {
          ...unavailable,
          status: "offline",
          flags: ["partial_offline"],
        };
      }
    );
    return bindInspection(options, input) ? result : unavailable;
  } catch {
    return unavailable;
  } finally {
    clearTimeout(deadline);
  }
}

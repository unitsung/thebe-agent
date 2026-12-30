import {
  DOWNLOAD_ENGINES,
  type DownloadProvider,
} from "../../capabilities/pipeline/interface.ts";
import {
  containerDiagnosis,
  type IncidentDiagnoses,
  type Recipe,
  type Evidence,
  type Finding,
} from "./recipe-schema.ts";
import type { DiagnosisApi } from "../../capabilities/diagnosis/service.ts";
import type { CreateThebeAgentOptions } from "../../interface.ts";
import { inspectContainers } from "../../capabilities/inspections/containers.ts";
import { inspectDownloads } from "../../capabilities/inspections/downloads.ts";
import {
  inspectionCoverage,
  type Inspection,
} from "../../capabilities/inspections/page.ts";
import { key } from "../tickets/helpers.ts";
import type { InstanceBinding } from "./types.ts";
import {
  CONTAINER_RESTART_ACTION_ID,
  ProviderError,
} from "../../capabilities/containers.ts";

export type InspectionProviders = Pick<
  CreateThebeAgentOptions,
  "provider" | "containerBinding" | "storageBinding"
> & { downloads?: DownloadProvider };

function evaluate<T extends { id: string }>(
  input: Exclude<Recipe, { capability: "storage_space" }>,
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

type Candidate = { id: string; resource: string };
type InspectionRead = Evidence & { candidates?: Candidate[] };

export function bindInspection(options: InspectionProviders, input: Recipe) {
  const matches = (target?: InstanceBinding) =>
    target?.instanceId === input.instanceId &&
    target.connectionRevision === input.connectionRevision;
  if (input.capability === "storage_space") {
    const target = options.storageBinding?.(input.instanceId);
    if (!target || !matches(target)) return;
    return async (trigger: Evidence["trigger"]): Promise<Evidence> => {
      const samples = await target.read();
      const volumes = new Map<
        string,
        NonNullable<Evidence["volumes"]>[number]
      >();
      for (const { device, totalBytes, availableBytes } of samples) {
        if (
          !device ||
          !Number.isFinite(totalBytes) ||
          totalBytes <= 0 ||
          !Number.isFinite(availableBytes) ||
          availableBytes < 0 ||
          availableBytes > totalBytes
        )
          throw new Error("Invalid capacity");
        const resource = key("storage-volume", input.instanceId, device);
        // Scale bytes before division so 29 of 100 reaches a 29% threshold.
        const availablePercent = (availableBytes * 100) / totalBytes;
        if (!Number.isFinite(availablePercent))
          throw new Error("Invalid capacity");
        if (
          (volumes.get(resource)?.availablePercent ?? Infinity) >
          availablePercent
        )
          volumes.set(resource, {
            resource,
            totalBytes,
            availableBytes,
            availablePercent,
            lowReadings: 0,
          });
      }
      if (!volumes.size) throw new Error("Missing capacity");
      return {
        trigger,
        status: "passed",
        checked: volumes.size,
        anomalies: 0,
        flags: [],
        findings: [],
        volumes: [...volumes.values()],
      };
    };
  }
  if (input.capability === "container_list") {
    if (!matches(options.containerBinding?.())) return;
    return async (trigger: Evidence["trigger"]): Promise<InspectionRead> => {
      const source = inspectContainers(
        await options.provider.listContainers({ inspection: true })
      );
      const result = evaluate(input, trigger, source, (item) =>
        item.health === "unhealthy"
          ? "unhealthy"
          : item.state !== "running"
            ? "non_running"
            : item.health === "starting"
              ? "starting"
              : "missing_health"
      );
      const candidates = result.findings
        .slice(0, 3)
        .flatMap(({ reason, resource }, index) =>
          reason === "non_running" || reason === "unhealthy"
            ? [{ id: source.rows[index]!.id, resource }]
            : []
        );
      return { ...result, candidates };
    };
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

async function diagnose(
  preview: DiagnosisApi["preview"],
  candidates: Candidate[]
): Promise<IncidentDiagnoses> {
  const controller = new AbortController();
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    deadline = setTimeout(() => resolve(undefined), 3000);
  });
  async function read({ id, resource }: Candidate) {
    const result = await Promise.race([
      preview(
        { resource: { kind: "container", id, provider: "unknown" } },
        { includeHost: false, signal: controller.signal }
      ),
      timeout,
    ]);
    if (
      !result?.observations.some((o) => o.kind === "state" || o.kind === "logs")
    )
      return;
    return containerDiagnosis.safeParse({
      resource,
      code: result.diagnosis.code,
      restartSuggested: result.recommendations.some(
        (r) => r.actionId === CONTAINER_RESTART_ACTION_ID && r.requiresApproval
      ),
    }).data;
  }
  try {
    const [diagnosis, ...rest] = await Promise.all(
      candidates.map((candidate) => read(candidate).catch(() => undefined))
    );
    const additionalDiagnoses = rest.filter((item) => item !== undefined);
    return {
      ...(diagnosis ? { diagnosis } : {}),
      ...(additionalDiagnoses.length ? { additionalDiagnoses } : {}),
    };
  } finally {
    clearTimeout(deadline);
    controller.abort();
  }
}

export async function checkInspection(
  options: InspectionProviders,
  input: Recipe,
  manual: boolean,
  preview?: DiagnosisApi["preview"]
): Promise<Evidence & { diagnoses?: IncidentDiagnoses }> {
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
    const reading: InspectionRead = await Promise.race([
      read(trigger),
      timeout,
    ]).catch((error): Evidence => {
      if (input.capability === "storage_space") {
        const code = (error as NodeJS.ErrnoException | null)?.code;
        return {
          ...unavailable,
          status:
            code === "EACCES" || code === "EPERM"
              ? "unauthorized"
              : code === "ENOENT" || code === "ENOTDIR"
                ? "mount_changed"
                : "capacity_unknown",
        };
      }
      if (error instanceof ProviderError && error.code === "CONTRACT_DRIFT")
        return { ...unavailable, status: "contract_drift" };
      if (error instanceof ProviderError && error.code === "UNAUTHORIZED")
        return { ...unavailable, status: "unauthorized" };
      return {
        ...unavailable,
        status: "offline",
        flags: ["partial_offline"],
      };
    });
    if (!bindInspection(options, input)) return unavailable;
    const { candidates, ...result } = reading;
    if (!candidates?.length || !preview) return result;
    const diagnoses = await diagnose(preview, candidates);
    return bindInspection(options, input)
      ? { ...result, diagnoses }
      : unavailable;
  } catch {
    return unavailable;
  } finally {
    clearTimeout(deadline);
  }
}

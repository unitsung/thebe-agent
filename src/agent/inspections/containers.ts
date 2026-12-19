import {
  CONTAINER_STATES,
  CONTAINER_HEALTH,
  ProviderError,
  type CONTAINER_FILTERS,
  type ContainerSummary,
} from "../capabilities/containers.ts";
import {
  evidenceText,
  inspectionPage,
  type Inspection,
  type InspectionQuery,
} from "./page.ts";

function priority(item: ContainerSummary) {
  if (item.health === "unhealthy") return 0;
  if (item.state !== "running") return 1;
  if (item.health !== "healthy") return 2;
  return 3;
}

export function inspectContainers(
  containers: ContainerSummary[],
  filter?: (typeof CONTAINER_FILTERS)[number]
): Inspection<ContainerSummary> {
  if (
    !Array.isArray(containers) ||
    containers.some(
      (item) =>
        typeof item?.id !== "string" ||
        !item.id.trim() ||
        !CONTAINER_STATES.includes(item.state) ||
        (item.health !== undefined && !CONTAINER_HEALTH.includes(item.health))
    ) ||
    new Set(containers.map((item) => item.id)).size !== containers.length
  )
    throw new ProviderError(
      "CONTRACT_DRIFT",
      "Invalid container inspection response"
    );
  const rows = containers.filter((item) => {
    switch (filter) {
      case undefined:
      case "all":
        return true;
      case "anomalies":
        return priority(item) < 3;
      case "healthy":
        return priority(item) === 3;
      case "missing_health":
        return !item.health;
      case "non_running":
        return item.state !== "running";
      default:
        return item.health === filter || item.state === filter;
    }
  });
  rows.sort((a, b) => priority(a) - priority(b) || a.id.localeCompare(b.id));
  return {
    rows,
    anomalies: rows.filter((item) => priority(item) < 3).length,
    checked: containers.length,
  };
}

export function containerInspectionSummary(containers: ContainerSummary[]) {
  const { rows } = inspectContainers(containers);
  const stopped = rows.filter(
    (row) => row.state === "exited" || row.state === "dead"
  );
  const unhealthy = rows.filter(
    (row) => row.state === "running" && row.health === "unhealthy"
  );
  const other = rows.filter(
    (row) =>
      row.state === "paused" ||
      row.state === "created" ||
      row.state === "restarting"
  );
  const names = (items: ContainerSummary[]) =>
    items.slice(0, 3).map((item) => evidenceText(item.name));
  return {
    total: rows.length,
    stopped: stopped.length,
    unhealthy: unhealthy.length,
    unknown: rows.filter((row) => row.state === "running" && !row.health)
      .length,
    starting: rows.filter(
      (row) => row.state === "running" && row.health === "starting"
    ).length,
    other: other.length,
    stoppedNames: names(stopped),
    unhealthyNames: names(unhealthy),
    otherNames: names(other),
  };
}

export function containerPage(
  source: Inspection<ContainerSummary>,
  query: InspectionQuery,
  modelResultLimit?: number
) {
  // State and health overlap. A stopped container can retain an old health check.
  const counts = {
    running: 0,
    nonRunning: 0,
    exited: 0,
    dead: 0,
    paused: 0,
    restarting: 0,
    created: 0,
    healthy: 0,
    unhealthy: 0,
    starting: 0,
    missing: 0,
    missingWhileRunning: 0,
  };
  for (const row of source.rows) {
    const running = row.state === "running";
    counts[row.state]++;
    if (!running) counts.nonRunning++;
    if (!row.health) {
      counts.missing++;
      if (running) counts.missingWhileRunning++;
    } else if (row.health !== "healthy" || running) {
      counts[row.health]++;
    }
  }
  return inspectionPage(
    "containers",
    source,
    query,
    (rows) =>
      rows.map(({ id, name, state, health, image, status, created }) => ({
        id,
        name: evidenceText(name),
        state,
        health: health ?? "missing",
        ...(query.view === "full"
          ? {
              image: evidenceText(image),
              status: evidenceText(status),
              created,
            }
          : {}),
      })),
    modelResultLimit,
    { counts, missingHealthReason: counts.missing ? "unknown" : undefined }
  );
}

import type {
  ContainerInfoProvider,
  ContainerSummary,
} from "../../../src/agent/capabilities/containers.ts";
import type { DownloadProvider } from "../../../src/agent/capabilities/pipeline/interface.ts";
import { InspectionTurn } from "../../../src/agent/capabilities/inspections/turn.ts";
import { createDownloadReferences } from "../../../src/agent/capabilities/pipeline/download-references.ts";
import { createPolicyEngine } from "../../../src/agent/security/policy-engine.ts";
import { redactStructured } from "../../../src/agent/security/redaction.ts";
import { createContainerTools } from "../../../src/agent/tools/container-tools.ts";
import { createPipelineTools } from "../../../src/agent/tools/pipeline-tools.ts";
import { downloadItem } from "../download-item.ts";

export const scenarios = [
  "status",
  "normal",
  "paginated",
  "namesakes",
  "empty",
  "offline",
] as const;
export const pairedScenarios = [...scenarios, "interrupted"] as const;
export type Scenario = (typeof pairedScenarios)[number];
const now = () => new Date("2026-01-01T00:00:00Z");
const denied = async (): Promise<never> => {
  throw new Error("Outside fixture scope");
};

function services(
  scenario: Scenario,
  machine: "a" | "b",
  onRead: () => void,
  turn?: InspectionTurn
) {
  const pages = scenario === "paginated" || scenario === "interrupted";
  const empty = scenario === "empty";
  const unhealthy =
    machine === "a" &&
    (pages || scenario === "namesakes" || scenario === "offline");
  const stalled = machine === "b" && (pages || scenario === "namesakes");
  const offline = machine === "b" && scenario === "offline";
  const web: ContainerSummary = {
    id: "web",
    name: "web",
    state: "running",
    status: "Up",
    health: unhealthy ? "unhealthy" : "healthy",
    image: "web:latest",
    created: 0,
  };
  const containers: ContainerSummary[] = empty ? [] : [web];
  if (pages && machine === "a") {
    containers.push(
      {
        ...web,
        id: "db",
        name: "database",
        health: "healthy",
        state: "exited",
        status: "Exited",
      },
      { ...web, id: "proxy", name: "gateway", health: undefined }
    );
  }
  const provider: ContainerInfoProvider = {
    listContainers: async () => {
      onRead();
      return containers;
    },
    inspectContainer: async (id) => {
      onRead();
      return id === web.id ? { ...web, config: {} } : denied();
    },
    getContainerLogs: denied,
    getStatusSummary: denied,
  };

  const tasks =
    empty || offline
      ? []
      : [
          downloadItem({
            name: "backup",
            hash: "1".repeat(40),
            state: "downloading",
            progress: 0.3,
            badges: stalled ? ["no_progress"] : [],
          }),
        ];
  if (pages && machine === "b")
    tasks.push(
      downloadItem({
        name: "archive",
        hash: "2".repeat(40),
        state: "error",
        progress: 0.5,
      })
    );
  let downloadReads = 0;
  const downloads: DownloadProvider = {
    service: "qbittorrent",
    connection: () => ({
      instanceId: machine + "-downloads",
      connectionRevision: "fixture-only",
    }),
    list: async () => tasks,
    listWithProblems: async () => {
      onRead();
      downloadReads++;
      const interrupted =
        scenario === "interrupted" && machine === "b" && downloadReads > 1;
      return offline || interrupted
        ? { downloads: [], unreachable: ["qbittorrent: offline"] }
        : { downloads: tasks, unreachable: [] };
    },
    add: denied,
    get: denied,
  };
  const references = createDownloadReferences(downloads, now)("benchmark");
  const allowedToolNames =
    scenario === "status"
      ? ["container_inspect"]
      : ["container_list", "download_list"];
  const options = {
    policy: createPolicyEngine({ now, allowedToolNames }),
    callerId: "benchmark",
    downloadReferences: references,
    turn: () => turn,
  };
  const tools = [
    ...createContainerTools(provider, options),
    ...createPipelineTools({ downloads }, options),
  ];
  return tools
    .filter((tool) => allowedToolNames.includes(tool.name))
    .map((tool) => ({
      name: tool.name,
      instanceId:
        machine +
        (tool.name === "download_list" ? "-downloads" : "-containers"),
      displayName: scenario === "namesakes" ? "NAS" : machine.toUpperCase(),
      async read(offset: number) {
        const point = tool.name === "container_inspect";
        const args = point
          ? { id: "web" }
          : { view: "summary", offset, limit: 1 };
        const result = await tool.execute("benchmark", args);
        if (result.isError) throw new Error("Fixture read failed");
        const page = JSON.parse(result.content[0]!.text);
        if (point) return redactStructured({ containers: [page] });
        // Replace session-random references with stable fixture aliases at the host boundary.
        if (page.downloads)
          for (const row of page.downloads) {
            const target = references.resolve(row.ref);
            if (!target) throw new Error("Download reference unavailable");
            row.id = target.nativeId === tasks[0]!.id ? "job" : "sync";
            delete row.ref;
          }
        return redactStructured(page);
      },
    }));
}

export function fixture(scenario: Scenario, cacheEnabled = false) {
  let reads = 0;
  const host = (machine: "a" | "b") =>
    services(
      scenario,
      machine,
      () => reads++,
      cacheEnabled ? new InspectionTurn() : undefined
    );
  const sources = host("a");
  if (scenario !== "status") sources.push(...host("b"));
  return { sources, providerReads: () => reads };
}

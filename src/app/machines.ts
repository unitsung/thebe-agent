import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  CONTAINER_RESTART_ACTION_ID,
  CONTAINER_TOOL_NAMES,
  ProviderError,
  type ContainerInfoProvider,
  type ContainerSummary,
} from "../agent/capabilities/containers.ts";
import type { ServiceAPIProvider } from "../agent/capabilities/service-api.ts";
import type { McpRegistry } from "../agent/extensions/mcp.ts";
import { writeFileAtomicSync } from "../atomic-write.ts";
import { createFilesProvider, loadStorageConfig } from "./storage-config.ts";

export type ContainerConnection = "arcane" | "docker_proxy";
type ServiceKind = "containers" | "mcp" | "openapi" | "storage";
type ServiceCheck =
  | {
      status: "online";
      capabilities?: string[];
      containers?: Pick<ContainerSummary, "id" | "name" | "state" | "health">[];
      entryCount?: number;
      operationCount?: number;
    }
  | { status: "unauthorized" | "offline" | "error" | "no_schema" };

type ServiceView = {
  id: string;
  integrationId: string;
  kind: ServiceKind;
  source: "env" | "config" | "unknown";
  via: string;
  restartRequired: boolean;
  disabled?: boolean;
};

type Service = ServiceView & { check?: () => Promise<ServiceCheck> };
type Checked = ServiceCheck & { checkedAt: string };

const MAX_LABELS = 512;
const MAX_CAPABILITIES = 40;

export function machineName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.trim();
  return name.length <= 80 && !/\p{Cc}/u.test(name) ? name : undefined;
}

export function createMachineServices(options: {
  configDir: string;
  containers?: { via: ContainerConnection; provider: ContainerInfoProvider };
  mcp: Pick<McpRegistry, "listServers" | "checkServer">;
  openapi?: readonly ServiceAPIProvider[];
  loadStorage?: typeof loadStorageConfig;
  now?: () => Date;
}) {
  const labelsPath = join(options.configDir, "machines.json");
  const checks = new Map<string, Checked>();
  const checking = new Map<string, Promise<Checked>>();
  const now = options.now ?? (() => new Date());

  async function services(): Promise<Service[]> {
    const rows: Service[] = [];
    if (options.containers) {
      const { via, provider } = options.containers;
      rows.push({
        id: `containers:${via}`,
        integrationId: via,
        kind: "containers",
        via,
        source: "env",
        restartRequired: true,
        async check() {
          const containers = await provider.listContainers();
          return {
            status: "online",
            capabilities: [
              ...CONTAINER_TOOL_NAMES,
              ...(provider.restartContainer
                ? [CONTAINER_RESTART_ACTION_ID]
                : []),
            ],
            containers: containers
              .slice(0, 100)
              .map(({ id, name, state, health }) => ({
                id,
                name,
                state,
                health,
              })),
          };
        },
      });
    }
    for (const server of await options.mcp.listServers()) {
      rows.push({
        id: `mcp:${server.name}`,
        integrationId: server.name,
        kind: "mcp",
        via: server.command ? "stdio" : "http",
        source: server.configSource ?? "unknown",
        // The registry re-reads files, but the deployment environment is fixed at startup.
        restartRequired: server.configSource === "env",
        disabled: server.disabled === true,
        check:
          server.disabled || !options.mcp.checkServer
            ? undefined
            : async () => {
                const tools = await options.mcp.checkServer?.(server.name);
                if (!tools) return { status: "error" };
                return {
                  status: "online",
                  capabilities: tools
                    .slice(0, MAX_CAPABILITIES)
                    .map((tool) => tool.id),
                };
              },
      });
    }
    for (const provider of options.openapi ?? []) {
      rows.push({
        id: `openapi:${provider.id}`,
        integrationId: provider.id,
        kind: "openapi",
        via: "openapi",
        source: "env",
        restartRequired: true,
        async check() {
          const catalog = await provider.catalog({
            limit: MAX_CAPABILITIES,
            refresh: true,
            signal: AbortSignal.timeout(15_000),
          });
          if (
            !catalog ||
            typeof catalog !== "object" ||
            !("operations" in catalog)
          )
            return { status: "error" };
          if ("described" in catalog && catalog.described === false)
            return { status: "no_schema" };
          if (!Array.isArray(catalog.operations)) return { status: "error" };
          const capabilities = catalog.operations
            .slice(0, MAX_CAPABILITIES)
            .flatMap((operation: unknown) =>
              operation &&
              typeof operation === "object" &&
              "id" in operation &&
              typeof operation.id === "string"
                ? [operation.id.slice(0, 160)]
                : []
            );
          return {
            status: "online",
            capabilities,
            operationCount:
              "total" in catalog && typeof catalog.total === "number"
                ? catalog.total
                : capabilities.length,
          };
        },
      });
    }
    const storage = (options.loadStorage ?? loadStorageConfig)({
      path: join(options.configDir, "config.json"),
    });
    for (const backend of storage.backends) {
      rows.push({
        id: `storage:${backend.id}`,
        integrationId: backend.id,
        kind: "storage",
        via: backend.type,
        source: storage.source === "env" ? "env" : "config",
        restartRequired: storage.source === "env",
        async check() {
          const provider = createFilesProvider(backend);
          const listing = await provider.list({ path: "/" });
          return {
            status: "online",
            capabilities: ["files_list"],
            entryCount: listing.total,
          };
        },
      });
    }
    return rows;
  }

  function view({ check, ...service }: Service, labels: Map<string, string>) {
    return {
      ...service,
      machine: labels.get(service.id) ?? null,
      canCheck: check !== undefined,
      check: service.disabled ? null : (checks.get(service.id) ?? null),
    };
  }

  return {
    async list() {
      const rows = await services();
      const ids = new Set(rows.map((row) => row.id));
      for (const id of checks.keys()) if (!ids.has(id)) checks.delete(id);
      const labels = readLabels(labelsPath);
      return rows.map((row) => view(row, labels));
    },
    async assign(id: string, machine: string) {
      if (!(await services()).some((service) => service.id === id))
        return false;
      const labels = readLabels(labelsPath);
      if (machine) labels.set(id, machine);
      else labels.delete(id);
      if (labels.size > MAX_LABELS)
        throw new Error("Too many machine assignments");
      mkdirSync(dirname(labelsPath), { recursive: true });
      writeFileAtomicSync(
        labelsPath,
        JSON.stringify(Object.fromEntries(labels)) + "\n",
        {
          encoding: "utf8",
          mode: 0o600,
        }
      );
      return true;
    },
    async check(id: string) {
      const service = (await services()).find((row) => row.id === id);
      if (!service) return undefined;
      if (!service.check) return view(service, readLabels(labelsPath));
      let operation = checking.get(id);
      if (!operation) {
        operation = service
          .check()
          .catch(checkFailure)
          .then((result) => {
            const checked = { ...result, checkedAt: now().toISOString() };
            checks.set(id, checked);
            return checked;
          })
          .finally(() => checking.delete(id));
        checking.set(id, operation);
      }
      await operation;
      return view(service, readLabels(labelsPath));
    },
  };
}

export type MachineServices = ReturnType<typeof createMachineServices>;

function readLabels(path: string): Map<string, string> {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return new Map();
    throw new Error("Core could not read machine assignments");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Core machine assignments are invalid");
  const labels = new Map<string, string>();
  for (const [id, candidate] of Object.entries(value)) {
    const name = machineName(candidate);
    if (name) labels.set(id, name);
  }
  return labels;
}

function checkFailure(error: unknown): ServiceCheck {
  const message = error instanceof Error ? error.message : "";
  const httpStatus =
    error && typeof error === "object" && "statusCode" in error
      ? error.statusCode
      : undefined;
  if (
    (error instanceof ProviderError && error.code === "UNAUTHORIZED") ||
    httpStatus === 401 ||
    httpStatus === 403 ||
    /(?:HTTP|status(?: code)?)[: ]+(?:401|403)\b/i.test(message)
  )
    return { status: "unauthorized" };
  if (
    (error instanceof ProviderError && error.code === "UNREACHABLE") ||
    /(?:timed? ?out|timeout|fetch failed|connection (?:refused|closed)|ENOTFOUND|ECONNREFUSED|socket hang up)/i.test(
      message
    )
  )
    return { status: "offline" };
  return { status: "error" };
}

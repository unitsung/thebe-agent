import { mkdirSync, readFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  CONTAINER_RESTART_ACTION_ID,
  CONTAINER_TOOL_NAMES,
  ProviderError,
  type ContainerInfoProvider,
  type ContainerSummary,
} from "../../agent/capabilities/containers.ts";
import {
  SERVICE_API_TOOL_NAMES,
  type ServiceAPIProvider,
} from "../../agent/capabilities/service-api.ts";
import type { McpRegistry } from "../../agent/extensions/mcp.ts";
import { hashParameters } from "../../agent/security/audit-log.ts";
import { writeFileAtomicSync } from "../../atomic-write.ts";
import {
  createFilesProvider,
  loadStorageConfig,
} from "../config/storage-config.ts";
import { createInstanceIdentity } from "./instance-identity.ts";
import { availablePipelineTools } from "../../agent/tools/pipeline-tools.ts";
import {
  DOWNLOAD_ENGINES,
  type DownloadProvider,
} from "../../agent/capabilities/pipeline/interface.ts";
import {
  loadIntegrationsConfig,
  type LoadedIntegrationsConfig,
} from "../config/integrations-config.ts";
import {
  configuredAPIs,
  integrationInstances,
  type IntegrationProviders,
  type IntegrationProbe,
} from "./instance-integrations.ts";
import { downloadTarget } from "../services/downloads-service.ts";
import {
  mediaInstances,
  instanceCapabilities,
  probeInstance,
  safeLabel,
  type MediaServices,
  type InstanceTarget,
} from "./instances.ts";

export type ContainerConnection = "arcane" | "docker_proxy";

export function storageBinding(options: {
  configDir: string;
  env?: NodeJS.ProcessEnv;
}): import("../../agent/orchestration/schedules/types.ts").StorageBinding {
  const identity = createInstanceIdentity(options.configDir);
  return (id) => {
    const storage = loadStorageConfig({
      path: join(options.configDir, "config.json"),
      env: options.env ?? process.env,
    });
    for (const backend of storage.backends) {
      if (backend.type !== "local") continue;
      const target = identity({
        id: "storage:" + backend.id,
        source: storage.source === "env" ? "env" : "config",
        connection: backend,
      });
      if (target.instanceId !== id) continue;
      const roots = createFilesProvider(backend).inspectionRoots?.();
      if (!roots?.length) return;
      return {
        ...target,
        read: () =>
          Promise.all(
            roots.map(async (root) => {
              const before = await stat(root.path);
              const sample = await root.space();
              if ((await stat(root.path)).dev !== before.dev)
                throw new Error("Storage changed during inspection");
              return { ...sample, device: String(before.dev) };
            })
          ),
      };
    }
  };
}

function containerTarget(via: ContainerConnection, env: NodeJS.ProcessEnv) {
  return {
    id: `containers:${via}`,
    source: "env" as const,
    connection:
      via === "arcane"
        ? [
            env.ARCANE_BASE_URL,
            env.ARCANE_API_KEY,
            env.ARCANE_ENVIRONMENT_ID,
            env.THEBE_ARCANE_ENVIRONMENT_ID,
          ]
        : [
            env.THEBE_DOCKER_PROXY_URL,
            env.DOCKER_PROXY_URL,
            env.THEBE_DOCKER_API_VERSION,
            env.DOCKER_API_VERSION,
          ],
  };
}

/** The container adapter is a startup snapshot. Never bind it to credentials changed since launch. */
export function containerBinding(options: {
  configDir: string;
  env?: NodeJS.ProcessEnv;
  containerConnection?: ContainerConnection;
}) {
  const via = options.containerConnection;
  if (!via) return undefined;
  const env = options.env ?? process.env;
  const target = containerTarget(via, env);
  const identity = createInstanceIdentity(options.configDir);
  return () => {
    const current = containerTarget(via, env);
    if (
      target.connection.some(
        (value, index) => value !== current.connection[index]
      )
    )
      return undefined;
    return identity(target);
  };
}
type ServiceKind = "containers" | "mcp" | "openapi" | "storage";
type ServiceCheck =
  | {
      status: "online";
      capabilities?: string[];
      capabilityCount?: number;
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

type Service = ServiceView & {
  binding: Pick<
    InstanceTarget,
    "connection" | "capabilities" | "serviceType" | "displayName" | "check"
  >;
  check?: () => Promise<ServiceCheck>;
};
type Checked = ServiceCheck & { checkedAt: string; durationMs?: number };

// This key is private and ephemeral. A new endpoint or disabled tool invalidates
// discovery without sending connection details to clients.
function checkKey(service: Service) {
  return service.kind === "mcp"
    ? service.id + ":" + hashParameters(service.binding.connection)
    : service.id;
}

const MAX_LABELS = 512;
const MAX_CAPABILITIES = 40;

export function machineName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const name = value.trim();
  return name.length <= 80 && !/\p{Cc}/u.test(name) ? name : undefined;
}

export function createMachineServices(options: {
  configDir: string;
  env?: NodeJS.ProcessEnv;
  probeTimeoutMs?: number;
  media?: MediaServices;
  uploadRoots?: string[];
  downloads?: DownloadProvider;
  integrations?: LoadedIntegrationsConfig;
  providers?: IntegrationProviders;
  containers?: { via: ContainerConnection; provider: ContainerInfoProvider };
  mcp: Pick<McpRegistry, "listServers" | "checkServer">;
  openapi?: readonly ServiceAPIProvider[];
  loadStorage?: typeof loadStorageConfig;
  now?: () => Date;
}) {
  const labelsPath = join(options.configDir, "machines.json");
  const env = options.env ?? process.env;
  const identity = createInstanceIdentity(options.configDir);
  const loadConnections = () =>
    loadIntegrationsConfig({
      path: join(options.configDir, "config.json"),
      env,
    });
  const startup = options.integrations ?? loadConnections();
  const checks = new Map<string, Checked>();
  const checking = new Map<string, Promise<Checked>>();
  const now = options.now ?? (() => new Date());

  async function services(): Promise<Service[]> {
    const rows: Service[] = [];
    if (options.containers) {
      const { via, provider } = options.containers;
      const target = containerTarget(via, env);
      const capabilities = [
        ...CONTAINER_TOOL_NAMES,
        ...(provider.restartContainer ? [CONTAINER_RESTART_ACTION_ID] : []),
      ];
      rows.push({
        id: target.id,
        integrationId: via,
        kind: "containers",
        binding: {
          serviceType: via,
          displayName: via === "arcane" ? "Arcane" : "Docker",
          capabilities,
          connection: target.connection,
        },
        via,
        source: "env",
        restartRequired: true,
        async check() {
          const containers = await provider.listContainers();
          return {
            status: "online",
            capabilities,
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
        binding: {
          serviceType: "mcp",
          displayName: server.name,
          connection: server,
        },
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
                  capabilityCount: tools.length,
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
        binding: {
          serviceType: "openapi",
          displayName: provider.id,
          connection: provider.id,
          capabilities: SERVICE_API_TOOL_NAMES,
        },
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
      env,
    });
    for (const backend of storage.backends) {
      rows.push({
        id: `storage:${backend.id}`,
        integrationId: backend.id,
        kind: "storage",
        get binding() {
          return {
            serviceType: backend.type,
            displayName: backend.id,
            connection: backend,
            // The file provider's virtual '/' still lists roots that have been unmounted.
            ...(backend.type === "local" && {
              async check() {
                const roots = await Promise.all(
                  backend.roots.map((root) => stat(root).catch(() => undefined))
                );
                return {
                  status: roots.every((root) => root?.isDirectory())
                    ? ("online" as const)
                    : ("offline" as const),
                };
              },
            }),
            capabilities: availablePipelineTools({
              files: createFilesProvider(backend),
              uploadRoots: options.uploadRoots,
            }),
          };
        },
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

  function view(service: Service, labels: Map<string, string>) {
    const { id, integrationId, kind, source, via, restartRequired, disabled } =
      service;
    return {
      id,
      integrationId,
      kind,
      source,
      via,
      restartRequired,
      disabled,
      machine: labels.get(service.id) ?? null,
      canCheck: service.check !== undefined,
      check: service.disabled ? null : (checks.get(checkKey(service)) ?? null),
    };
  }

  return {
    async instances(probe: IntegrationProbe) {
      const labels = readLabels(labelsPath);
      const integrations = loadConnections();
      const targets: InstanceTarget[] = [];
      const apis: InstanceTarget[] = [];
      for (const {
        id,
        source,
        disabled,
        check,
        binding,
        kind,
      } of await services()) {
        (kind === "openapi" ? apis : targets).push({
          id,
          source,
          disabled,
          check,
          ...binding,
        });
      }
      targets.push(...configuredAPIs(apis, integrations, startup, env));
      targets.push(
        ...integrationInstances(integrations, startup, options.providers, probe)
      );
      targets.push(...mediaInstances(options.media ?? {}, env));
      const { downloads } = options;
      for (const engine of DOWNLOAD_ENGINES) {
        const target = downloadTarget(integrations, engine);
        if (!target) continue;
        const agent = downloads?.connection?.(engine);
        const configured = identity(target);
        const active =
          agent?.instanceId === configured.instanceId &&
          agent.connectionRevision === configured.connectionRevision;
        targets.push({
          ...target,
          capabilities: active ? (agent.capabilities ?? []) : [],
          check:
            active && downloads
              ? async () => {
                  await downloads.list({ engine, limit: 1 });
                  return { status: "online" };
                }
              : undefined,
        });
      }
      return Promise.all(
        targets.map(async (target) => {
          const { id, source, serviceType, displayName, disabled } = target;
          const check =
            target.check && !disabled
              ? await probeInstance(
                  target.check,
                  options.probeTimeoutMs ?? 5000
                ).catch(checkFailure)
              : undefined;
          const status =
            check?.status === "no_schema" ? "error" : check?.status;
          return {
            ...identity(target),
            displayName: safeLabel(displayName) ?? serviceType,
            serviceType,
            source,
            machine: safeLabel(labels.get(id)),
            status: disabled ? "disabled" : (status ?? "unknown"),
            checkedAt: check ? now().toISOString() : null,
            capabilities: instanceCapabilities(target, check),
            ...(id.startsWith("download:") &&
            target.capabilities?.includes("download_status")
              ? { promptContexts: ["download"] }
              : {}),
          };
        })
      );
    },
    async list() {
      const rows = await services();
      const ids = new Set(rows.filter((row) => !row.disabled).map(checkKey));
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
      const key = checkKey(service);
      let operation = checking.get(key);
      if (!operation) {
        const started = performance.now();
        operation = service
          .check()
          .catch(checkFailure)
          .then((result) => {
            const checked = {
              ...result,
              checkedAt: now().toISOString(),
              ...(service.kind === "mcp" && {
                durationMs: Math.round(performance.now() - started),
              }),
            };
            checks.set(key, checked);
            return checked;
          })
          .finally(() => checking.delete(key));
        checking.set(key, operation);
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
    error && typeof error === "object"
      ? "statusCode" in error
        ? error.statusCode
        : "status" in error
          ? error.status
          : undefined
      : undefined;
  if (
    (error instanceof ProviderError && error.code === "UNAUTHORIZED") ||
    httpStatus === 401 ||
    httpStatus === 403 ||
    /(?:HTTP|status(?: code)?|request failed \()[: ]*(?:401|403)\b/i.test(
      message
    )
  )
    return { status: "unauthorized" };
  if (
    (error instanceof ProviderError && error.code === "UNREACHABLE") ||
    (error instanceof Error &&
      ["AbortError", "TimeoutError"].includes(error.name)) ||
    /(?:timed? ?out|timeout|fetch failed|connection (?:refused|closed)|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|socket hang up)/i.test(
      message
    )
  )
    return { status: "offline" };
  return { status: "error" };
}

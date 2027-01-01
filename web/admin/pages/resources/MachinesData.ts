import type { AdminApi } from "../../shared/types.ts";
import { pathName } from "../../shared/types.ts";
import { field, string } from "../tasks/catalog.ts";
import {
  redactLogs,
  containsCredential,
} from "../../../../src/agent/security/redaction.ts";
import { memoryThreat } from "../../../../src/agent/conversation/memory/entries.ts";
import { AdminApiError } from "../../shared/api.ts";

export type Copy = (zh: string, en: string) => string;
export class Changed extends Error {}
export class UnknownResult extends Error {}
export function failure(error: unknown, copy: Copy) {
  if (
    error instanceof Changed ||
    (error instanceof AdminApiError && error.status === 409)
  )
    return copy(
      "目标或配置已变化，请刷新后重试。",
      "Target or configuration changed. Refresh before retrying."
    );
  if (error instanceof UnknownResult)
    return copy(
      "操作结果未确认，请刷新核对，不要重复提交。",
      "Outcome unconfirmed. Refresh and check before resubmitting."
    );
  if (error instanceof AdminApiError) {
    if (error.status === 403 || error.status === 401)
      return copy("需要所有者权限。", "Owner access required.");
    if (error.status === 404 || error.status === 405)
      return copy(
        "当前版本或服务不支持此功能。",
        "Unsupported by this version or service."
      );
    if (error.status === 400)
      return copy(
        "检查参数、连接和服务配置。",
        "Check the input and service configuration."
      );
  }
  return copy(
    "无法获取结果，请检查连接并刷新。",
    "Result unavailable. Check connectivity and refresh."
  );
}
export function safe(value: unknown) {
  const text = string(value);
  return text &&
    !containsCredential(text) &&
    !/https?:\/\/\S*[@?#]|[\p{Cc}\p{Cf}]/iu.test(text)
    ? text
    : "";
}
export function logLines(value: unknown) {
  if (typeof value !== "string") throw new UnknownResult();
  if (/-----[\w ]*PRIVATE KEY-----/i.test(value)) return "•••";
  return redactLogs(value, 120)
    .split("\n")
    .map((line) =>
      /(?:password|passphrase|api[-_]?key|authorization|token|cookie|secret|private key|bearer |https?:\/\/\S*[@?#]|密码|密钥|令牌)/i.test(
        line
      ) || memoryThreat(line)
        ? "•••"
        : line
    )
    .join("\n")
    .slice(-32000);
}
function identifier(value: unknown) {
  if (
    typeof value !== "string" ||
    !value ||
    value !== safe(value) ||
    [".", ".."].includes(value) ||
    /[\\/]/.test(value)
  )
    throw new Changed();
  return value;
}
export const machineBase = "/v1/machines/services";
export const containerBase = "/v1/homelab/containers";
export async function services(api: AdminApi) {
  const { services } = await api(machineBase);
  if (!Array.isArray(services)) throw new Changed();
  return services
    .map((item) => {
      const row = field(item);
      const id = identifier(row.id);
      const check = field(row.check);
      return {
        id,
        machine: safe(row.machine),
        source: safe(row.source),
        disabled: row.disabled === true,
        canCheck: row.canCheck === true,
        kind: safe(row.kind),
        via: safe(row.via),
        checkedAt: safe(check.checkedAt),
        status: safe(check.status),
        restartRequired: row.restartRequired === true,
      };
    })
    .sort(
      (a, b) => a.machine.localeCompare(b.machine) || a.id.localeCompare(b.id)
    );
}
export type Service = Awaited<ReturnType<typeof services>>[number];
export async function saveMachine(
  api: AdminApi,
  row: Service,
  value: string,
  active: () => boolean
) {
  const machine = value.trim();
  if (machine.length > 80 || safe(machine) !== machine) throw new Changed();
  const current = (await services(api)).find((item) => item.id === row.id);
  if (
    !active() ||
    current?.machine !== row.machine ||
    current.via !== row.via ||
    current.source !== row.source
  )
    throw new Changed();
  if (
    (await api(machineBase + "/" + pathName(row.id), "PATCH", { machine }))
      .ok !== true
  )
    throw new UnknownResult();
  if (
    (await services(api)).find((item) => item.id === row.id)?.machine !==
    machine
  )
    throw new UnknownResult();
}
export async function serviceCheck(api: AdminApi, row: Service) {
  if (!row.canCheck || row.disabled) throw new Changed();
  const result = field(
    (await api(machineBase + "/" + pathName(row.id) + "/check", "POST", {}))
      .service
  );
  if (result.id !== row.id || !safe(field(result.check).status))
    throw new UnknownResult();
  return field(result.check).status === "online";
}
export async function containers(api: AdminApi) {
  const data = await api(containerBase);
  if (data.ok !== true || !Array.isArray(data.containers)) throw new Changed();
  const flags = field(data.capabilities);
  return {
    power: flags.canStartStop === true,
    stats: flags.canStats === true,
    prune: flags.canPrune === true,
    images: Array.isArray(data.images)
      ? data.images.map((value) => {
          const row = field(value);
          return { id: safe(row.id), tag: safe(row.tag), size: row.sizeBytes };
        })
      : [],
    rows: data.containers.map((value) => {
      const row = field(value);
      return {
        id: identifier(row.id),
        name: safe(row.name),
        image: safe(row.image),
        state: safe(row.state),
        health: safe(row.health),
        created: row.created,
      };
    }),
  };
}
export async function connection(api: AdminApi) {
  const { instances } = await api("/v1/instances");
  if (!Array.isArray(instances)) return;
  const matches = instances
    .map(field)
    .filter(
      (item) =>
        Array.isArray(item.capabilities) &&
        item.capabilities.includes("container_list")
    );
  if (matches.length !== 1) return;
  const row = matches[0]!;
  if (
    row.status !== "online" ||
    !string(row.instanceId) ||
    !string(row.connectionRevision)
  )
    return;
  return {
    id: string(row.instanceId),
    revision: string(row.connectionRevision),
    provider:
      row.serviceType === "arcane"
        ? "arcane"
        : row.serviceType === "docker_proxy"
          ? "docker"
          : "unknown",
    restart:
      Array.isArray(row.capabilities) &&
      row.capabilities.includes("container_restart"),
  };
}
export async function host(api: AdminApi) {
  const [metrics, list, target] = await Promise.allSettled([
    api("/v1/system/telemetry"),
    containers(api),
    connection(api),
  ]);
  return {
    metrics: metrics.status === "fulfilled" ? metrics.value : undefined,
    inventory: list.status === "fulfilled" ? list.value : undefined,
    connection: target.status === "fulfilled" ? target.value : undefined,
    errors: [metrics, list, target].flatMap((item) =>
      item.status === "rejected" ? [item.reason] : []
    ),
  };
}
export type Host = Awaited<ReturnType<typeof host>>;
export type Container = NonNullable<Host["inventory"]>["rows"][number];
export type Power = "start" | "stop" | "restart";
export function controls(data: Host, row: Container): Power[] {
  if (!data.connection || !data.inventory) return [];
  const actions: Power[] = [];
  if (data.inventory.power) {
    if (row.state === "running") actions.push("stop");
    if (["exited", "created"].includes(row.state)) actions.push("start");
  }
  if (data.connection.restart && row.state === "running")
    actions.push("restart");
  return actions;
}
export async function power(
  api: AdminApi,
  shown: Host,
  row: Container,
  action: Power,
  active: () => boolean,
  idempotencyKey?: string
) {
  if (!controls(shown, row).includes(action)) throw new Changed();
  const [current, target] = await Promise.all([
    containers(api),
    connection(api),
  ]);
  const candidates = current.rows.filter((item) => item.id === row.id);
  if (
    !active() ||
    candidates.length !== 1 ||
    JSON.stringify(candidates[0]) !== JSON.stringify(row) ||
    target?.id !== shown.connection?.id ||
    target?.revision !== shown.connection?.revision ||
    !controls(
      { ...shown, inventory: current, connection: target },
      row
    ).includes(action)
  )
    throw new Changed();
  if (action === "restart") {
    if (!idempotencyKey || !target) throw new Changed();
    const result = await api("/v1/action", "POST", {
      actionId: "container_restart",
      idempotencyKey,
      resource: {
        kind: "container",
        provider: target.provider,
        id: identifier(row.id),
        instanceId: target.id,
        name: row.name,
        image: row.image,
      },
      approval: {
        approved: true,
        approvedAt: new Date().toISOString(),
        client: "web",
      },
    });
    const receipt = field(result.action);
    if (
      !result.receiptId ||
      result.actionId !== "container_restart" ||
      result.idempotencyKey !== idempotencyKey ||
      field(result.resource).id !== row.id ||
      field(result.resource).instanceId !== target.id ||
      receipt.status !== "succeeded" ||
      receipt.outcomeUncertain
    )
      throw new UnknownResult();
    return field(result.verification).status === "passed";
  }
  const result = await api(
    containerBase + "/" + pathName(identifier(row.id)) + "/action",
    "POST",
    { action }
  );
  if (result.ok !== true || result.id !== row.id || result.action !== action)
    throw new UnknownResult();
  const latest = await containers(api).catch(() => undefined);
  const actual = latest?.rows.find((item) => item.id === row.id);
  return actual?.state === (action === "stop" ? "exited" : "running");
}
export async function prune(api: AdminApi, shown: Host, active: () => boolean) {
  const before = shown.inventory;
  if (!before?.prune || !shown.connection) throw new Changed();
  const [current, target] = await Promise.all([
    containers(api),
    connection(api),
  ]);
  if (
    !active() ||
    !current.prune ||
    target?.id !== shown.connection.id ||
    target.revision !== shown.connection.revision ||
    JSON.stringify(before.images) !== JSON.stringify(current.images)
  )
    throw new Changed();
  const result = await api(containerBase + "/prune-images", "POST", {
    danglingOnly: true,
  });
  if (
    result.ok !== true ||
    typeof result.deletedCount !== "number" ||
    typeof result.spaceReclaimedBytes !== "number"
  )
    throw new UnknownResult();
  return { count: result.deletedCount, bytes: result.spaceReclaimedBytes };
}
export async function inspect(
  api: AdminApi,
  row: Container,
  kind: "stats" | "logs" | "diagnosis",
  provider?: string
) {
  const path = containerBase + "/" + pathName(identifier(row.id));
  if (kind === "logs")
    return { logs: logLines((await api(path + "/logs?tail=120")).logs) };
  if (kind === "stats") {
    const stats = field((await api(path + "/stats")).stats);
    return { stats };
  }
  const result = await api("/v1/diagnosis", "POST", {
    resource: {
      kind: "container",
      id: row.id,
      name: row.name,
      provider: provider ?? "unknown",
    },
  });
  if (field(result.resource).id !== row.id) throw new UnknownResult();
  const diagnosis = field(result.diagnosis);
  return {
    diagnosis: {
      title: safe(diagnosis.title),
      summary: safe(diagnosis.summary),
      status: safe(result.status),
      recommendations: Array.isArray(result.recommendations)
        ? result.recommendations
            .map((item) => safe(field(item).title))
            .filter(Boolean)
        : [],
    },
  };
}

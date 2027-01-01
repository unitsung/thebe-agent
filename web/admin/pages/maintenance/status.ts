import { AdminApiError } from "../../shared/api.ts";
import type { AdminApi, Json } from "../../shared/types.ts";
import { field } from "../tasks/catalog.ts";

export type Copy = (zh: string, en: string) => string;
export type Operation = "quiesce" | "unquiesce" | "reap" | "restart";
export type Problem =
  | "permission"
  | "unsupported"
  | "invalid"
  | "unavailable"
  | "changed";
export function problem(error: unknown): Problem {
  if (error instanceof AdminApiError) {
    if (error.status === 403 || error.status === 401) return "permission";
    if (error.status === 404 && error.code === "not_found") return "invalid";
    if (error.status === 404 || error.status === 405 || error.status === 501)
      return "unsupported";
    if (error.status === 400 || error.status === 422) return "invalid";
    if (error.status === 409) return "changed";
  }
  return "unavailable";
}
export function explain(reason: Problem, copy: Copy) {
  return {
    permission: copy("请以所有者身份登录。", "Sign in as the owner."),
    unsupported: copy(
      "当前 Core 或启动方式不支持此操作。",
      "This Core or host runner does not support this operation."
    ),
    invalid: copy(
      "请检查目录或回执编号。",
      "Check the directory or receipt ID."
    ),
    changed: copy(
      "状态已变化。请刷新后重新确认。",
      "The state changed. Refresh and review again."
    ),
    unavailable: copy(
      "无法确认结果，请检查连接并刷新。",
      "Result unavailable. Check the connection and refresh."
    ),
  }[reason];
}
export function bytes(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    return "—";
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }
  return (unit ? size.toFixed(1) : size) + " " + units[unit];
}
export function storageSummary(data: Json, copy: Copy) {
  const { device, readable, writable, freeBytes } = data;
  const permissions =
    readable === true && writable === true
      ? copy("可读写", "Read and write")
      : readable === true
        ? copy("只读", "Read only")
        : writable === true
          ? copy("仅可写", "Write only")
          : readable === false && writable === false
            ? copy("无法读写", "No access")
            : copy("权限未知", "Access unknown");
  return [
    permissions,
    copy("可用空间", "Free") + " " + bytes(freeBytes),
    copy("设备", "Device") + " " + (typeof device === "string" ? device : "—"),
  ].join(" · ");
}
export function pushAtRisk(health: Json) {
  const storage = field(field(health.push).storage);
  return (
    storage.state === "write_error" ||
    storage.state === "read_error" ||
    (typeof storage.unsavedChanges === "number" && storage.unsavedChanges > 0)
  );
}
export async function operate(api: AdminApi, op: Operation, paused: boolean) {
  const before = await api("/v1/system/status");
  if (
    before.ok !== true ||
    before.quiesced !== paused ||
    (op === "quiesce" && paused) ||
    (op === "unquiesce" && !paused)
  )
    throw new AdminApiError(409, "changed");
  const result = await api("/v1/system/" + op, "POST", {});
  if (result.ok !== true) throw new Error("unconfirmed");
  if (op === "restart") {
    if (
      result.status !== "restarting" ||
      (result.mode !== "exit" && result.mode !== "respawn")
    )
      throw new Error("unconfirmed");
  } else if (op === "reap") {
    if (
      typeof result.reaped !== "number" ||
      !Number.isSafeInteger(result.reaped) ||
      result.reaped < 0
    )
      throw new Error("unconfirmed");
    return result.reaped;
  } else {
    const after = await api("/v1/system/status");
    if (after.ok !== true || after.quiesced !== (op === "quiesce"))
      throw new Error("unconfirmed");
  }
}

// As in Web Next Doctor, failed probes must not obscure other results.
export async function diagnose(api: AdminApi) {
  const paths = [
    "/v1/health",
    "/v1/system/status",
    "/v1/system/isolation",
    "/v1/system/maintenance",
  ];
  const results = await Promise.allSettled(paths.map((path) => api(path)));
  const [health, status, isolation, info] = results.map((item) =>
    item.status === "fulfilled" ? item.value : {}
  );
  const sandbox = field(isolation?.sandbox);
  const workspace = field(isolation?.workspace);
  const push = field(health?.push);
  const failing = Array.isArray(health?.sources)
    ? health.sources.filter((item) => {
        const data = field(item);
        return (
          data.state === "failing" ||
          (typeof data.consecutiveFailures === "number" &&
            data.consecutiveFailures > 0)
        );
      }).length
    : 0;
  return {
    report: {
      online: health?.ok === true,
      paused:
        status?.ok === true && typeof status.quiesced === "boolean"
          ? status.quiesced
          : null,
      workspace:
        typeof workspace.exists === "boolean" ? workspace.exists : null,
      confined:
        typeof workspace.confinesEscapes === "boolean"
          ? workspace.confinesEscapes
          : null,
      sandbox:
        sandbox.mode === "os"
          ? sandbox.verified === true && sandbox.enforced === true
            ? "enforced"
            : "unverified"
          : sandbox.mode === "off"
            ? "off"
            : null,
      isolationWarnings: Array.isArray(isolation?.warnings)
        ? isolation.warnings.length
        : null,
      failingSources: health?.ok === true ? failing : null,
      pushAtRisk: health?.ok === true ? pushAtRisk(health) : null,
      pushFailures:
        typeof push.consecutiveFailures === "number"
          ? push.consecutiveFailures
          : null,
      problems: results.flatMap((item, i) =>
        item.status === "rejected"
          ? [{ endpoint: paths[i], reason: problem(item.reason) }]
          : []
      ),
    },
    container:
      typeof info?.container === "boolean" ? info.container : undefined,
    restartSupported:
      typeof info?.restartSupported === "boolean"
        ? info.restartSupported
        : undefined,
    restartMode:
      info?.restartMode === "exit"
        ? "exit"
        : info?.restartMode === "respawn"
          ? "respawn"
          : undefined,
    paths: field(info?.paths),
  };
}
export type Diagnosis = Awaited<ReturnType<typeof diagnose>>;

import type {
  DirectorySummary,
  MigrationPreview,
  MigrationRequest,
  MigrationVerification,
} from "../../../../src/agent/maintenance/migration.ts";
import type { AdminApi } from "../../shared/types.ts";
import { field } from "../tasks/catalog.ts";
import { absolutePath, receiptId } from "./commands.ts";
import type { Copy } from "./status.ts";

function strings(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}
function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function summary(value: unknown): value is DirectorySummary {
  const item = field(value);
  return (
    typeof item.path === "string" &&
    typeof item.exists === "boolean" &&
    typeof item.readable === "boolean" &&
    typeof item.writable === "boolean" &&
    typeof item.mount === "string" &&
    typeof item.device === "string" &&
    count(item.files) &&
    count(item.bytes) &&
    count(item.freeBytes)
  );
}
export async function preview(
  api: AdminApi,
  input: MigrationRequest,
  source: string
): Promise<MigrationPreview> {
  if (!absolutePath(input.target)) throw new Error("Invalid target");
  const data = await api("/v1/system/migration/preview", "POST", input);
  if (
    data.root !== input.root ||
    data.mode !== input.mode ||
    !summary(data.source) ||
    !summary(data.target) ||
    data.source.path !== source ||
    data.target.path !== input.target ||
    !strings(data.issues) ||
    !strings(data.warnings) ||
    typeof data.ready !== "boolean" ||
    (data.ready && !!data.issues.length) ||
    typeof data.derivedOutput !== "boolean" ||
    !count(data.skillReferences)
  )
    throw new Error("Unconfirmed preview");
  return data as MigrationPreview;
}
export async function verify(
  api: AdminApi,
  id: string
): Promise<MigrationVerification> {
  if (!receiptId(id)) throw new Error("Invalid receipt");
  const data = await api("/v1/system/migration/" + id);
  if (
    data.id !== id ||
    (data.root !== "workspace" && data.root !== "output") ||
    (data.mode !== "mount" && data.mode !== "copy" && data.mode !== "empty") ||
    typeof data.source !== "string" ||
    typeof data.target !== "string" ||
    typeof data.active !== "boolean" ||
    typeof data.ok !== "boolean" ||
    !strings(data.issues) ||
    (data.ok && !!data.issues.length) ||
    !count(data.files) ||
    !count(data.bytes)
  )
    throw new Error("Unconfirmed verification");
  return data as MigrationVerification;
}

export function migrationNote(code: string, copy: Copy) {
  const notices: Record<string, [string, string]> = {
    overlap: [
      "目录重叠，请选用独立位置。",
      "Paths overlap. Choose separate directories.",
    ],
    protected_path: [
      "目录涉及受保护的数据。",
      "This path includes protected data.",
    ],
    unsafe_link: [
      "发现链接，请改用独立的实际目录和普通文件。",
      "Links detected. Use distinct real directories and regular files.",
    ],
    unsafe_file: ["发现不支持的文件类型。", "An unsupported file was found."],
    credential_file: [
      "检测到凭据文件，不能迁移。",
      "Credential files block this migration.",
    ],
    permission: [
      "请检查目录权限和挂载的读写模式。",
      "Check permissions and mount access.",
    ],
    source_missing: [
      "原目录不存在或已被替换。",
      "The source is missing or was replaced.",
    ],
    target_not_empty: [
      "目标目录非空，无法覆盖。",
      "The target is not empty. Overwriting is blocked.",
    ],
    target_missing: [
      "请检查目标目录或其父目录。",
      "Check the target or its parent.",
    ],
    insufficient_space: [
      "目标磁盘空间不足。",
      "Insufficient space on the target volume.",
    ],
    config_changed: [
      "配置已变化，请核对后重试。",
      "Configuration changed. Review before retrying.",
    ],
    skill_reference: [
      "无法安全迁移技能引用。",
      "Skill references cannot be migrated safely.",
    ],
    content_mismatch: [
      "文件或目录标识与记录不一致。",
      "Files or directory identity differ from the record.",
    ],
    mount_unchanged: [
      "原挂载仍在使用，请在宿主机核对。",
      "The old mount is still active. Check the host.",
    ],
    rolled_back: [
      "已执行回退，请核对原目录。",
      "Rollback recorded. Check the original path.",
    ],
    approval_boundary: [
      "请复核新目录的访问与审批范围。",
      "Review access and approval boundaries for the new path.",
    ],
    derived_output: [
      "默认生成目录随工作区变化。",
      "The default output path moves with the workspace.",
    ],
    host_remount: [
      "完成离线校验后，在宿主机替换原路径的挂载。",
      "After offline validation, replace the mount at the original path on the host.",
    ],
    skills_moved: ["将同时更新技能引用。", "Skill references will be updated."],
    write_pending: [
      "服务仍可能写入，停机后需重新检查。",
      "Writes may continue. Recheck after stopping.",
    ],
  };
  const message = Object.hasOwn(notices, code) ? notices[code] : undefined;
  return message
    ? copy(...message)
    : copy(
        "检查未完成，请在宿主机复核。",
        "Check incomplete. Review on the host."
      );
}

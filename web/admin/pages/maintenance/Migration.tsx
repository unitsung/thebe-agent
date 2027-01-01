import { useEffect, useRef, useState } from "react";
import {
  Banner,
  Button,
  Input,
  Radio,
  RadioGroup,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import type {
  DirectorySummary,
  MigrationPreview,
  MigrationRequest,
  MigrationVerification,
} from "../../../../src/agent/maintenance/migration.ts";
import type { AdminApi } from "../../shared/types.ts";
import { field } from "../tasks/catalog.ts";
import { Command, ReviewCommand } from "./Backups.tsx";
import {
  absolutePath,
  migrationCommands,
  receiptCommands,
  receiptId,
} from "./commands.ts";
import { migrationNote, preview, verify } from "./migration.ts";
import {
  bytes,
  explain,
  problem,
  storageSummary,
  type Copy,
  type Diagnosis,
  type Problem,
} from "./status.ts";

function Directory({
  label,
  data,
  copy,
  complete,
}: {
  label: string;
  data: DirectorySummary;
  copy: Copy;
  complete: boolean;
}) {
  return (
    <div className="maintenance-directory">
      <strong>{label}</strong>
      <Typography.Text copyable>{data.path}</Typography.Text>
      {data.mount ? (
        <>
          <small>
            {copy("挂载点", "Mount")} · {data.mount}
          </small>
          <small>{storageSummary(data, copy)}</small>
          {!data.exists ? (
            <small>
              {copy(
                "尚未创建，显示父目录的可用空间。",
                "Not created yet. Free space refers to the parent."
              )}
            </small>
          ) : (
            complete && (
              <span>
                {data.files} {copy("个文件", "files")} · {bytes(data.bytes)}
              </span>
            )
          )}
        </>
      ) : (
        <small>{copy("未完成检查", "Check incomplete")}</small>
      )}
    </div>
  );
}

type Props = { api: AdminApi; copy: Copy; state?: Diagnosis; blocked: boolean };

export function Migration({ api, copy, state, blocked }: Props) {
  const [input, update] = useState<MigrationRequest>({
    root: "workspace",
    mode: "copy",
    target: "",
  });
  const [result, setResult] = useState<MigrationPreview>();
  const [receipt, setReceipt] = useState("");
  const [verified, setVerified] = useState<MigrationVerification>();
  const [failure, fail] = useState<Problem>();
  const [pending, start] = useState<"preview" | "verify">();
  const revision = useRef(0);
  const source = field(state?.paths[input.root]);
  const container = state?.container;
  const supported =
    typeof container === "boolean" &&
    typeof source.path === "string" &&
    !!source.path;
  useEffect(() => {
    start(undefined);
    setResult(undefined);
    setVerified(undefined);
    fail(undefined);
    return () => {
      revision.current++;
    };
  }, [state]);
  function change(next: Partial<MigrationRequest>) {
    update({ ...input, ...next });
    setResult(undefined);
    fail(undefined);
  }
  const commands =
    typeof container === "boolean" && absolutePath(input.target)
      ? migrationCommands(input, container)
      : undefined;
  const after =
    typeof container === "boolean" && receiptId(receipt)
      ? receiptCommands(receipt, container)
      : undefined;
  const disabled = !!pending || blocked;
  async function run(phase: "preview" | "verify") {
    if (disabled) return;
    const ticket = ++revision.current;
    start(phase);
    fail(undefined);
    try {
      if (phase === "preview" && typeof source.path === "string") {
        setResult(undefined);
        const result = await preview(api, input, source.path);
        if (ticket === revision.current) setResult(result);
      } else if (phase === "verify") {
        setVerified(undefined);
        const verified = await verify(api, receipt);
        if (ticket === revision.current) setVerified(verified);
      }
    } catch (error) {
      if (ticket === revision.current) fail(problem(error));
    } finally {
      if (ticket === revision.current) start(undefined);
    }
  }
  const target =
    input.mode === "mount"
      ? copy("暂存挂载路径", "Staged mount path")
      : copy("目标绝对路径", "Absolute target path");
  const receiptLabel = copy("迁移回执编号", "Migration receipt ID");
  const migrationLabel = copy("迁移目录", "Directory to migrate");
  const modeLabel = copy("迁移方式", "Migration mode");
  const modes = {
    copy: copy("复制并校验", "Copy and verify"),
    empty: copy("使用空目录", "Start empty"),
    mount: copy("仅更换挂载", "Change mount only"),
  };
  const modeHelp = {
    copy: copy(
      "复制到新建或空的目录，校验通过后切换配置。保留原件。",
      "Copy to a new or empty directory. Switch configuration after verification and retain originals."
    ),
    empty: copy(
      "新目录不带原有文件，请先检查技能引用和输出目录。原文件仍在旧位置。",
      "Old files stay behind. Review skill references and the output path before starting empty."
    ),
    mount: copy(
      "先在宿主机复制并另行挂载到 Core 可见的暂存路径。校验文件一致后手动切换挂载，Core 内路径保持不变。",
      "Stage a separate copy on a mount visible to Core. After matching the files, switch the mount manually and keep the same path inside Core."
    ),
  };
  return (
    <div className="maintenance-stack maintenance-pane">
      <div className="maintenance-grid">
        <div className="maintenance-stack">
          <RadioGroup
            type="button"
            aria-label={migrationLabel}
            disabled={disabled}
            value={input.root}
            onChange={(e) => change({ root: e.target.value })}
          >
            <Radio value="workspace">{copy("工作区", "Workspace")}</Radio>
            <Radio value="output">{copy("生成文件", "Generated files")}</Radio>
          </RadioGroup>
          {supported ? (
            <div>
              <strong>{copy("当前目录", "Current directory")}</strong>
              <p dir="ltr">{String(source.path)}</p>
              <small>{storageSummary(source, copy)}</small>
            </div>
          ) : (
            state && (
              <small>
                {copy(
                  "未读取到目录，请刷新诊断并检查所有者权限。",
                  "No path available. Refresh diagnostics and check owner access."
                )}
              </small>
            )
          )}
          <RadioGroup
            direction="vertical"
            aria-label={modeLabel}
            disabled={disabled}
            value={input.mode}
            onChange={(e) => change({ mode: e.target.value })}
          >
            {Object.entries(modes).map(([key, text]) => (
              <Radio key={key} value={key}>
                {text}
              </Radio>
            ))}
          </RadioGroup>
        </div>
        <div className="maintenance-stack">
          <p>{modeHelp[input.mode]}</p>
          <div>
            <label htmlFor="migration-target">{target}</label>
            <Input
              id="migration-target"
              aria-label={target}
              value={input.target}
              disabled={disabled}
              onChange={(value) => change({ target: value })}
              placeholder={
                container
                  ? copy("容器内挂载路径", "Inside the container")
                  : copy("宿主机路径", "Path on the host")
              }
            />
            {!!input.target && !absolutePath(input.target) && (
              <small>
                {copy(
                  "请输入完整路径，不含 ..、尾斜杠或凭据。",
                  "Use an absolute path without .., a trailing slash or credentials."
                )}
              </small>
            )}
          </div>
          <small>
            {copy(
              "只读检查将扫描目录，文件较多时可能耗时。",
              "The read-only scan can take time on large directories."
            )}
          </small>
          <Button
            className="maintenance-action"
            theme="solid"
            disabled={disabled || !supported || !commands}
            loading={pending === "preview"}
            onClick={() => void run("preview")}
          >
            {copy("预览迁移", "Preview migration")}
          </Button>
        </div>
      </div>
      {failure && (
        <Banner
          type="warning"
          closeIcon={null}
          description={explain(failure, copy)}
        />
      )}
      {result && (
        <>
          <div>
            <Tag color={result.ready ? "green" : "orange"}>
              {result.ready
                ? copy("预览通过，尚未迁移", "Preview passed. No changes made.")
                : copy("无法迁移", "Migration blocked")}
            </Tag>
            {result.ready && (
              <small>
                {" "}
                · {copy("技能引用", "Skill references")}{" "}
                {result.skillReferences}
              </small>
            )}
          </div>
          <div className="maintenance-grid">
            <Directory
              copy={copy}
              data={result.source}
              label={copy("原目录", "Source")}
              complete={result.ready}
            />
            <Directory
              copy={copy}
              data={result.target}
              label={copy("目标目录", "Target")}
              complete={result.ready}
            />
          </div>
          {result.issues.map((code) => (
            <Banner
              type="danger"
              key={code}
              closeIcon={null}
              description={migrationNote(code, copy)}
            />
          ))}
          <ul>
            {result.warnings.map((code) => (
              <li key={code}>{migrationNote(code, copy)}</li>
            ))}
          </ul>
        </>
      )}
      {commands && (
        <div className="maintenance-stack">
          <p>
            {container
              ? copy(
                  "官方 Compose 部署请在 deploy 目录执行。容器需要能访问新旧路径。",
                  "For official Compose, run in deploy. Mount both paths inside the container."
                )
              : copy(
                  "请在宿主机使用与服务相同的账号、环境和 CLI。先停止服务及其他写入者。",
                  "Use the service account, environment and matching CLI on the host. Stop Core and all other writers first."
                )}
          </p>
          <Command
            command={commands.preview}
            label={copy("命令行复查", "CLI recheck")}
          />
          {result?.ready && (
            <>
              <Command
                command={commands.apply}
                label={copy(
                  "完成备份后离线执行，保存回执编号",
                  "After backup, apply offline and save the receipt ID"
                )}
              />
              {input.mode === "mount" && (
                <Banner
                  type="warning"
                  closeIcon={null}
                  description={migrationNote("host_remount", copy)}
                />
              )}
              {container && (
                <Command
                  command="docker compose up -d --no-build && docker compose ps"
                  label={copy(
                    "检查配置和挂载后重新启动",
                    "Restart after checking configuration and mounts"
                  )}
                />
              )}
            </>
          )}
        </div>
      )}
      <div className="maintenance-receipt">
        <strong>
          {copy("重启后核验与回退", "Verify or roll back after restart")}
        </strong>
        <label htmlFor="migration-receipt">{receiptLabel}</label>
        <Input
          id="migration-receipt"
          aria-label={receiptLabel}
          placeholder={copy(
            "32 位小写十六进制编号",
            "32 lowercase hexadecimal digits"
          )}
          value={receipt}
          disabled={disabled}
          onChange={(value) => {
            setReceipt(value.trim());
            setVerified(undefined);
            fail(undefined);
          }}
        />
        <Button
          className="maintenance-action"
          disabled={disabled || !receiptId(receipt)}
          loading={pending === "verify"}
          onClick={() => void run("verify")}
        >
          {copy("核验生效状态", "Verify active path")}
        </Button>
        {verified && (
          <>
            <p>
              {modes[verified.mode]} · {verified.source} → {verified.target}
            </p>
            <p>
              {verified.files} {copy("个文件", "files")} ·{" "}
              {bytes(verified.bytes)}
            </p>
            <Banner
              closeIcon={null}
              type={verified.active && verified.ok ? "success" : "warning"}
              description={
                verified.active && verified.ok
                  ? copy(
                      "新配置已生效，文件核验通过。",
                      "Configuration active. File verification passed."
                    )
                  : verified.issues
                      .map((code) => migrationNote(code, copy))
                      .join(" ") ||
                    copy(
                      "尚未证实配置生效。",
                      "Active configuration unconfirmed."
                    )
              }
            />
          </>
        )}
        {after && (
          <>
            <Command
              label={copy("命令行核验文件", "Verify files via CLI")}
              command={after.verify}
            />
            <ReviewCommand
              title={copy("核对回退命令", "Review rollback command")}
              command={after.rollback}
              copy={copy}
              warning={copy(
                "先停机并备份新增文件。仅更换挂载时，必须先恢复旧挂载。命令会恢复旧配置，保留新目录。重启后请复核旧路径。",
                "Stop Core and back up new files. For a mount change, restore the old mount first. Rollback restores configuration and keeps the new directory. Restart and recheck the old path."
              )}
            />
          </>
        )}
      </div>
    </div>
  );
}

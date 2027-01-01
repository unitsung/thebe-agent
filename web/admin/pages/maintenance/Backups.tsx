import { useState } from "react";
import { Banner, Button, Input, Modal, Typography } from "@douyinfe/semi-ui-19";
import { absolutePath, backupCommands } from "./commands.ts";
import type { Copy } from "./status.ts";

export function Command({
  command,
  label,
}: {
  command: string;
  label: string;
}) {
  return (
    <div>
      <Typography.Text strong>{label}</Typography.Text>
      <div className="maintenance-command">
        <Typography.Text copyable={{ content: command }}>
          <code dir="ltr">{command}</code>
        </Typography.Text>
      </div>
    </div>
  );
}

export function ReviewCommand({
  command,
  title,
  warning,
  copy,
}: {
  command: string;
  title: string;
  warning: string;
  copy: Copy;
}) {
  const [visible, show] = useState(false);
  return (
    <>
      <Button
        className="maintenance-action"
        type="danger"
        onClick={() => show(true)}
      >
        {title}
      </Button>
      {visible && (
        <Modal
          visible
          width="min(520px,94vw)"
          maskClosable={false}
          onCancel={() => show(false)}
          footer={null}
          title={title}
        >
          <div className="maintenance-stack">
            <Banner type="warning" closeIcon={null} description={warning} />
            <Command
              label={copy("仅供核对，需手动执行", "Review only. Run manually.")}
              command={command}
            />
            <Button onClick={() => show(false)}>{copy("关闭", "Close")}</Button>
          </div>
        </Modal>
      )}
    </>
  );
}

export function Backups({ copy }: { copy: Copy }) {
  const [backup, setBackup] = useState("");
  const [workspace, setWorkspace] = useState("");
  const ready =
    absolutePath(backup) &&
    (!workspace || (workspace !== backup && absolutePath(workspace)));
  const commands = ready
    ? backupCommands(backup, workspace || undefined)
    : undefined;
  const destination = copy("私有备份目录", "Private backup directory");
  const source = copy(
    "另备工作区（可选）",
    "Separate workspace backup (optional)"
  );
  return (
    <div className="maintenance-stack maintenance-pane">
      <p>
        {copy(
          "适用于官方 Compose 部署。在宿主机 deploy 目录使用同版本 thebe CLI。备份包含 data 和 .env，含凭据与对话。请使用仓库外的新私有目录，并将副本安全保存在异机。",
          "For the official Compose deployment, run the matching thebe CLI in deploy on the host. The data and .env backup includes credentials and chats. Use a new private directory outside the checkout and keep a protected off-host copy."
        )}
      </p>
      <div className="maintenance-grid">
        <div>
          <label htmlFor="maintenance-backup">{destination}</label>
          <Input
            id="maintenance-backup"
            aria-label={destination}
            value={backup}
            onChange={setBackup}
            placeholder="/srv/backups/thebe-01"
          />
        </div>
        <div>
          <label htmlFor="maintenance-workspace">{source}</label>
          <Input
            id="maintenance-workspace"
            aria-label={source}
            value={workspace}
            onChange={setWorkspace}
            placeholder={copy(
              "宿主机上的工作区绝对路径",
              "Absolute workspace path on host"
            )}
          />
        </div>
      </div>
      <Banner
        type="warning"
        closeIcon={null}
        description={
          workspace
            ? copy(
                "请核对实际挂载源。以下备份和恢复命令都会处理工作区。先停掉所有写入者，失败时保持停机。",
                "Check the actual mount source. Both backup and restore include the workspace. Stop all writers and stay offline if a step fails."
              )
            : copy(
                "工作区未纳入备份或恢复，请另行备份。先停掉所有写入者，失败时保持停机。",
                "The workspace is excluded from backup and restore. Back it up separately. Stop all writers and stay offline if a step fails."
              )
        }
      />
      {commands ? (
        <div className="maintenance-stack">
          <Command
            label={copy(
              "1 · 停机并创建新备份",
              "1 · Stop and create a new backup"
            )}
            command={commands.create}
          />
          <Command
            label={copy("2 · 校验备份内容", "2 · Verify backup integrity")}
            command={commands.verify}
          />
          <Command
            label={copy(
              "3 · 仅备份且校验通过后启动",
              "3 · After a verified backup only, start Core"
            )}
            command="docker compose start && docker compose ps"
          />
          <p>
            {copy(
              "恢复已有备份时，填写受信任的目录，跳过创建步骤。保存回执中的 previous 路径，回退时使用该路径和相同的工作区选项。启动前核对挂载权限与匹配镜像。",
              "To restore an existing backup, use a trusted directory and skip creation. Record the previous path from the receipt. To roll back, restore from that path with the same workspace selection. Check mount permissions and the matching image before starting."
            )}
          </p>
          <ReviewCommand
            command={commands.restore}
            copy={copy}
            title={copy("核对恢复命令", "Review restore command")}
            warning={copy(
              "恢复将替换当前数据和配置。先保存现状，确认认证、OAuth 发行方和镜像匹配。校验失败请勿继续。",
              "Restoring replaces current data and configuration. Back up the current state first and match authentication, OAuth issuer and image. Stop if verification fails."
            )}
          />
        </div>
      ) : (
        <small>
          {copy(
            "填写不同的宿主机绝对路径以生成离线命令。路径中不得包含 .. 或密钥。",
            "Enter distinct absolute host paths to generate offline commands. Omit .. and credentials."
          )}
        </small>
      )}
    </div>
  );
}

export function Upgrade({ copy }: { copy: Copy }) {
  return (
    <div className="maintenance-stack maintenance-pane">
      <p>
        {copy(
          "在 deploy 目录记录旧镜像并保留回退标签。升级前停机，备份并校验 data、.env 和工作区。检查发行说明及 .env 中的 THEBE_IMAGE，使用明确的目标版本，并核对环境变量覆盖。",
          "Record and retain the current image with a rollback tag in deploy. Stop Core, back up and verify data, .env and the workspace. Review release notes, pin THEBE_IMAGE in .env and check shell overrides."
        )}
      </p>
      <Command
        label={copy("查看当前镜像", "Identify the current image")}
        command="docker compose images thebe-core"
      />
      <Command
        label={copy(
          "停机备份完成后更新镜像",
          "After the stopped backup, update the image"
        )}
        command="docker compose pull && docker compose up -d --no-build && docker compose ps"
      />
      <Command
        label={copy(
          "核查新容器与隔离状态",
          "Check the new container and isolation"
        )}
        command="docker compose exec thebe-core node /app/dist/cli.js doctor"
      />
      <p>
        {copy(
          "刷新健康诊断，核对版本、运行时、目录、权限和关键工作流。失败时停机，恢复匹配的旧备份和挂载，在 .env 选回保留的镜像，再启动并复核。保留原文件。",
          "Refresh diagnostics and verify version, runtime, paths, permissions and key workflows. On failure, stop Core, restore the matching backup and mounts, select the saved image in .env, then restart and recheck. Retain original files."
        )}
      </p>
      <Command
        label={copy("恢复后重新创建服务", "Recreate the service after restore")}
        command="docker compose up -d --no-build && docker compose ps"
      />
    </div>
  );
}

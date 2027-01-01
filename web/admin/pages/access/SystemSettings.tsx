import { PageAction } from "../../shell/PageActions.tsx";
import { icons } from "../../shell/icons.tsx";
import { useEffect, useState } from "react";
import {
  IconRefresh,
  IconFolder,
  IconKey,
  IconSafe,
  IconSetting,
} from "@douyinfe/semi-icons";
import {
  Banner,
  Button,
  Card,
  Descriptions,
  List,
  Space,
  Spin,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminApi, Json } from "../../shared/types.ts";
import { storageSummary } from "../maintenance/status.ts";
import { field } from "../tasks/catalog.ts";

type Destination =
  | "Operations"
  | "Usage"
  | "Providers & models"
  | "Notifications"
  | "App push"
  | "Maintenance & backup"
  | "Audit";
export function SystemSettings({
  apiCall,
  security,
  onNavigate,
  updatedAt,
}: {
  apiCall: AdminApi;
  security: Json | null;
  onNavigate: (target: Destination) => void;
  updatedAt: Date | null;
}) {
  const { language, t } = useAdminLocale();
  const text = (zh: string, en: string) => (language === "zh-CN" ? zh : en);
  const [paths, setPaths] = useState<Json | null>();
  const [storage, setStorage] = useState<Json | null>();
  const [retry, refresh] = useState(0);
  useEffect(() => {
    let current = true;
    void apiCall("/v1/system/maintenance")
      .then((data) => {
        if (current) setStorage(data.paths ? field(data.paths) : null);
      })
      .catch(() => {
        if (current) setStorage(null);
      });
    void apiCall("/v1/access/directories")
      .then((data) => {
        if (current) setPaths(typeof data.config === "string" ? data : null);
      })
      .catch(() => {
        if (current) setPaths(null);
      });
    return () => {
      current = false;
    };
  }, [apiCall, updatedAt, retry]);
  const isolation = security?.isolation as Json | undefined;
  const workspace = isolation?.workspace as Json | undefined;
  const sandbox = isolation?.sandbox as Json | undefined;
  const unavailable = t("Unavailable");
  const container = isolation?.inContainer;
  const osMode = sandbox?.mode === "os";
  const ready =
    osMode && sandbox?.verified === true && sandbox?.enforced === true;
  const blocked =
    osMode && sandbox?.verified === true && sandbox?.enforced === false;
  const external =
    container === true
      ? text(
          "由容器配置决定，未验证",
          "Defined by container configuration, unverified"
        )
      : sandbox?.mode === "off"
        ? text("未启用系统沙箱", "OS sandbox disabled")
        : unavailable;
  const flag = (value: unknown, enabledGood = true) =>
    typeof value !== "boolean" ? (
      unavailable
    ) : (
      <Tag color={value === enabledGood ? "green" : "orange"}>
        {t(value ? "Enabled" : "Disabled")}
      </Tag>
    );
  const dirs = [
    [
      "config",
      text("配置目录", "Configuration"),
      "THEBE_CONFIG_DIR",
      text(
        "默认 ~/.thebe，官方容器为 /data/config。config.json 保存启动和运行偏好，notification-config.json 保存通知配置。备份时保护其中的凭据。",
        "Defaults to ~/.thebe or /data/config in the official image. Includes config.json for preferences and notification-config.json for notifications. Secure backups containing credentials."
      ),
    ],
    [
      "workspace",
      text("工作区", "Workspace"),
      "workspacePath · THEBE_WORKSPACE_DIR",
      text(
        "Agent 文件工具的工作范围，项目技能位于 .thebe/skills。启动时必填，官方容器默认为 /workspace。建议单独挂载，避免包含密钥和整台主机的文件。",
        "The working root for file tools, including project skills under .thebe/skills. Required at startup, default /workspace in the official image. Mount a dedicated directory without credentials."
      ),
    ],
    [
      "outputs",
      text("生成文件", "Generated files"),
      "outputDirectory · THEBE_OUTPUT_DIR",
      text(
        "保存 Agent 生成的文件。未指定时位于工作区的 .thebe/outputs，官方容器默认 /data/outputs。清理前先确认文件是否仍需下载。",
        "Agent output files default to .thebe/outputs in the workspace, or /data/outputs in the official image. Check for pending downloads before cleanup."
      ),
    ],
    [
      "agent",
      text("运行时数据", "Runtime data"),
      "THEBE_AGENT_DIR",
      text(
        "模型、扩展及运行时配置，可能包含凭据。",
        "Model, extension and runtime configuration. May contain credentials."
      ),
    ],
    [
      "sessions",
      text("会话目录", "Session directory"),
      "THEBE_SESSION_DIR",
      text(
        "运行时会话历史，可能包含对话内容。",
        "Runtime session history may contain conversation content."
      ),
    ],
    [
      "store",
      text("任务与审计", "Jobs and audit"),
      "THEBE_AGENT_STORE_DIR",
      text(
        "任务状态和默认审计日志。可通过 THEBE_AUDIT_PATH 单独指定日志路径。",
        "Job state and default audit log. THEBE_AUDIT_PATH can override the log location."
      ),
    ],
  ] as const;
  const links: [Destination, string][] = [
    [
      "Maintenance & backup",
      text("诊断、目录迁移和恢复", "Diagnostics, migration and restore"),
    ],
    [
      "Operations",
      text("默认权限与后台预算", "Permissions and background budget"),
    ],
    [
      "Providers & models",
      text("服务地址、模型和 API 密钥", "Endpoints, models and API keys"),
    ],
    ["Usage", text("模型单价与月度预算", "Pricing and monthly budget")],
    ["Notifications", text("渠道与推送规则", "Channels and delivery rules")],
    ["App push", text("手机配对与撤销授权", "Pair or revoke phones")],
    ["Audit", text("查询调用与拒绝记录", "Review calls and denials")],
  ];
  return (
    <>
      <div className="form-grid">
        <Card
          title={
            <Space>
              <IconSafe />
              {text("访问与安全", "Access and security")}
            </Space>
          }
        >
          <Space vertical align="start" style={{ width: "100%" }}>
            {location.protocol === "http:" && (
              <Banner
                type="warning"
                description={text(
                  "当前页面使用 HTTP。仅在可信网络输入密码和密钥，远程连接请使用 HTTPS。",
                  "This page uses HTTP. Enter credentials only on trusted networks. Use HTTPS remotely."
                )}
              />
            )}
            <Descriptions
              align="left"
              data={[
                {
                  key: text("监听地址", "Listener"),
                  value:
                    security?.bindHost && security?.bindPort
                      ? String(security.bindHost) +
                        ":" +
                        String(security.bindPort)
                      : unavailable,
                },
                {
                  key: text("工作区限制", "Workspace confinement"),
                  value: flag(workspace?.confinesEscapes),
                },
                {
                  key: text("运行环境", "Environment"),
                  value:
                    container === true
                      ? text("容器", "Container")
                      : container === false
                        ? text("宿主机", "Host")
                        : unavailable,
                },
                {
                  key: text("命令沙箱", "Command sandbox"),
                  value: ready
                    ? text("依赖检查通过", "Dependencies available")
                    : blocked
                      ? text(
                          "缺少依赖，命令已阻止",
                          "Missing dependencies, commands blocked"
                        )
                      : external,
                },
                {
                  key: text("命令文件访问", "Shell file access"),
                  value: ready
                    ? text(
                        "写入限工作区和临时目录，读取范围更广",
                        "Writes limited to workspace and temporary directories. Reads are broader."
                      )
                    : blocked
                      ? text("已阻止", "Blocked")
                      : external,
                },
                {
                  key: text("命令联网", "Shell network"),
                  value: ready
                    ? text("按域名授权", "Domain access rules")
                    : blocked
                      ? text("已阻止", "Blocked")
                      : external,
                },
                {
                  key: text("远程命令", "Remote Bash"),
                  value: flag(security?.remoteBashAllowed, false),
                },
                {
                  key: text("MCP 写入", "MCP writes"),
                  value: flag(security?.mcpWritesAllowed, false),
                },
                { key: "OAuth", value: flag(security?.oauthEnabled) },
              ]}
            />
            {blocked && (
              <Banner
                type="warning"
                description={text(
                  "请在宿主机检查系统沙箱依赖。聊天和已授权的服务查询仍可用。",
                  "Check OS sandbox dependencies on the host. Chat and authorized service queries remain available."
                )}
              />
            )}
            {workspace?.exists === false && (
              <Banner
                type="warning"
                description={text(
                  "工作区目录不存在，请核对路径和挂载。",
                  "Workspace missing. Check the path and mounts."
                )}
              />
            )}
            {Array.isArray(isolation?.warnings) &&
              isolation.warnings.map((w, i) => (
                <Banner key={i} type="warning" description={String(w)} />
              ))}
          </Space>
        </Card>
        <Card
          title={
            <Space>
              <IconKey />
              {text("访问密钥是什么？", "What is an access key?")}
            </Space>
          }
        >
          <Space vertical align="start" spacing="medium">
            <Typography.Paragraph>
              {text(
                "网页账号用于日常登录。管理员访问密钥可直接管理 Core、重设网页账号和配对手机。它与模型服务商的 API 密钥用途不同。",
                "Use your Web account for routine sign-in. The owner key grants full Core access, including Web account recovery and phone pairing. Provider API keys are separate."
              )}
            </Typography.Paragraph>
            <Typography.Paragraph>
              {text(
                "忘记密码时，在服务器上检查 THEBE_TOKEN 或配置目录的 token 文件，退出后选择「访问密钥」登录，再到此处重设账号。更换管理员密钥后需重新设置网页账号。",
                "For recovery, check THEBE_TOKEN or the token file under the server configuration directory. Sign out, choose Access key and reset your account here. Set up the account again after owner key rotation."
              )}
            </Typography.Paragraph>
            <Typography.Text type="secondary">
              {text(
                "不要把密钥发给其他人。手机配对会生成独立的高权限凭据，设备遗失可单独撤销。",
                "Keep the key private. Paired phones receive separate full-access credentials that can be revoked individually."
              )}
            </Typography.Text>
            <Button
              theme="borderless"
              icon={icons["App push"]}
              onClick={() => onNavigate("App push")}
            >
              {t("App push")}
            </Button>
          </Space>
        </Card>
      </div>
      <Card
        title={
          <Space>
            <IconFolder />
            {text("服务器目录与配置", "Server directories and configuration")}
          </Space>
        }
        headerExtraContent={
          <Space spacing={4}>
            <PageAction
              label={text("刷新目录", "Refresh directories")}
              icon={<IconRefresh />}
              onClick={() => refresh((n) => n + 1)}
            />
            <PageAction
              label={text("预览目录迁移", "Preview directory migration")}
              icon={icons["Maintenance & backup"]}
              onClick={() => onNavigate("Maintenance & backup")}
            />
          </Space>
        }
      >
        <Typography.Paragraph type="secondary">
          {text(
            "路径和权限以 Core 进程为准。容器内路径对应宿主机挂载。工作区和生成文件目录优先读取 config.json，再读取环境变量。相对路径以配置目录为基准。手动改动后需重启，原文件不会自动迁移。",
            "Paths and access reflect the Core process, including container mounts. Workspace and output paths in config.json override environment variables and resolve relative to the configuration directory. Manual path changes take effect after restart and do not move files."
          )}
        </Typography.Paragraph>
        {paths === undefined ? (
          <Spin />
        ) : paths === null ? (
          <Banner
            type="warning"
            description={text(
              "无法读取当前目录，请确认服务版本和权限。",
              "Cannot read paths. Check server version and permissions."
            )}
          />
        ) : null}
        {storage === null && (
          <Typography.Paragraph type="secondary">
            {text(
              "目录权限和空间不可用，请核对 Core 版本和所有者权限。",
              "Storage details unavailable. Check Core version and owner privileges."
            )}
          </Typography.Paragraph>
        )}
        <List
          className="directory-list"
          dataSource={[...dirs]}
          renderItem={([key, title, source, description]) => {
            const details = field(
              storage?.[key === "outputs" ? "output" : key]
            );
            const path =
              details.path ??
              paths?.[key] ??
              (key === "workspace" ? workspace?.path : undefined);
            return (
              <List.Item key={key}>
                <div className="directory-row">
                  <div>
                    <Typography.Text strong>{title}</Typography.Text>
                    <br />
                    <Typography.Text type="tertiary" size="small">
                      {source}
                    </Typography.Text>
                  </div>
                  <div>
                    {typeof path === "string" ? (
                      <Typography.Text copyable strong>
                        {path}
                      </Typography.Text>
                    ) : (
                      <Typography.Text type="tertiary">
                        {unavailable}
                      </Typography.Text>
                    )}
                    <Typography.Paragraph type="secondary">
                      {typeof details.path === "string" && (
                        <>
                          <strong>{storageSummary(details, text)}</strong>
                          <br />
                        </>
                      )}
                      {description}
                    </Typography.Paragraph>
                  </div>
                </div>
              </List.Item>
            );
          }}
        />
      </Card>
      <Card
        title={
          <Space>
            <IconSetting />
            {text("配置入口", "Configuration shortcuts")}
          </Space>
        }
      >
        <List
          size="small"
          dataSource={links}
          renderItem={([key, label]) => (
            <List.Item
              key={key}
              main={
                <Space wrap>
                  <Button
                    theme="borderless"
                    icon={icons[key]}
                    onClick={() => onNavigate(key)}
                  >
                    {t(key)}
                  </Button>
                  <Typography.Text type="tertiary" size="small">
                    {label}
                  </Typography.Text>
                </Space>
              }
            />
          )}
        />
      </Card>
    </>
  );
}

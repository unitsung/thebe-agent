import React from "react";
import {
  Banner,
  Button,
  IconRefresh,
  Space,
  Tag,
  Typography,
} from "../semi/index.ts";
import { useI18n } from "../i18n/index.ts";
import type { AgentClient } from "../lib/agent-client.ts";
import { confirmDialog } from "../semi/confirm.tsx";
import {
  Feedback,
  Loaded,
  RestartCoreButton,
  Section,
  useAction,
  useLoader,
} from "./ui.tsx";

interface SecuritySettingsData {
  remoteBashAllowed: boolean;
  mcpWritesAllowed: boolean;
  allowedHosts: string[];
  bindHost: string;
  bindPort: number;
  tokenConfigured: boolean;
  oauthEnabled: boolean;
  quiesced: boolean;
  isolation: {
    runtimeId: string | null;
    commandGuard: boolean;
    workspace: {
      path: string | null;
      confinesEscapes: boolean;
      allowsGlobalEscapes: boolean;
      exists: boolean;
    };
    sandbox: {
      mode: string;
      enforced: boolean;
      fallback: boolean;
      verified: boolean;
      reason?: string;
    };
    dockerGuard?: {
      allowWrites?: boolean;
      allowExec?: boolean;
      allowPrivileged?: boolean;
    };
    warnings: string[];
  };
}

export function SecurityTab({
  client,
}: {
  client: AgentClient;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<SecuritySettingsData>(() =>
    client.getSecuritySettings()
  );
  const action = useAction();

  async function toggleQuiesce(quiesced: boolean) {
    if (
      !quiesced &&
      !(await confirmDialog({
        title: t("进入维护静默模式（Quiesce）？"),
        content: t(
          "静默期间 Core 会暂停后台调度、通知出队和所有写操作，现有对话不会中断。"
        ),
        okText: t("确认静默"),
        cancelText: t("取消"),
      }))
    ) {
      return;
    }
    const result = await action.run(
      () => (quiesced ? client.unquiesceSystem() : client.quiesceSystem()),
      quiesced ? t("已恢复运行") : t("已进入维护静默模式")
    );
    if (result.ok) {
      await loader.reload();
    }
  }

  async function reapSessions() {
    const result = await action.run(
      () => client.reapIdleSessions(),
      (res) => {
        const reaped = (res as { reaped?: number } | null)?.reaped;
        return typeof reaped === "number"
          ? t("已回收 {count} 个空闲会话", { count: reaped })
          : t("已执行空闲会话回收");
      }
    );
    if (result.ok) {
      await loader.reload();
    }
  }

  return (
    <div className="st-stack">
      <Feedback message={action.message} error={action.error} />
      <Loaded loader={loader} label={t("安全与系统状态")}>
        {(data) => {
          const { isolation } = data;
          return (
            <>
              {isolation.warnings.length > 0 ? (
                <Banner
                  fullMode={false}
                  bordered
                  closeIcon={null}
                  type="warning"
                  description={isolation.warnings.join(" ")}
                />
              ) : null}

              <Section
                title={t("主机安全策略")}
                hint={t(
                  "由 Core 启动参数与环境变量决定的网络、令牌与执行边界。"
                )}
                actions={
                  <Button
                    size="small"
                    icon={<IconRefresh />}
                    onClick={() => void loader.reload()}
                  >
                    {t("刷新")}
                  </Button>
                }
              >
                <dl className="st-facts">
                  <dt>{t("监听地址")}</dt>
                  <dd>
                    <code>{`${data.bindHost}:${data.bindPort}`}</code>
                  </dd>
                  <dt>{t("访问令牌鉴权")}</dt>
                  <dd>
                    <Tag
                      color={data.tokenConfigured ? "green" : "amber"}
                      type="light"
                    >
                      {data.tokenConfigured ? t("已启用") : t("未设置")}
                    </Tag>
                  </dd>
                  <dt>{t("允许访问的 Host")}</dt>
                  <dd>
                    <code>{data.allowedHosts.join(", ") || "—"}</code>
                  </dd>
                  <dt>{t("远程命令执行 (THEBE_REMOTE_BASH)")}</dt>
                  <dd>
                    <Tag
                      color={data.remoteBashAllowed ? "amber" : "green"}
                      type="light"
                    >
                      {data.remoteBashAllowed ? t("已允许") : t("已关闭")}
                    </Tag>
                  </dd>
                  <dt>{t("/mcp 写入权限 (THEBE_MCP_WRITES)")}</dt>
                  <dd>
                    <Tag
                      color={data.mcpWritesAllowed ? "blue" : "grey"}
                      type="light"
                    >
                      {data.mcpWritesAllowed ? t("允许写入") : t("仅只读")}
                    </Tag>
                  </dd>
                  <dt>{t("MCP OAuth 网关")}</dt>
                  <dd>
                    <Tag
                      color={data.oauthEnabled ? "green" : "grey"}
                      type="light"
                    >
                      {data.oauthEnabled ? t("已配置") : t("未配置")}
                    </Tag>
                  </dd>
                </dl>
              </Section>

              <Section
                title={t("运行隔离与沙箱状态")}
                hint={t("当前进程的文件系统工作区与 OS 沙箱执行保障。")}
              >
                <dl className="st-facts">
                  <dt>{t("当前运行时")}</dt>
                  <dd>
                    <code>{isolation.runtimeId ?? "—"}</code>
                  </dd>
                  <dt>{t("命令安全守卫")}</dt>
                  <dd>
                    <Tag
                      color={isolation.commandGuard ? "green" : "red"}
                      type="light"
                    >
                      {isolation.commandGuard ? t("已启用") : t("已关闭")}
                    </Tag>
                  </dd>
                  <dt>{t("沙箱模式")}</dt>
                  <dd>
                    <Space wrap>
                      <code>{isolation.sandbox.mode}</code>
                      <Tag
                        color={isolation.sandbox.enforced ? "green" : "amber"}
                        type="light"
                      >
                        {isolation.sandbox.enforced
                          ? t("强制隔离")
                          : t("未强制")}
                      </Tag>
                    </Space>
                    {isolation.sandbox.reason ? (
                      <Typography.Text
                        type="tertiary"
                        size="small"
                        style={{ display: "block", marginTop: 4 }}
                      >
                        {isolation.sandbox.reason}
                      </Typography.Text>
                    ) : null}
                  </dd>
                  <dt>{t("工作区约束")}</dt>
                  <dd>
                    <code>{isolation.workspace.path ?? "—"}</code>{" "}
                    <Tag
                      color={
                        isolation.workspace.confinesEscapes ? "green" : "amber"
                      }
                      type="light"
                    >
                      {isolation.workspace.confinesEscapes
                        ? t("限制越界访问")
                        : t("允许全局访问")}
                    </Tag>
                  </dd>
                </dl>
              </Section>

              <Section
                title={t("系统维护控制")}
                hint={t("控制 Core 维护状态或释放长时间空闲的会话资源。")}
              >
                <div className="st-item-title">
                  <Typography.Text strong>
                    {t("当前服务状态：")}
                  </Typography.Text>
                  <Tag color={data.quiesced ? "amber" : "green"} type="light">
                    {data.quiesced ? t("维护静默中") : t("正常运行中")}
                  </Tag>
                </div>
                <div className="st-actions">
                  <Button
                    type={data.quiesced ? "primary" : "warning"}
                    theme="solid"
                    loading={action.busy}
                    onClick={() => void toggleQuiesce(data.quiesced)}
                  >
                    {data.quiesced ? t("恢复运行") : t("进入维护静默")}
                  </Button>
                  <Button
                    loading={action.busy}
                    onClick={() => void reapSessions()}
                  >
                    {t("回收空闲会话")}
                  </Button>
                  <RestartCoreButton
                    client={client}
                    onRestarted={() => void loader.reload()}
                    onStatus={(msg, isErr) => {
                      if (isErr) action.fail(msg);
                    }}
                  />
                </div>
              </Section>
            </>
          );
        }}
      </Loaded>
    </div>
  );
}

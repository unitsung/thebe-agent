import { PageAction, PageActions } from "../../shell/PageActions.tsx";
import { useEffect, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Modal,
  Space,
  Spin,
  Tabs,
  TabPane,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  IconHistory,
  IconPulse,
  IconRefresh,
  IconSetting,
} from "@douyinfe/semi-icons";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminAction, AdminApi, Json } from "../../shared/types.ts";
import { field } from "../tasks/catalog.ts";
import {
  diagnose,
  explain,
  operate,
  problem,
  pushAtRisk,
  type Copy,
  type Diagnosis,
  type Operation,
} from "./status.ts";
import { Migration } from "./Migration.tsx";
import { Backups, Upgrade } from "./Backups.tsx";
import "./maintenance.css";

export function Maintenance({
  apiCall,
  action,
  version,
  security,
  busy,
  restartMode,
  updatedAt,
  onNavigate,
}: {
  apiCall: AdminApi;
  action: AdminAction;
  version: Json;
  security: Json | null;
  busy: boolean;
  restartMode: string | null;
  updatedAt: Date | null;
  onNavigate: (section: "System settings" | "Audit") => void;
}) {
  const { language, t } = useAdminLocale();
  const copy: Copy = (zh, en) => (language === "zh-CN" ? zh : en);
  const [request, ask] = useState<Operation>();
  const [check, refresh] = useState(0);
  const [state, setState] = useState<Diagnosis>();
  const [reaped, count] = useState<number>();
  useEffect(() => {
    let current = true;
    setState(undefined);
    if (!restartMode)
      void diagnose(apiCall).then((next) => {
        if (current) setState(next);
      });
    return () => {
      current = false;
    };
  }, [apiCall, updatedAt, check, restartMode]);
  const report = state?.report;
  const paused = report?.paused ?? version.quiesced;
  const operation: Operation = paused === true ? "unquiesce" : "quiesce";
  const blocked = busy || !!restartMode || typeof report?.paused !== "boolean";
  const warning = report?.pushAtRisk ?? pushAtRisk(version);
  const container = state?.container ?? field(security?.isolation).inContainer;
  const titles = {
    quiesce: t("Start maintenance"),
    unquiesce: t("End maintenance"),
    restart: t("Restart Thebe"),
    reap: copy("释放空闲会话", "Release idle sessions"),
  };
  const notice = copy(
    "维护期间暂停部分业务，仍可能有写入。完整备份和迁移前需要停机。",
    "Maintenance pauses some work. Writes can still occur. Stop Core before a full backup or migration."
  );
  const details = {
    quiesce: notice,
    unquiesce: copy(
      "确认已完成维护。恢复后 Core 将接受新任务和写入。",
      "Confirm maintenance is complete. Core will accept new work and writes."
    ),
    restart:
      state?.restartMode === "respawn"
        ? copy(
            "Core 将结束当前请求并自行重新启动，请等待健康检查。",
            "Core drains active requests and starts a new process. Wait for the health check."
          )
        : copy(
            "Core 将等待当前请求结束后退出。没有自动拉起机制时，请在宿主机重新启动服务。",
            "Core drains active requests and exits. If the host does not start it automatically, start the service manually."
          ),
    reap: copy(
      "释放超过空闲时限的运行时会话。正在执行或等待审批的会话会保留。",
      "Release runtime sessions past the idle timeout. Active sessions and those awaiting approval stay open."
    ),
  };
  const pushWarning = copy(
    "推送存储异常或仍有未保存更改。请先修复并确认未保存数为零，避免重启后丢失通知。",
    "Push storage needs attention. Resolve errors and confirm zero unsaved changes before restarting to avoid losing notifications."
  );
  async function confirm(op: Operation) {
    if (blocked || typeof paused !== "boolean") return;
    ask(undefined);
    count(undefined);
    const completed = await action(
      async () => {
        try {
          const released = await operate(apiCall, op, paused);
          count(released);
        } catch (error) {
          throw new Error(explain(problem(error), copy));
        }
      },
      op === "quiesce"
        ? t("Maintenance started.")
        : op === "unquiesce"
          ? copy("维护已结束。", "Maintenance ended.")
          : "",
      op !== "restart"
    );
    if (!completed) refresh((n) => n + 1);
  }
  const control = (op: Operation) => (
    <Button
      key={op}
      disabled={blocked}
      type={op === "restart" ? "danger" : "primary"}
      theme={op === operation ? "solid" : "light"}
      onClick={() => ask(op)}
    >
      {titles[op]}
    </Button>
  );
  const unknown = t("Unavailable");
  const checks = report
    ? ([
        [
          copy("Core 连接", "Core connection"),
          report.online ? copy("在线", "Online") : unknown,
          report.online,
        ],
        [
          copy("工作区", "Workspace"),
          report.workspace === null
            ? unknown
            : report.workspace
              ? copy("已找到", "Found")
              : copy("目录缺失", "Missing"),
          report.workspace,
        ],
        [
          copy("工作区限制", "Workspace confinement"),
          report.confined === null
            ? unknown
            : t(report.confined ? "Enabled" : "Disabled"),
          report.confined,
        ],
        [
          copy("系统沙箱", "OS sandbox"),
          report.sandbox === "off" && container === true
            ? copy("由容器隔离", "Container isolation")
            : report.sandbox === "enforced"
              ? copy("检查通过", "Verified")
              : report.sandbox === "unverified"
                ? copy("未验证", "Unverified")
                : report.sandbox === "off"
                  ? t("Disabled")
                  : unknown,
          report.sandbox === "enforced"
            ? true
            : report.sandbox === "off" && container === true
              ? null
              : report.sandbox
                ? false
                : null,
        ],
        [
          copy("隔离警告", "Isolation warnings"),
          report.isolationWarnings ?? "—",
          report.isolationWarnings === null ? null : !report.isolationWarnings,
        ],
        [
          copy("异常事件源", "Failing sources"),
          report.failingSources ?? "—",
          report.failingSources === null ? null : !report.failingSources,
        ],
        [
          copy("连续推送失败", "Consecutive push failures"),
          report.pushFailures ?? "—",
          report.pushFailures === null ? null : !report.pushFailures,
        ],
      ] as const)
    : [];
  return (
    <section className="maintenance">
      <PageActions>
        <PageAction
          label={t("System settings")}
          icon={<IconSetting />}
          onClick={() => onNavigate("System settings")}
        />
        <PageAction
          label={t("Audit")}
          icon={<IconHistory />}
          onClick={() => onNavigate("Audit")}
        />
      </PageActions>
      <div className="maintenance-grid">
        <Card
          title={
            <Space>
              <IconSetting />
              {copy("服务控制", "Service controls")}
            </Space>
          }
        >
          <div className="maintenance-stack">
            <Space wrap>
              <Tag
                color={
                  restartMode || paused === true
                    ? "orange"
                    : report?.online && paused === false
                      ? "green"
                      : "grey"
                }
              >
                {restartMode
                  ? restartMode === "exit"
                    ? copy("等待宿主机启动", "Waiting for host")
                    : copy("正在重新启动", "Restarting")
                  : !report?.online || report.paused === null
                    ? unknown
                    : paused
                      ? copy("维护中", "In maintenance")
                      : copy("运行中", "Running")}
              </Tag>
              {typeof version.version === "string" && (
                <strong>Core {version.version}</strong>
              )}
              {typeof version.runtimeId === "string" && (
                <Tag>{version.runtimeId}</Tag>
              )}
            </Space>
            <p>{notice}</p>
            {warning && (
              <Banner
                type="warning"
                closeIcon={null}
                description={pushWarning}
              />
            )}
            <Space wrap>
              {control(operation)}
              {control("reap")}
              {state?.restartSupported === true && control("restart")}
            </Space>
            {state?.restartSupported === false && (
              <small>
                {copy(
                  "当前启动方式不支持在线重启，请在宿主机重新启动。",
                  "This runner requires restarting Core on the host."
                )}
              </small>
            )}
            {reaped !== undefined && (
              <span role="status">
                {copy("已释放空闲会话", "Idle sessions released")} · {reaped}
              </span>
            )}
          </div>
        </Card>
        <Card
          title={
            <Space>
              <IconPulse />
              {copy("健康诊断", "Health checks")}
            </Space>
          }
          headerExtraContent={
            <PageAction
              label={t("Refresh")}
              icon={<IconRefresh />}
              disabled={busy || !!restartMode}
              loading={!report && !restartMode}
              onClick={() => refresh((n) => n + 1)}
            />
          }
        >
          {restartMode ? (
            <p>{copy("等待健康检查。", "Waiting for the health check.")}</p>
          ) : report ? (
            <div className="maintenance-stack">
              <dl className="maintenance-checks">
                {checks.map(([name, value, good]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>
                      <Tag
                        color={
                          good === null ? "grey" : good ? "green" : "orange"
                        }
                      >
                        {value}
                      </Tag>
                    </dd>
                  </div>
                ))}
              </dl>
              {report.problems.map(({ endpoint, reason }) => (
                <Banner
                  key={endpoint}
                  type="warning"
                  closeIcon={null}
                  description={endpoint + " · " + explain(reason, copy)}
                />
              ))}
              <Typography.Text
                type="secondary"
                copyable={{ content: JSON.stringify(report, null, 2) }}
              >
                {copy("复制脱敏诊断", "Copy sanitized diagnostics")}
              </Typography.Text>
            </div>
          ) : (
            <Spin />
          )}
        </Card>
      </div>
      <Card>
        <Tabs keepDOM defaultActiveKey="migration">
          <TabPane tab={copy("目录迁移", "Migration")} itemKey="migration">
            <Migration
              api={apiCall}
              copy={copy}
              state={state}
              blocked={busy || !!restartMode}
            />
          </TabPane>
          <TabPane tab={copy("备份与恢复", "Backups")} itemKey="backups">
            <Backups copy={copy} />
          </TabPane>
          <TabPane tab={copy("升级", "Upgrade")} itemKey="upgrade">
            <Upgrade copy={copy} />
          </TabPane>
        </Tabs>
      </Card>
      {request && (
        <Modal
          visible
          maskClosable={false}
          width="min(460px,94vw)"
          title={titles[request]}
          okType={request === "restart" ? "danger" : "primary"}
          okText={titles[request]}
          cancelText={t("Cancel")}
          onCancel={() => ask(undefined)}
          onOk={() => void confirm(request)}
          okButtonProps={{ disabled: blocked }}
        >
          <p>{details[request]}</p>
          {warning && request === "restart" && (
            <Banner type="warning" closeIcon={null} description={pushWarning} />
          )}
        </Modal>
      )}
    </section>
  );
}

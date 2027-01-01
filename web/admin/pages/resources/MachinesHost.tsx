import { useState } from "react";
import {
  Banner,
  Button,
  Card,
  Empty,
  Modal,
  Space,
  Tag,
} from "@douyinfe/semi-ui-19";
import {
  IconDelete,
  IconList,
  IconPlay,
  IconPause,
  IconRefresh,
  IconPulse,
  IconSearch,
} from "@douyinfe/semi-icons";
import { PageAction } from "../../shell/PageActions.tsx";
import { when } from "../../shared/types.ts";
import { useTaskLabels } from "../tasks/labels.ts";
import { bytes } from "../maintenance/status.ts";
import type { MachineProps } from "./Machines.tsx";
import {
  failure,
  inspect,
  power,
  prune,
  safe,
  type Container,
  type Host,
  type Power,
  controls,
} from "./MachinesData.ts";

function percent(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(value * 10) / 10 + "%"
    : "—";
}
type Request =
  | { row: Container; action: Power; id: string }
  | { action: "prune" };
export function MachinesHost({
  api,
  busy,
  paused,
  filter,
  value,
  perform,
  onPending,
}: MachineProps & { value: Host; onPending: () => void }) {
  const { copy, t, language } = useTaskLabels();
  const { metrics, inventory, connection } = value;
  const [request, ask] = useState<Request>();
  const [detail, show] = useState<{
    title: string;
    value: Awaited<ReturnType<typeof inspect>>;
  }>();
  const blocked = busy || paused;
  const labels = {
    start: copy("启动", "Start"),
    stop: t("Stop"),
    restart: copy("重启", "Restart"),
    prune: copy("清理悬空镜像", "Prune dangling images"),
    stats: copy("资源用量", "Usage"),
    logs: copy("查看日志", "Logs"),
    diagnosis: copy("诊断", "Diagnose"),
  };
  const icons = {
    start: <IconPlay />,
    stop: <IconPause />,
    restart: <IconRefresh />,
    stats: <IconPulse />,
    logs: <IconList />,
    diagnosis: <IconSearch />,
  };
  function view(row: Container, kind: "stats" | "logs" | "diagnosis") {
    return (
      <PageAction
        key={kind}
        icon={icons[kind]}
        label={labels[kind] + " · " + (row.name || row.id)}
        disabled={busy || (paused && kind === "diagnosis")}
        onClick={() =>
          void perform(async () => {
            const info = await inspect(api, row, kind, connection?.provider);
            show({
              title: labels[kind] + " · " + (row.name || row.id),
              value: info,
            });
            return "";
          }, false)
        }
      />
    );
  }
  async function confirm() {
    if (!request || blocked) return;
    ask(undefined);
    await perform(async (active) => {
      if (request.action === "prune") {
        const result = await prune(api, value, active);
        return (
          copy("清理镜像", "Images removed") +
          " · " +
          result.count +
          " · " +
          bytes(result.bytes)
        );
      }
      const verified = await power(
        api,
        value,
        request.row,
        request.action,
        active,
        request.id
      );
      return (
        request.row.name +
        " · " +
        (verified
          ? copy("已核验", "Verified")
          : copy(
              "已受理，状态尚未核验，请刷新。",
              "Accepted. Refresh to verify state."
            ))
      );
    });
  }
  const rows =
    inventory?.rows.filter((item) =>
      [item.name, item.image, item.state, item.health]
        .join(" ")
        .toLocaleLowerCase()
        .includes(filter)
    ) ?? [];
  const stats = detail?.value.stats;
  const diagnosis = detail?.value.diagnosis;
  return (
    <>
      {metrics && (
        <Card
          title={safe(metrics.hostname) || copy("Core 主机", "Core host")}
          headerExtraContent={
            <small>{when(safe(metrics.sampledAt), language)}</small>
          }
        >
          <div className="machine-metrics">
            {[
              ["CPU", percent(metrics.cpuPercent)],
              [
                "RAM",
                percent(metrics.memoryPercent) +
                  " · " +
                  bytes(metrics.memoryUsedBytes),
              ],
              [
                copy("磁盘", "Disk"),
                percent(metrics.diskPercent) +
                  " · " +
                  bytes(metrics.diskUsedBytes),
              ],
              [
                copy("接收 / 发送", "Receive / send"),
                bytes(metrics.rxBytesPerSec) +
                  "/s · " +
                  bytes(metrics.txBytesPerSec) +
                  "/s",
              ],
            ].map(([title, text]) => (
              <div key={title}>
                <small>{title}</small>
                <strong>{text}</strong>
              </div>
            ))}
          </div>
        </Card>
      )}
      {value.errors.length > 0 && (
        <Banner
          closeIcon={null}
          type="warning"
          description={
            copy("部分主机数据不可用。", "Some host data is unavailable.") +
            " " +
            failure(value.errors[0], copy)
          }
        />
      )}
      {inventory && !connection && (
        <Banner
          closeIcon={null}
          type="warning"
          description={copy(
            "无法核验唯一在线实例，容器控制不可用。请检查服务连接。",
            "Unable to verify a single online instance. Check connections to enable controls."
          )}
        />
      )}
      {inventory && (
        <Card
          title={copy("容器", "Containers") + " · " + rows.length}
          headerExtraContent={
            inventory.prune && connection ? (
              <PageAction
                icon={<IconDelete />}
                disabled={blocked}
                label={labels.prune}
                onClick={() => ask({ action: "prune" })}
              />
            ) : null
          }
        >
          {!rows.length ? (
            <Empty
              description={
                inventory.rows.length
                  ? t("No matching items")
                  : copy("未发现容器", "No containers found")
              }
            />
          ) : (
            rows.map((row) => (
              <article className="machine-line" key={row.id}>
                <div>
                  <Space wrap>
                    <strong>{row.name || row.id}</strong>
                    <Tag
                      color={
                        row.health === "unhealthy"
                          ? "red"
                          : row.state === "running"
                            ? "green"
                            : "grey"
                      }
                    >
                      {row.state}
                      {row.health && " · " + row.health}
                    </Tag>
                  </Space>
                  <small>
                    {row.image} · {row.id.slice(0, 12)}
                  </small>
                </div>
                <div className="row-actions">
                  {inventory.stats &&
                    row.state === "running" &&
                    view(row, "stats")}
                  {view(row, "logs")}
                  {connection && view(row, "diagnosis")}
                  {controls(value, row).map((action) => (
                    <PageAction
                      key={action}
                      icon={icons[action]}
                      label={labels[action] + " · " + (row.name || row.id)}
                      disabled={blocked}
                      onClick={() =>
                        ask({
                          action,
                          row,
                          id:
                            "web-" +
                            crypto
                              .getRandomValues(new Uint32Array(4))
                              .join("-"),
                        })
                      }
                    />
                  ))}
                </div>
              </article>
            ))
          )}
        </Card>
      )}
      {request && (
        <Modal
          visible
          maskClosable={false}
          width="min(480px,94vw)"
          title={labels[request.action]}
          cancelText={t("Cancel")}
          okText={
            request.action === "prune"
              ? copy("确认清理", "Prune")
              : labels[request.action]
          }
          okType={request.action === "start" ? "primary" : "danger"}
          okButtonProps={{ disabled: blocked }}
          onCancel={() => ask(undefined)}
          onOk={() => void confirm()}
        >
          {request.action === "prune" ? (
            <div className="machine-detail">
              <strong>{connection?.id}</strong>
              <p>
                {copy(
                  "将删除此实例的所有悬空镜像，之后可能需要重新拉取。不会删除容器或卷。",
                  "Remove all dangling images on this instance. You may need to pull them again. Containers and volumes are preserved."
                )}
              </p>
            </div>
          ) : (
            <div className="machine-detail">
              <strong>{request.row.name || request.row.id}</strong>
              <code>{request.row.id}</code>
              <p>{request.row.image}</p>
              <p>
                {request.action === "start"
                  ? copy(
                      "启动后容器将开始执行其配置的工作。",
                      "The container will start its configured work."
                    )
                  : copy(
                      "操作将中断正在运行的服务和请求。",
                      "This interrupts active services and requests."
                    )}
              </p>
            </div>
          )}
        </Modal>
      )}
      {detail && (
        <Modal
          visible
          width="min(740px,94vw)"
          title={<span className="machine-name">{detail.title}</span>}
          footer={null}
          onCancel={() => show(undefined)}
        >
          <div className="machine-detail">
            {stats && (
              <p>
                CPU {percent(stats.cpuPercent)} · RAM {bytes(stats.memoryBytes)}{" "}
                / {bytes(stats.memoryLimitBytes)}
              </p>
            )}
            {detail.value.logs !== undefined && (
              <>
                <small>
                  {copy(
                    "最近 120 行，已过滤常见凭据。请勿公开原始日志。",
                    "Last 120 lines. Common credential patterns are filtered. Keep logs private."
                  )}
                </small>
                <pre>{detail.value.logs || "—"}</pre>
              </>
            )}
            {diagnosis && (
              <>
                <strong>{diagnosis.title || diagnosis.status}</strong>
                <p>{diagnosis.summary}</p>
                {diagnosis.recommendations.map((item, i) => (
                  <p key={i}>{item}</p>
                ))}
                <Button onClick={onPending}>{t("Needs attention")}</Button>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

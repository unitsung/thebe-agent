import React, { useState } from "react";
import {
  Banner,
  Button,
  Empty,
  IconRefresh,
  Modal,
  Popconfirm,
  Space,
  Tag,
  Typography,
} from "../semi/index.ts";
import { useI18n } from "../i18n/index.ts";
import { type AgentClient } from "../lib/agent-client.ts";
import {
  Feedback,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "../settings/ui.tsx";

interface ContainerListItem {
  id: string;
  name: string;
  image: string;
  state: string;
  health?: string;
  status: string;
}

interface ContainersResponse {
  containers: ContainerListItem[];
  summary: {
    totalContainers: number;
    runningContainers: number;
    pausedContainers: number;
    exitedContainers: number;
  };
  images?: Array<{
    id: string;
    tag: string;
    sizeBytes: number;
    inUse?: boolean;
  }>;
  capabilities: {
    canStartStop: boolean;
    canStats: boolean;
    canImages: boolean;
    canPrune: boolean;
  };
}

interface HomelabOverview {
  configured: {
    proxmox: boolean;
    portainer: boolean;
    beszel: boolean;
    unifi: boolean;
    pihole: boolean;
    adguard: boolean;
  };
  proxmox?: {
    nodes: Array<{
      node: string;
      status: string;
      cpu?: number;
      mem?: number;
      maxmem?: number;
    }>;
    guests: Array<{
      vmid: number;
      name: string;
      type: string;
      node: string;
      status: string;
    }>;
  };
  portainer?: {
    endpointsCount: number;
    runningContainers: number;
    totalContainers: number;
    stacks: Array<{ id: number | string; name: string; status: string }>;
  };
  beszel?: Array<{
    id: string;
    name: string;
    status: string;
    cpuPercent?: number;
    memPercent?: number;
    diskPercent?: number;
    temperatureC?: number;
  }>;
  unifi?: {
    wanStatus: string;
    devicesTotal: number;
    devicesOffline: number;
    devicesUpgradable: number;
    clientsTotal: number;
  };
  pihole?: { service: "pihole"; enabled: boolean; timerSeconds?: number };
  adguard?: { service: "adguard"; enabled: boolean; timerSeconds?: number };
  errors: Record<string, string>;
}

function fmtBytes(n?: number): string {
  if (!n || n <= 0) return "0 B";
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function ContainersOpsPanel({
  client,
}: {
  client: AgentClient;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<ContainersResponse>(() =>
    client.listHomelabContainers()
  );
  const action = useAction();
  const [logsModal, setLogsModal] = useState<{
    name: string;
    logs: string;
  } | null>(null);
  const [statsMap, setStatsMap] = useState<
    Record<string, { cpuPercent?: number; memoryBytes?: number }>
  >({});

  async function power(id: string, op: "start" | "stop" | "restart") {
    await action.run(async () => {
      await client.runHomelabContainerAction(id, op);
      await loader.reload();
      return `${t("容器操作已执行")}: ${op}`;
    });
  }

  async function inspectStats(id: string) {
    await action.run(async () => {
      const res = (await client.getHomelabContainerStats(id)) as {
        stats?: { cpuPercent?: number; memoryBytes?: number };
      };
      if (res.stats) {
        setStatsMap((prev) => ({ ...prev, [id]: res.stats! }));
      }
    });
  }

  async function viewLogs(item: ContainerListItem) {
    await action.run(async () => {
      const res = (await client.getHomelabContainerLogs(item.id, 120)) as {
        logs?: string;
      };
      setLogsModal({ name: item.name, logs: res.logs ?? "" });
    });
  }

  async function prune() {
    await action.run(async () => {
      const res = (await client.pruneHomelabImages(true)) as {
        deletedCount?: number;
        spaceReclaimedBytes?: number;
      };
      await loader.reload();
      return `${t("已清理悬空镜像")}: ${res.deletedCount ?? 0} (${fmtBytes(res.spaceReclaimedBytes)})`;
    });
  }

  return (
    <div>
      <Feedback error={action.error} status={action.status} />
      <Loaded loader={loader} label={t("容器列表")}>
        {(data) => (
          <>
            <Section
              title={`${t("容器总览")} (${data.summary.runningContainers}/${data.summary.totalContainers} ${t("运行中")})`}
              actions={
                <Space>
                  {data.capabilities.canPrune ? (
                    <Popconfirm
                      title={t("确认清理未使用的悬空镜像？")}
                      onConfirm={() => void prune()}
                    >
                      <Button size="small" type="danger" loading={action.busy}>
                        {t("清理悬空镜像")}
                      </Button>
                    </Popconfirm>
                  ) : null}
                  <Button
                    size="small"
                    icon={<IconRefresh />}
                    onClick={() => void loader.reload()}
                  >
                    {t("刷新")}
                  </Button>
                </Space>
              }
            >
              {data.containers.length === 0 ? (
                <Empty description={t("当前主机未检测到运行容器。")} />
              ) : (
                <div style={{ display: "grid", gap: 8 }}>
                  {data.containers.map((c) => {
                    const stats = statsMap[c.id];
                    return (
                      <div
                        key={c.id}
                        style={{
                          padding: 10,
                          borderRadius: 8,
                          border: "1px solid var(--semi-color-border)",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 10,
                          flexWrap: "wrap",
                        }}
                      >
                        <div>
                          <Space wrap>
                            <Typography.Text strong>{c.name}</Typography.Text>
                            <Tag
                              size="small"
                              color={c.state === "running" ? "green" : "amber"}
                            >
                              {c.state}
                            </Tag>
                            {c.health ? (
                              <Tag size="small" color="cyan">
                                {c.health}
                              </Tag>
                            ) : null}
                            {stats ? (
                              <Tag size="small" type="ghost">
                                CPU {stats.cpuPercent ?? "?"}% · RAM{" "}
                                {fmtBytes(stats.memoryBytes)}
                              </Tag>
                            ) : null}
                          </Space>
                          <div style={{ marginTop: 3 }}>
                            <Typography.Text size="small" type="tertiary">
                              {c.image} · {c.status}
                            </Typography.Text>
                          </div>
                        </div>

                        <Space wrap>
                          {data.capabilities.canStats &&
                          c.state === "running" ? (
                            <Button
                              size="small"
                              onClick={() => void inspectStats(c.id)}
                            >
                              {t("资源")}
                            </Button>
                          ) : null}
                          <Button size="small" onClick={() => void viewLogs(c)}>
                            {t("日志")}
                          </Button>
                          {data.capabilities.canStartStop &&
                          c.state !== "running" ? (
                            <Button
                              size="small"
                              type="primary"
                              onClick={() => void power(c.id, "start")}
                            >
                              {t("启动")}
                            </Button>
                          ) : null}
                          {data.capabilities.canStartStop &&
                          c.state === "running" ? (
                            <Popconfirm
                              title={t("确认停止该容器？")}
                              content={c.name}
                              onConfirm={() => void power(c.id, "stop")}
                            >
                              <Button size="small" type="warning">
                                {t("停止")}
                              </Button>
                            </Popconfirm>
                          ) : null}
                          <Popconfirm
                            title={t("确认重启该容器？")}
                            content={c.name}
                            onConfirm={() => void power(c.id, "restart")}
                          >
                            <Button size="small" type="danger">
                              {t("重启")}
                            </Button>
                          </Popconfirm>
                        </Space>
                      </div>
                    );
                  })}
                </div>
              )}
            </Section>
          </>
        )}
      </Loaded>

      <Modal
        title={logsModal ? `${t("容器日志")}: ${logsModal.name}` : ""}
        visible={logsModal !== null}
        onCancel={() => setLogsModal(null)}
        footer={
          <Button type="primary" onClick={() => setLogsModal(null)}>
            {t("关闭")}
          </Button>
        }
        width={780}
      >
        <pre
          style={{
            maxHeight: "60vh",
            overflow: "auto",
            padding: 12,
            borderRadius: 8,
            background: "#0b1120",
            color: "#e2e8f0",
            fontSize: 12,
            margin: 0,
            whiteSpace: "pre-wrap",
          }}
        >
          {logsModal?.logs || t("(无日志输出)")}
        </pre>
      </Modal>
    </div>
  );
}

export function HomelabInfraPanel({
  client,
}: {
  client: AgentClient;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<HomelabOverview>(() => client.getHomelabOverview());
  const action = useAction();

  async function toggleStack(id: number | string, act: "start" | "stop") {
    await action.run(async () => {
      await client.runPortainerStackAction(String(id), act);
      await loader.reload();
      return `${t("Stack 操作完成")}: ${act}`;
    });
  }

  async function pauseDns(service: "pihole" | "adguard", seconds: number) {
    await action.run(async () => {
      await client.pauseHomelabDns(service, seconds);
      await loader.reload();
      return `${service} ${t("已暂停过滤")} ${Math.round(seconds / 60)}m`;
    });
  }

  return (
    <div>
      <Feedback error={action.error} status={action.status} />
      <Loaded loader={loader} label={t("基础设施")}>
        {(data) => {
          const anyConfigured = Object.values(data.configured).some(Boolean);
          return (
            <>
              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  marginBottom: 8,
                }}
              >
                <Button
                  size="small"
                  icon={<IconRefresh />}
                  onClick={() => void loader.reload()}
                >
                  {t("刷新全部")}
                </Button>
              </div>
              {Object.entries(data.errors).map(([k, err]) => (
                <Banner
                  key={k}
                  type="warning"
                  style={{ marginBottom: 8 }}
                  description={`${k}: ${err}`}
                />
              ))}
              {!anyConfigured ? (
                <Empty
                  title={t("尚未配置基础设施服务")}
                  description={t(
                    "请在「设置 -> 服务集成」填写 Proxmox VE、Portainer、Beszel、UniFi、Pi-hole 或 AdGuard Home 地址。"
                  )}
                />
              ) : null}

              {data.proxmox ? (
                <Section title="Proxmox VE">
                  <Space wrap style={{ marginBottom: 8 }}>
                    {data.proxmox.nodes.map((n) => (
                      <Tag
                        key={n.node}
                        color={n.status === "online" ? "green" : "amber"}
                      >
                        {n.node}: {n.status}
                        {typeof n.cpu === "number"
                          ? ` (CPU ${(n.cpu * 100).toFixed(0)}%)`
                          : ""}
                      </Tag>
                    ))}
                  </Space>
                  <div style={{ display: "grid", gap: 6 }}>
                    {data.proxmox.guests.map((g) => (
                      <div
                        key={`${g.type}-${g.vmid}`}
                        style={{
                          padding: "6px 10px",
                          borderRadius: 6,
                          border: "1px solid var(--semi-color-border)",
                          display: "flex",
                          justifyContent: "space-between",
                        }}
                      >
                        <Space>
                          <Tag size="small">{g.type.toUpperCase()}</Tag>
                          <Typography.Text strong>
                            {g.name} ({g.vmid})
                          </Typography.Text>
                          <Typography.Text size="small" type="tertiary">
                            @{g.node}
                          </Typography.Text>
                        </Space>
                        <Tag
                          size="small"
                          color={g.status === "running" ? "green" : "grey"}
                        >
                          {g.status}
                        </Tag>
                      </div>
                    ))}
                  </div>
                </Section>
              ) : null}

              {data.portainer ? (
                <Section
                  title={`Portainer (${data.portainer.runningContainers}/${data.portainer.totalContainers} ${t("容器")})`}
                >
                  <div style={{ display: "grid", gap: 6 }}>
                    {data.portainer.stacks.map((s) => (
                      <div
                        key={String(s.id)}
                        style={{
                          padding: "6px 10px",
                          borderRadius: 6,
                          border: "1px solid var(--semi-color-border)",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                        }}
                      >
                        <Space>
                          <Typography.Text strong>{s.name}</Typography.Text>
                          <Tag
                            size="small"
                            color={s.status === "active" ? "green" : "amber"}
                          >
                            {s.status}
                          </Tag>
                        </Space>
                        <Space>
                          <Button
                            size="small"
                            onClick={() => void toggleStack(s.id, "start")}
                          >
                            {t("启动")}
                          </Button>
                          <Button
                            size="small"
                            type="warning"
                            onClick={() => void toggleStack(s.id, "stop")}
                          >
                            {t("停止")}
                          </Button>
                        </Space>
                      </div>
                    ))}
                  </div>
                </Section>
              ) : null}

              {data.beszel ? (
                <Section title="Beszel">
                  <div style={{ display: "grid", gap: 6 }}>
                    {data.beszel.map((sys) => (
                      <div
                        key={sys.id}
                        style={{
                          padding: "6px 10px",
                          borderRadius: 6,
                          border: "1px solid var(--semi-color-border)",
                          display: "flex",
                          justifyContent: "space-between",
                          flexWrap: "wrap",
                          gap: 8,
                        }}
                      >
                        <Space>
                          <Typography.Text strong>{sys.name}</Typography.Text>
                          <Tag
                            size="small"
                            color={sys.status === "up" ? "green" : "amber"}
                          >
                            {sys.status}
                          </Tag>
                        </Space>
                        <Space wrap>
                          <Tag size="small">CPU {sys.cpuPercent ?? "?"}%</Tag>
                          <Tag size="small">MEM {sys.memPercent ?? "?"}%</Tag>
                          <Tag size="small">DISK {sys.diskPercent ?? "?"}%</Tag>
                          {typeof sys.temperatureC === "number" ? (
                            <Tag size="small">{sys.temperatureC}°C</Tag>
                          ) : null}
                        </Space>
                      </div>
                    ))}
                  </div>
                </Section>
              ) : null}

              {data.unifi ? (
                <Section title="UniFi Network">
                  <Space wrap>
                    <Tag
                      color={data.unifi.wanStatus === "ok" ? "green" : "amber"}
                    >
                      WAN: {data.unifi.wanStatus}
                    </Tag>
                    <Tag>
                      {t("设备")}: {data.unifi.devicesTotal} ({t("离线")}{" "}
                      {data.unifi.devicesOffline})
                    </Tag>
                    <Tag>
                      {t("可升级")}: {data.unifi.devicesUpgradable}
                    </Tag>
                    <Tag>
                      {t("客户端")}: {data.unifi.clientsTotal}
                    </Tag>
                  </Space>
                </Section>
              ) : null}

              {data.pihole || data.adguard ? (
                <Section title={t("DNS 拦截控制")}>
                  <Space vertical align="start" spacing={8}>
                    {data.pihole ? (
                      <Space wrap>
                        <Tag color={data.pihole.enabled ? "green" : "amber"}>
                          Pi-hole:{" "}
                          {data.pihole.enabled ? t("过滤中") : t("已暂停")}
                        </Tag>
                        <Button
                          size="small"
                          onClick={() => void pauseDns("pihole", 300)}
                        >
                          {t("暂停 5 分钟")}
                        </Button>
                        <Button
                          size="small"
                          onClick={() => void pauseDns("pihole", 1800)}
                        >
                          {t("暂停 30 分钟")}
                        </Button>
                      </Space>
                    ) : null}
                    {data.adguard ? (
                      <Space wrap>
                        <Tag color={data.adguard.enabled ? "green" : "amber"}>
                          AdGuard Home:{" "}
                          {data.adguard.enabled ? t("保护中") : t("已暂停")}
                        </Tag>
                        <Button
                          size="small"
                          onClick={() => void pauseDns("adguard", 300)}
                        >
                          {t("暂停 5 分钟")}
                        </Button>
                        <Button
                          size="small"
                          onClick={() => void pauseDns("adguard", 1800)}
                        >
                          {t("暂停 30 分钟")}
                        </Button>
                      </Space>
                    ) : null}
                  </Space>
                </Section>
              ) : null}
            </>
          );
        }}
      </Loaded>
    </div>
  );
}

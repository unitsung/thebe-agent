import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  siAdguard,
  siAudiobookshelf,
  siDocker,
  siEmby,
  siGrafana,
  siHomeassistant,
  siImmich,
  siJellyfin,
  siNextcloud,
  siPaperlessngx,
  siPihole,
  siPlex,
  siPortainer,
  siQbittorrent,
  siRadarr,
  siSearxng,
  siSonarr,
  siUptimekuma,
  type SimpleIcon,
} from "simple-icons";
import {
  Banner,
  Button,
  Collapse,
  Empty,
  IconActivity,
  IconBoxes,
  IconCloud,
  IconContainer,
  IconDatabase,
  IconGlobe,
  IconHardDrive,
  IconPackage,
  IconRefresh,
  IconRouter,
  IconServer,
  Input,
  Modal,
  Popconfirm,
  Radio,
  RadioGroup,
  Select,
  Space,
  Spin,
  Switch,
  TabPane,
  Tabs,
  Tag,
  TextArea,
  Tooltip,
  Typography,
} from "../semi/index.ts";
import { HomelabInfraPanel } from "./HomelabPanels.tsx";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import { formatTimestamp } from "../settings/model.ts";
import {
  Feedback,
  Field,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "../settings/ui.tsx";
import { confirmDialog } from "../semi/confirm.tsx";
import "../styles/machine-services.css";
import { connectionError, type AgentClient } from "../lib/agent-client.ts";

type TagColorValue = React.ComponentProps<typeof Tag>["color"];

interface MachineCheckContainer {
  id: string;
  name?: string;
  state?: string;
  health?: string;
}

interface MachineCheck {
  status?: string;
  checkedAt?: string;
  containers?: MachineCheckContainer[];
  entryCount?: number;
  capabilities?: string[];
  operationCount?: number;
}

interface MachineService {
  id: string;
  machine?: string | null;
  kind?: string;
  via?: string;
  source?: string;
  integrationId?: string;
  disabled?: boolean;
  canCheck?: boolean;
  restartRequired?: boolean;
  check?: MachineCheck;
}

interface StorageBackend {
  id: string;
  type?: string;
  baseUrl?: string;
  url?: string;
  roots?: string[];
  username?: string;
  hasPassword?: boolean;
  hasToken?: boolean;
}

interface StorageSettings {
  backends: StorageBackend[];
  source?: string;
  issues?: unknown[];
  revision: string;
}

interface StorageDraft {
  id: string;
  type: string;
  address: string;
  roots: string;
  username: string;
  password: string;
  token: string;
}

interface CapabilityInfo {
  id: string;
  name?: string;
  description?: string;
  category?: string;
  permission?: string;
  effect?: string;
  risk?: string;
  approval?: string;
  service?: string;
  source?: string;
  inputSchema?: {
    type?: string;
    properties?: Record<
      string,
      {
        type?: string;
        description?: string;
        enum?: Array<string | number>;
        default?: unknown;
      }
    >;
    required?: string[];
  };
  background?: boolean;
  execution?: string;
  outputKind?: string;
  destructive?: boolean;
}

interface CapabilityRunInfo {
  runId: string;
  capabilityId: string;
  status: string;
  artifactId?: string;
  createdAt: string;
  updatedAt?: string;
  finishedAt?: string;
  recovery?: string;
  result?: unknown;
  error?: string;
}

const CAPABILITY_RUN_STATUS_META: Record<
  string,
  { label: string; color: TagColorValue }
> = {
  queued: { label: "排队中", color: "grey" },
  running: { label: "运行中", color: "blue" },
  succeeded: { label: "已完成", color: "green" },
  failed: { label: "失败", color: "red" },
  interrupted: { label: "已中断", color: "amber" },
};

interface DiagnosisObservation {
  id: string;
  kind?: string;
  fact?: string;
  severity?: string;
}

interface DiagnosisResult {
  runId?: string;
  status?: string;
  error?: string;
  resource?: Record<string, unknown>;
  diagnosis?: {
    code?: string;
    title?: string;
    summary?: string;
    confidence?: string;
  };
  observations?: DiagnosisObservation[];
  recommendations?: Array<{
    id: string;
    title?: string;
    detail?: string;
    kind?: string;
    requiresApproval?: boolean;
    actionId?: string;
  }>;
}

type DiagnosisState = {
  container: MachineCheckContainer;
  busy: boolean;
  result?: DiagnosisResult;
  error?: string;
};

/** Map a container service's transport to the provider name a resource ref uses. */
const DIAGNOSIS_PROVIDERS: Record<string, string> = {
  arcane: "arcane",
  docker_proxy: "docker",
};

const SEVERITY_COLORS: Record<string, TagColorValue> = {
  error: "red",
  warning: "amber",
  info: "grey",
};

const SOURCES: Record<string, string> = {
  env: "环境变量",
  config: "Core 配置",
  unknown: "来源未知",
};
const KINDS: Record<string, string> = {
  containers: "容器",
  mcp: "MCP",
  openapi: "OpenAPI",
  storage: "存储",
};
const CONNECTIONS: Record<string, string> = {
  arcane: "Arcane",
  docker_proxy: "Docker 代理",
  stdio: "本机进程",
  http: "HTTP",
  openapi: "OpenAPI",
  local: "本机目录",
  openlist: "OpenList",
  webdav: "WebDAV",
};
const STATUSES: Record<string, readonly [string, TagColorValue]> = {
  unchecked: ["未检查", "grey"],
  disabled: ["已停用", "grey"],
  online: ["可用", "green"],
  unauthorized: ["凭据被拒绝", "red"],
  offline: ["服务离线", "orange"],
  error: ["检查失败", "red"],
  no_schema: ["未找到 API 文档", "amber"],
};

export function Machines({
  client,
  bodyProps,
  onOpenMcp,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
  onOpenMcp?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<{ services?: MachineService[] }>(() =>
    client.listMachineServices()
  );
  const capabilities = useLoader<{ capabilities?: CapabilityInfo[] }>(() =>
    client.listCapabilities()
  );
  const capabilityRuns = useLoader<{ runs?: CapabilityRunInfo[] }>(() =>
    client.listCapabilityRuns()
  );
  const action = useAction();
  const [assigning, setAssigning] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [checking, setChecking] = useState("");
  const [storageId, setStorageId] = useState<string | null | undefined>(null);
  const [capabilityFilter, setCapabilityFilter] = useState("");
  const [invoking, setInvoking] = useState<CapabilityInfo | null>(null);
  const [diagnosis, setDiagnosis] = useState<DiagnosisState | null>(null);
  const visibleCapabilities = useMemo(() => {
    const needle = capabilityFilter.trim().toLowerCase();
    return (capabilities.data?.capabilities ?? []).filter((capability) => {
      if (!needle) return true;
      return [
        capability.id,
        capability.name,
        capability.description,
        capability.category,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle));
    });
  }, [capabilities.data, capabilityFilter]);
  const groups = new Map<string | null | undefined, MachineService[]>();
  for (const service of loader.data?.services ?? []) {
    const group = groups.get(service.machine) ?? [];
    group.push(service);
    groups.set(service.machine, group);
  }
  const groupNames = [...groups.keys()].sort((left, right) =>
    left === null
      ? 1
      : right === null
        ? -1
        : String(left).localeCompare(String(right))
  );

  async function check(service: MachineService) {
    setChecking(service.id);
    try {
      const result = await action.run(() =>
        client.checkMachineService(service.id)
      );
      if (result.ok) await loader.reload();
    } finally {
      setChecking("");
    }
  }

  async function assign() {
    const result = await action.run(
      () => client.assignMachineService(assigning!.id, assigning!.name),
      t("已保存机器名称")
    );
    if (result.ok) {
      setAssigning(null);
      await loader.reload();
    }
  }

  async function toggleMcp(service: MachineService) {
    const result = await action.run(
      () =>
        client.setMcpServerEnabled(
          service.integrationId!,
          Boolean(service.disabled)
        ),
      service.disabled ? t("已启用 MCP") : t("已停用 MCP")
    );
    if (result.ok) await loader.reload();
  }

  async function diagnose(
    service: MachineService,
    container: MachineCheckContainer
  ) {
    setDiagnosis({ container, busy: true });
    try {
      const result = await client.diagnoseContainer(container.id, {
        name: container.name,
        provider: DIAGNOSIS_PROVIDERS[service.via ?? ""] ?? "unknown",
      });
      setDiagnosis({
        container,
        busy: false,
        result: result as DiagnosisResult,
      });
    } catch (failure) {
      setDiagnosis({
        container,
        busy: false,
        error: connectionError(failure),
      });
    }
  }

  return (
    <SemiSurface
      bodyProps={bodyProps}
      className="panel-scroll machine-services"
    >
      <div className="panel-heading">
        <Typography.Title heading={4} component="h2" style={{ margin: 0 }}>
          {t("机器与服务")}
        </Typography.Title>
        <Space wrap>
          <Button onClick={() => setStorageId("")}>{t("添加存储")}</Button>
          {onOpenMcp ? (
            <Button onClick={onOpenMcp}>{t("管理 MCP")}</Button>
          ) : null}
          <Button
            icon={<IconRefresh />}
            loading={loader.status === "loading"}
            onClick={() => void loader.reload()}
          >
            {t("刷新列表")}
          </Button>
        </Space>
      </div>
      <Feedback error={action.error} message={action.message} />
      <Tabs type="line" defaultActiveKey="services">
        <TabPane tab={t("服务与能力")} itemKey="services">
          <Loaded loader={loader} label={t("机器与服务")}>
            {() =>
              groupNames.length ? (
                groupNames.map((name) => (
                  <Section
                    key={name === null ? "unassigned" : `machine:${name}`}
                    title={name ?? t("未分组的服务")}
                  >
                    {(groups.get(name) ?? []).map((service) => (
                      <ServiceRow
                        key={service.id}
                        service={service}
                        busy={action.busy}
                        checking={checking === service.id}
                        onCheck={() => void check(service)}
                        onAssign={() =>
                          setAssigning({
                            id: service.id,
                            name: service.machine ?? "",
                          })
                        }
                        onToggleMcp={() => void toggleMcp(service)}
                        onEditStorage={() =>
                          setStorageId(service.integrationId)
                        }
                        onDiagnose={(container) =>
                          void diagnose(service, container)
                        }
                      />
                    ))}
                  </Section>
                ))
              ) : (
                <Empty
                  description={t(
                    "Core 还没有配置容器、MCP、OpenAPI 或存储连接。"
                  )}
                />
              )
            }
          </Loaded>
          <Section
            title={t("可用能力（{count}）", {
              count: capabilities.data?.capabilities?.length ?? 0,
            })}
          >
            <Loaded loader={capabilities} label={t("可用能力")}>
              {() => (
                <>
                  <Input
                    value={capabilityFilter}
                    placeholder={t("搜索能力")}
                    onChange={setCapabilityFilter}
                  />
                  {visibleCapabilities.length ? (
                    <ul className="capability-list">
                      {visibleCapabilities.map((capability) => {
                        const approvalBlocked =
                          capability.approval === "required" ||
                          capability.id === "container_restart";
                        return (
                          <li key={capability.id}>
                            <div className="capability-head">
                              <Typography.Text strong>
                                {capability.name || capability.id}
                              </Typography.Text>
                              <Space wrap>
                                {capability.category ? (
                                  <Tag type="light">{capability.category}</Tag>
                                ) : null}
                                {capability.permission ? (
                                  <Tag type="light" color="blue">
                                    {capability.permission}
                                  </Tag>
                                ) : null}
                                {capability.approval === "required" ? (
                                  <Tag type="light" color="amber">
                                    {t("需要审批")}
                                  </Tag>
                                ) : null}
                                {capability.effect === "write" ? (
                                  <Tag type="light" color="red">
                                    {t("写操作")}
                                  </Tag>
                                ) : null}
                                {approvalBlocked ? (
                                  <Tooltip
                                    content={t(
                                      "此高风险能力受审批门控保护，请在对话中触发或在活动审批队列中确认执行。"
                                    )}
                                  >
                                    <Button size="small" disabled>
                                      {t("需审批")}
                                    </Button>
                                  </Tooltip>
                                ) : (
                                  <Button
                                    size="small"
                                    onClick={() => setInvoking(capability)}
                                  >
                                    {t("调用")}
                                  </Button>
                                )}
                              </Space>
                            </div>
                            {capability.description ? (
                              <Typography.Text type="tertiary" size="small">
                                {capability.description}
                              </Typography.Text>
                            ) : null}
                            <code className="capability-id">
                              {capability.id}
                            </code>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <Empty description={t("没有匹配的能力。")} />
                  )}
                </>
              )}
            </Loaded>
          </Section>
          <Section
            title={t("能力运行记录（{count}）", {
              count: capabilityRuns.data?.runs?.length ?? 0,
            })}
            actions={
              <Button
                size="small"
                icon={<IconRefresh />}
                loading={capabilityRuns.status === "loading"}
                onClick={() => void capabilityRuns.reload()}
              >
                {t("刷新")}
              </Button>
            }
          >
            <Loaded loader={capabilityRuns} label={t("能力运行记录")}>
              {(data) => {
                const runs = data.runs ?? [];
                if (runs.length === 0) {
                  return <Empty description={t("暂无能力运行记录。")} />;
                }
                return (
                  <Collapse>
                    {runs.slice(0, 30).map((run) => {
                      const statusMeta = CAPABILITY_RUN_STATUS_META[
                        run.status
                      ] ?? {
                        label: run.status,
                        color: "grey" as TagColorValue,
                      };
                      return (
                        <Collapse.Panel
                          key={run.runId}
                          itemKey={run.runId}
                          header={
                            <Space wrap>
                              <code>{run.capabilityId}</code>
                              <Tag color={statusMeta.color} type="light">
                                {t(statusMeta.label)}
                              </Tag>
                              <Typography.Text type="tertiary" size="small">
                                {formatTimestamp(run.createdAt)}
                              </Typography.Text>
                            </Space>
                          }
                        >
                          <div className="st-stack">
                            <div className="st-item-title">
                              <Typography.Text type="tertiary" size="small">
                                {t("运行 ID：")}
                                <code>{run.runId}</code>
                              </Typography.Text>
                              {run.artifactId ? (
                                <Tag type="light">
                                  {t("产物：{id}", { id: run.artifactId })}
                                </Tag>
                              ) : null}
                            </div>
                            {run.error ? (
                              <Banner
                                fullMode={false}
                                bordered
                                closeIcon={null}
                                type="danger"
                                description={run.error}
                              />
                            ) : null}
                            {run.result !== undefined ? (
                              <pre className="st-block">
                                {typeof run.result === "string"
                                  ? run.result
                                  : JSON.stringify(run.result, null, 2)}
                              </pre>
                            ) : null}
                          </div>
                        </Collapse.Panel>
                      );
                    })}
                  </Collapse>
                );
              }}
            </Loaded>
          </Section>
        </TabPane>
        <TabPane tab={t("容器运维")} itemKey="containers">
          <ContainersPanel client={client} />
        </TabPane>
        <TabPane
          tab={t("基础设施 (PVE / Portainer / Beszel / UniFi / DNS)")}
          itemKey="infra"
        >
          <HomelabInfraPanel client={client} />
        </TabPane>
      </Tabs>
      {assigning ? (
        <Modal
          visible
          title={t("设置机器名称")}
          okText={t("保存")}
          cancelText={t("取消")}
          confirmLoading={action.busy}
          onOk={() => void assign()}
          onCancel={() => setAssigning(null)}
        >
          <Field
            label={t("机器名称")}
            hint={t("同一台机器上的服务可使用相同名称。留空取消分组。")}
          >
            <Input
              maxLength={80}
              value={assigning.name}
              onChange={(name) => setAssigning({ ...assigning, name })}
            />
          </Field>
          <Feedback error={action.error} />
        </Modal>
      ) : null}
      {storageId !== null ? (
        <StorageEditor
          client={client}
          id={storageId}
          onClose={() => setStorageId(null)}
          onSaved={async () => {
            setStorageId(null);
            await loader.reload();
          }}
        />
      ) : null}
      {diagnosis ? (
        <DiagnosisModal
          client={client}
          state={diagnosis}
          onClose={() => setDiagnosis(null)}
        />
      ) : null}
      {invoking ? (
        <CapabilityInvokeModal
          client={client}
          capability={invoking}
          onClose={() => setInvoking(null)}
          onInvoked={() => void capabilityRuns.reload()}
        />
      ) : null}
    </SemiSurface>
  );
}

function CapabilityInvokeModal({
  client,
  capability,
  onClose,
  onInvoked,
}: {
  client: AgentClient;
  capability: CapabilityInfo;
  onClose: () => void;
  onInvoked: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const properties = capability.inputSchema?.properties ?? {};
  const propKeys = Object.keys(properties);
  const required = new Set(capability.inputSchema?.required ?? []);

  const [values, setValues] = useState<Record<string, unknown>>(() => {
    const initial: Record<string, unknown> = {};
    for (const key of propKeys) {
      if (properties[key]?.default !== undefined) {
        initial[key] = properties[key]!.default;
      }
    }
    return initial;
  });
  const [rawMode, setRawMode] = useState(propKeys.length === 0);
  const [rawJson, setRawJson] = useState("{}");
  const [mode, setMode] = useState<"direct" | "background">("direct");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<unknown>(null);

  async function submit() {
    setError("");
    let args: Record<string, unknown> = {};
    if (rawMode) {
      try {
        const parsed = rawJson.trim() ? JSON.parse(rawJson) : {};
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          setError(t("JSON 参数必须是对象。"));
          return;
        }
        args = parsed as Record<string, unknown>;
      } catch {
        setError(t("参数 JSON 格式无效。"));
        return;
      }
    } else {
      for (const key of propKeys) {
        const schema = properties[key];
        const val = values[key];
        if (val === undefined || val === "") {
          if (required.has(key)) {
            setError(t("请填写必填参数 {name}", { name: key }));
            return;
          }
          continue;
        }
        if (schema?.type === "number" || schema?.type === "integer") {
          const num = Number(val);
          if (!Number.isFinite(num)) {
            setError(t("参数 {name} 必须是数字", { name: key }));
            return;
          }
          args[key] = schema.type === "integer" ? Math.trunc(num) : num;
        } else if (schema?.type === "object" || schema?.type === "array") {
          if (typeof val === "string") {
            try {
              args[key] = JSON.parse(val);
            } catch {
              setError(t("参数 {name} 需要有效的 JSON", { name: key }));
              return;
            }
          } else {
            args[key] = val;
          }
        } else {
          args[key] = val;
        }
      }
    }

    setBusy(true);
    try {
      const response = await client.invokeCapability(capability.id, {
        arguments: args,
        ...(capability.background ? { mode } : {}),
      });
      setResult(response);
      onInvoked();
    } catch (failure) {
      setError(connectionError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      visible
      title={t("调用能力：{name}", { name: capability.name || capability.id })}
      okText={t("执行")}
      cancelText={t("关闭")}
      confirmLoading={busy}
      onCancel={onClose}
      onOk={() => void submit()}
    >
      <div className="st-form">
        {capability.description ? (
          <Typography.Text type="tertiary" size="small">
            {capability.description}
          </Typography.Text>
        ) : null}

        {capability.background ? (
          <Field label={t("执行模式")}>
            <RadioGroup
              type="button"
              value={mode}
              onChange={(e) =>
                setMode(e.target.value as "direct" | "background")
              }
            >
              <Radio value="direct">{t("直接返回")}</Radio>
              <Radio value="background">{t("后台运行")}</Radio>
            </RadioGroup>
          </Field>
        ) : null}

        {propKeys.length > 0 ? (
          <div className="st-switch-row">
            <Typography.Text size="small">
              {t("原始 JSON 参数")}
            </Typography.Text>
            <Switch
              checked={rawMode}
              onChange={(checked) => {
                if (checked) {
                  setRawJson(JSON.stringify(values, null, 2));
                }
                setRawMode(checked);
              }}
            />
          </div>
        ) : null}

        {rawMode ? (
          <Field label={t("参数 JSON")}>
            <TextArea
              autosize={{ minRows: 4, maxRows: 10 }}
              value={rawJson}
              onChange={setRawJson}
            />
          </Field>
        ) : (
          propKeys.map((key) => {
            const schema = properties[key]!;
            const isRequired = required.has(key);
            if (schema.type === "boolean") {
              return (
                <div key={key} className="st-switch-row">
                  <div className="st-switch-copy">
                    <Typography.Text strong>{key}</Typography.Text>
                    {schema.description ? (
                      <Typography.Text type="tertiary" size="small">
                        {schema.description}
                      </Typography.Text>
                    ) : null}
                  </div>
                  <Switch
                    checked={Boolean(values[key])}
                    onChange={(next) =>
                      setValues((prev) => ({ ...prev, [key]: next }))
                    }
                  />
                </div>
              );
            }
            if (Array.isArray(schema.enum) && schema.enum.length > 0) {
              return (
                <Field
                  key={key}
                  label={key}
                  required={isRequired}
                  hint={schema.description}
                >
                  <Select
                    style={{ width: "100%" }}
                    value={values[key] as string | number | undefined}
                    optionList={schema.enum.map((opt) => ({
                      value: opt,
                      label: String(opt),
                    }))}
                    onChange={(next) =>
                      setValues((prev) => ({ ...prev, [key]: next }))
                    }
                  />
                </Field>
              );
            }
            return (
              <Field
                key={key}
                label={key}
                required={isRequired}
                hint={schema.description}
              >
                <Input
                  value={values[key] === undefined ? "" : String(values[key])}
                  inputMode={
                    schema.type === "number" || schema.type === "integer"
                      ? "numeric"
                      : undefined
                  }
                  onChange={(next) =>
                    setValues((prev) => ({ ...prev, [key]: next }))
                  }
                />
              </Field>
            );
          })
        )}

        <Feedback error={error} />

        {result !== null ? (
          <div className="st-stack">
            <Typography.Text strong>{t("调用结果")}</Typography.Text>
            <pre className="st-block">
              {typeof result === "string"
                ? result
                : JSON.stringify(result, null, 2)}
            </pre>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

function DiagnosisModal({
  client,
  state,
  onClose,
}: {
  client: AgentClient;
  state: DiagnosisState;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const result = state.result;
  const findings = result?.diagnosis;
  const observations = result?.observations ?? [];
  const recommendations = result?.recommendations ?? [];
  const [acting, setActing] = useState("");
  const [actionNote, setActionNote] = useState("");
  const [actionError, setActionError] = useState("");
  const mountedNote = useRef(true);
  useEffect(
    () => () => {
      mountedNote.current = false;
    },
    []
  );

  async function runRecommendation(recommendation: {
    id: string;
    title?: string;
    actionId?: string;
  }) {
    if (!recommendation.actionId) return;
    const name = state.container.name ?? state.container.id;
    const confirmed = await confirmDialog({
      title: t("重启 {name}？", { name }),
      content: t("重启会短暂中断这个容器的服务。确认后 Thebe 立即执行。"),
      okText: t("确认重启"),
      cancelText: t("取消"),
    });
    if (!confirmed) return;
    setActing(recommendation.id);
    setActionError("");
    setActionNote("");
    try {
      const receipt = await client.runApprovedAction({
        actionId: recommendation.actionId,
        resource: result?.resource,
        diagnosisRunId: result?.runId,
        idempotencyKey: `web-${crypto.getRandomValues(new Uint32Array(4)).join("-")}`,
      });
      if (!mountedNote.current) return;
      const status =
        (receipt as { action?: { status?: string } } | undefined)?.action
          ?.status ?? "";
      setActionNote(
        status === "completed" || status === "ok"
          ? t("已重启 {name}。", { name })
          : t("已提交，状态：{status}", { status: status || t("未知") })
      );
    } catch (failure) {
      if (!mountedNote.current) return;
      setActionError(connectionError(failure));
    } finally {
      if (mountedNote.current) setActing("");
    }
  }
  return (
    <Modal
      visible
      footer={null}
      width={640}
      title={`${t("容器诊断")} · ${state.container.name ?? state.container.id}`}
      onCancel={onClose}
    >
      {state.busy ? (
        <Space align="center">
          <Spin />
          <Typography.Text type="tertiary">
            {t("正在收集容器状态与日志…")}
          </Typography.Text>
        </Space>
      ) : null}
      {state.error ? (
        <Typography.Text type="danger">{state.error}</Typography.Text>
      ) : null}
      {result ? (
        <div className="st-stack">
          {result.status === "completed" || findings ? (
            <>
              <Space wrap>
                <Tag
                  type="light"
                  color={
                    result.status === "completed"
                      ? "green"
                      : result.status === "insufficient_data"
                        ? "amber"
                        : "red"
                  }
                >
                  {result.status ?? t("状态未知")}
                </Tag>
                {findings?.confidence ? (
                  <Tag type="light">
                    {t("置信度")} {findings.confidence}
                  </Tag>
                ) : null}
              </Space>
              {findings?.title ? (
                <Typography.Title heading={6} component="h3">
                  {findings.title}
                </Typography.Title>
              ) : null}
              {findings?.summary ? <p>{findings.summary}</p> : null}
            </>
          ) : null}
          {result.error ? (
            <Typography.Text type="danger">{result.error}</Typography.Text>
          ) : null}
          <div>
            <Typography.Text strong>
              {t("观察（{count}）", { count: observations.length })}
            </Typography.Text>
            {observations.length ? (
              <ul className="worker-log">
                {observations.map((observation) => (
                  <li key={observation.id}>
                    <Tag
                      type="light"
                      color={
                        SEVERITY_COLORS[observation.severity ?? ""] ?? "grey"
                      }
                    >
                      {observation.kind ?? observation.severity ?? "info"}
                    </Tag>{" "}
                    {observation.fact}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{t("暂无观察。")}</p>
            )}
          </div>
          <div>
            {actionNote ? (
              <Banner type="success" description={actionNote} />
            ) : null}
            {actionError ? (
              <Typography.Text type="danger">{actionError}</Typography.Text>
            ) : null}
            <Typography.Text strong>
              {t("建议（{count}）", { count: recommendations.length })}
            </Typography.Text>
            {recommendations.length ? (
              <ul className="worker-log">
                {recommendations.map((recommendation) => (
                  <li key={recommendation.id}>
                    {recommendation.title}
                    {recommendation.requiresApproval ? (
                      <>
                        {" "}
                        <Tag type="light" color="amber">
                          {t("需要审批")}
                        </Tag>
                      </>
                    ) : null}
                    {recommendation.actionId ? (
                      <div>
                        <Button
                          size="small"
                          type="danger"
                          theme="borderless"
                          loading={acting === recommendation.id}
                          disabled={Boolean(acting)}
                          onClick={() => void runRecommendation(recommendation)}
                        >
                          {t("执行建议")}
                        </Button>
                      </div>
                    ) : null}
                    {recommendation.detail ? (
                      <div>
                        <Typography.Text type="tertiary" size="small">
                          {recommendation.detail}
                        </Typography.Text>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{t("暂无建议。")}</p>
            )}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

/* Container operations ----------------------------------------------------- */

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
  capabilities: {
    canStartStop: boolean;
    canStats: boolean;
    canImages: boolean;
    canPrune: boolean;
  };
}

type ContainerGlyph = typeof IconContainer;

/** Real brand marks for services simple-icons covers. */
const CONTAINER_BRANDS: ReadonlyArray<{
  icon: SimpleIcon;
  matches: readonly string[];
}> = [
  { icon: siPortainer, matches: ["portainer"] },
  { icon: siQbittorrent, matches: ["qbit"] },
  { icon: siRadarr, matches: ["radarr"] },
  { icon: siSonarr, matches: ["sonarr"] },
  { icon: siJellyfin, matches: ["jellyfin"] },
  { icon: siPlex, matches: ["plex"] },
  { icon: siEmby, matches: ["emby"] },
  { icon: siImmich, matches: ["immich"] },
  { icon: siNextcloud, matches: ["nextcloud"] },
  { icon: siPaperlessngx, matches: ["paperless"] },
  { icon: siAudiobookshelf, matches: ["audiobookshelf"] },
  { icon: siSearxng, matches: ["searxng"] },
  { icon: siAdguard, matches: ["adguard"] },
  { icon: siPihole, matches: ["pihole"] },
  { icon: siUptimekuma, matches: ["uptime"] },
  { icon: siGrafana, matches: ["grafana"] },
  { icon: siHomeassistant, matches: ["home-assistant", "homeassistant"] },
  { icon: siDocker, matches: ["docker"] },
];

/** Known homelab services without a simple-icons mark keep a themed glyph. */
const CONTAINER_GLYPH_HINTS: ReadonlyArray<{
  glyph: ContainerGlyph;
  matches: readonly string[];
}> = [
  { glyph: IconContainer, matches: ["arcane"] },
  { glyph: IconCloud, matches: ["aria2", "ariang", "jdownloader"] },
  { glyph: IconPackage, matches: ["autobangumi"] },
  { glyph: IconBoxes, matches: ["bazarr"] },
  { glyph: IconActivity, matches: ["beszel"] },
  { glyph: IconDatabase, matches: ["navidrome"] },
  { glyph: IconGlobe, matches: ["prowlarr"] },
];

const CONTAINER_GLYPHS: ContainerGlyph[] = [
  IconBoxes,
  IconServer,
  IconContainer,
  IconGlobe,
  IconActivity,
  IconDatabase,
  IconCloud,
  IconHardDrive,
  IconRouter,
  IconPackage,
];

const CONTAINER_ACCENTS = [
  "37 99 235",
  "13 148 136",
  "124 58 237",
  "219 39 119",
  "234 88 12",
  "8 145 178",
  "5 150 105",
  "147 51 234",
  "217 119 6",
  "2 132 199",
] as const;

type ContainerTone = "running" | "paused" | "stopped" | "dead";

function hashString(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

function readableOn(hex: string): string {
  const channel = (offset: number) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return luminance > 0.5 ? "#1b2233" : "#ffffff";
}

function containerTone(state: string): ContainerTone {
  switch (state.toLowerCase()) {
    case "running":
      return "running";
    case "paused":
    case "restarting":
      return "paused";
    case "dead":
      return "dead";
    default:
      return "stopped";
  }
}

function containerTagColor(tone: ContainerTone): TagColorValue {
  switch (tone) {
    case "running":
      return "green";
    case "paused":
      return "amber";
    case "dead":
      return "red";
    default:
      return "grey";
  }
}

function healthTone(health: string): "healthy" | "unhealthy" | "transitional" {
  const value = health.toLowerCase();
  if (value === "healthy") return "healthy";
  if (value === "unhealthy") return "unhealthy";
  return "transitional";
}

function fmtBytes(n?: number): string {
  if (!n || n <= 0) return "0 B";
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function ContainerIcon({
  item,
}: {
  item: ContainerListItem;
}): React.JSX.Element {
  const haystack = `${item.name} ${item.image}`.toLowerCase();
  const brand = CONTAINER_BRANDS.find((entry) =>
    entry.matches.some((match) => haystack.includes(match))
  )?.icon;
  if (brand) {
    const background = `#${brand.hex}`;
    return (
      <span
        className="ms-card-icon"
        style={{ background, color: readableOn(background) }}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
          <path d={brand.path} />
        </svg>
      </span>
    );
  }
  const hash = hashString(item.name || item.id);
  const hint = CONTAINER_GLYPH_HINTS.find((entry) =>
    entry.matches.some((match) => haystack.includes(match))
  )?.glyph;
  const Glyph = hint ?? CONTAINER_GLYPHS[hash % CONTAINER_GLYPHS.length]!;
  const accent = CONTAINER_ACCENTS[hash % CONTAINER_ACCENTS.length]!;
  return (
    <span
      className="ms-card-icon"
      style={{ background: `rgb(${accent})`, color: "#ffffff" }}
      aria-hidden="true"
    >
      <Glyph size={22} strokeWidth={2} />
    </span>
  );
}

function ContainersPanel({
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
    <div className="ms-ops-panel">
      <Feedback error={action.error} message={action.message} />
      <Loaded loader={loader} label={t("容器列表")}>
        {(data) => (
          <div className="ms-ops">
            <div className="ms-summary">
              <div className="ms-stats">
                <span className="ms-stat">
                  <span className="ms-stat-value">
                    {data.summary.totalContainers}
                  </span>
                  <span>{t("容器")}</span>
                </span>
                <span className="ms-stat is-running">
                  <span className="ms-stat-dot" aria-hidden="true" />
                  <span className="ms-stat-value">
                    {data.summary.runningContainers}
                  </span>
                  <span>{t("运行中")}</span>
                </span>
                {data.summary.pausedContainers > 0 ? (
                  <span className="ms-stat is-paused">
                    <span className="ms-stat-dot" aria-hidden="true" />
                    <span className="ms-stat-value">
                      {data.summary.pausedContainers}
                    </span>
                    <span>{t("已暂停")}</span>
                  </span>
                ) : null}
                {data.summary.exitedContainers > 0 ? (
                  <span className="ms-stat is-stopped">
                    <span className="ms-stat-dot" aria-hidden="true" />
                    <span className="ms-stat-value">
                      {data.summary.exitedContainers}
                    </span>
                    <span>{t("已停止")}</span>
                  </span>
                ) : null}
              </div>
              <Space wrap>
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
                  loading={loader.status === "loading"}
                  onClick={() => void loader.reload()}
                >
                  {t("刷新")}
                </Button>
              </Space>
            </div>
            {data.containers.length === 0 ? (
              <Empty description={t("当前主机未检测到运行容器。")} />
            ) : (
              <div className="ms-grid">
                {data.containers.map((container) => {
                  const stats = statsMap[container.id];
                  const tone = containerTone(container.state);
                  const health = container.health?.trim();
                  const isRunning = container.state === "running";
                  return (
                    <article className="ms-card" key={container.id}>
                      <div className="ms-card-head">
                        <ContainerIcon item={container} />
                        <div className="ms-card-heading">
                          <Typography.Text strong className="ms-card-name">
                            {container.name}
                          </Typography.Text>
                          <div className="ms-card-status">
                            <span
                              className={`ms-dot is-${tone}`}
                              aria-hidden="true"
                            />
                            <Tag
                              size="small"
                              type="light"
                              color={containerTagColor(tone)}
                            >
                              {container.state}
                            </Tag>
                            {health ? (
                              <span
                                className={`ms-card-health is-${healthTone(health)}`}
                              >
                                <span className="ms-dot" aria-hidden="true" />
                                {health}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </div>
                      <div className="ms-card-meta">
                        <code className="ms-card-image" title={container.image}>
                          {container.image}
                        </code>
                        <span
                          className="ms-card-run-status"
                          title={container.status}
                        >
                          {container.status}
                        </span>
                        {stats ? (
                          <span className="ms-card-stats">
                            CPU {stats.cpuPercent ?? "?"}% · RAM{" "}
                            {fmtBytes(stats.memoryBytes)}
                          </span>
                        ) : null}
                      </div>
                      <div className="ms-card-actions">
                        <Space wrap>
                          {data.capabilities.canStats && isRunning ? (
                            <Button
                              size="small"
                              onClick={() => void inspectStats(container.id)}
                            >
                              {t("资源")}
                            </Button>
                          ) : null}
                          <Button
                            size="small"
                            onClick={() => void viewLogs(container)}
                          >
                            {t("日志")}
                          </Button>
                          {data.capabilities.canStartStop && !isRunning ? (
                            <Button
                              size="small"
                              type="primary"
                              onClick={() => void power(container.id, "start")}
                            >
                              {t("启动")}
                            </Button>
                          ) : null}
                          {data.capabilities.canStartStop && isRunning ? (
                            <Popconfirm
                              title={t("确认停止该容器？")}
                              content={container.name}
                              onConfirm={() => void power(container.id, "stop")}
                            >
                              <Button size="small" type="warning">
                                {t("停止")}
                              </Button>
                            </Popconfirm>
                          ) : null}
                          <Popconfirm
                            title={t("确认重启该容器？")}
                            content={container.name}
                            onConfirm={() =>
                              void power(container.id, "restart")
                            }
                          >
                            <Button size="small" type="danger">
                              {t("重启")}
                            </Button>
                          </Popconfirm>
                        </Space>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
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
        <pre className="ms-log-view">
          {logsModal?.logs || t("(无日志输出)")}
        </pre>
      </Modal>
    </div>
  );
}

function ServiceRow({
  service,
  busy,
  checking,
  onCheck,
  onAssign,
  onToggleMcp,
  onEditStorage,
  onDiagnose,
}: {
  service: MachineService;
  busy: boolean;
  checking: boolean;
  onCheck: () => void;
  onAssign: () => void;
  onToggleMcp: () => void;
  onEditStorage: () => void;
  onDiagnose: (container: MachineCheckContainer) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const { kind, check } = service;
  const status = service.disabled ? "disabled" : (check?.status ?? "unchecked");
  const [label, color] = STATUSES[status] ?? STATUSES.unchecked!;
  const title =
    kind === "containers"
      ? t(CONNECTIONS[service.via ?? ""] ?? service.via ?? "")
      : service.integrationId;
  return (
    <article className="machine-service">
      <div className="machine-service-top">
        <Space wrap>
          <Typography.Text strong>{title}</Typography.Text>
          <Tag type="light">{t(KINDS[kind ?? ""] ?? "")}</Tag>
          <Tag type="light" color={color}>
            {kind === "openapi" && status === "online"
              ? t("API 文档可读")
              : t(label)}
          </Tag>
        </Space>
        <Space wrap>
          <Button size="small" onClick={onAssign} disabled={busy}>
            {t("设置机器")}
          </Button>
          {kind === "mcp" ? (
            <Button size="small" onClick={onToggleMcp} disabled={busy}>
              {service.disabled ? t("启用") : t("停用")}
            </Button>
          ) : null}
          {kind === "storage" && service.source === "config" ? (
            <Button size="small" onClick={onEditStorage} disabled={busy}>
              {t("编辑")}
            </Button>
          ) : null}
          {service.canCheck ? (
            <Button
              size="small"
              onClick={onCheck}
              loading={checking}
              disabled={busy}
            >
              {t("检查")}
            </Button>
          ) : null}
        </Space>
      </div>
      <dl className="machine-service-meta">
        <div>
          <dt>{t("连接")}</dt>
          <dd>{t(CONNECTIONS[service.via ?? ""] ?? service.via ?? "")}</dd>
        </div>
        <div>
          <dt>{t("配置来源")}</dt>
          <dd>
            {t(SOURCES[service.source ?? ""] ?? "")}
            {service.restartRequired ? t("（修改后重启 Core）") : ""}
          </dd>
        </div>
        <div>
          <dt>{t("最近检查")}</dt>
          <dd>{check ? formatTimestamp(check.checkedAt) : "—"}</dd>
        </div>
      </dl>
      {Array.isArray(check?.containers) ? (
        <details>
          <summary>
            {t("容器（{count}）", { count: check.containers?.length ?? 0 })}
          </summary>
          <ul>
            {(check.containers ?? []).map((container) => (
              <li key={container.id}>
                {container.name} · {container.state}
                {container.health ? ` · ${container.health}` : ""}{" "}
                <Button
                  size="small"
                  theme="borderless"
                  disabled={busy}
                  onClick={() => onDiagnose(container)}
                >
                  {t("诊断")}
                </Button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {typeof check?.entryCount === "number" ? (
        <Typography.Text type="tertiary" size="small">
          {t("根目录 {count} 个条目", { count: check.entryCount })}
        </Typography.Text>
      ) : null}
      {check?.capabilities?.length ? (
        <details>
          <summary>
            {t(
              kind === "openapi"
                ? "已发现操作（{count}）"
                : "可用能力（{count}）",
              {
                count:
                  check.operationCount ?? (check.capabilities ?? []).length,
              }
            )}
          </summary>
          <ul>
            {(check.capabilities ?? []).map((capability) => (
              <li key={capability}>
                <code>{capability}</code>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </article>
  );
}

function StorageEditor({
  client,
  id,
  onClose,
  onSaved,
}: {
  client: AgentClient;
  id?: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<StorageSettings>(() => client.getStorageSettings());
  const action = useAction();
  const [draft, setDraft] = useState<Partial<StorageDraft>>({});
  const original = loader.data?.backends.find((backend) => backend.id === id);
  const form = {
    id: original?.id ?? "",
    type: original?.type ?? "local",
    address: original?.baseUrl ?? original?.url ?? "",
    roots: original?.roots?.join("\n") ?? "",
    username: original?.username ?? "",
    password: "",
    token: "",
    ...draft,
  };
  const canSave =
    loader.status === "ready" &&
    loader.data?.source !== "env" &&
    !loader.data?.issues?.length &&
    (!id || original);
  const edit = (field: keyof StorageDraft, value: string) =>
    setDraft((prior) => ({ ...prior, [field]: value }));

  async function save() {
    const backend: Record<string, any> = {
      id: form.id.trim(),
      type: form.type,
    };
    if (form.type === "local") {
      backend.roots = form.roots
        .split("\n")
        .map((root) => root.trim())
        .filter(Boolean);
    } else {
      backend[form.type === "openlist" ? "baseUrl" : "url"] =
        form.address.trim();
      if (form.token) backend.token = form.token;
      if (form.type === "webdav") {
        if (form.username) backend.username = form.username;
        if (form.password) backend.password = form.password;
      }
    }
    const current = loader.data!;
    if (!id && current.backends.some((item) => item.id === backend.id)) {
      action.fail(t("该存储标识已存在。"));
      return;
    }
    const backends = id
      ? current.backends.map((item) =>
          item.id === backend.id ? backend : item
        )
      : [...current.backends, backend];
    const result = await action.run(() =>
      client.putStorageSettings({ backends, revision: current.revision })
    );
    if (result.ok) await onSaved();
  }

  return (
    <Modal
      visible
      title={id ? t("编辑存储") : t("添加存储")}
      okText={t("保存")}
      cancelText={t("取消")}
      confirmLoading={action.busy}
      okButtonProps={{ disabled: !canSave }}
      onCancel={onClose}
      onOk={() => void save()}
    >
      <Loaded loader={loader} label={t("存储配置")}>
        {(data) => {
          if (data.source === "env")
            return (
              <p>
                {t(
                  "此 Core 使用环境变量提供存储。请在部署配置中修改后重启 Core。"
                )}
              </p>
            );
          if (data.issues?.length)
            return (
              <p>
                {t("Core 存储配置含有无效项目。请先修复 Core 配置再保存。")}
              </p>
            );
          if (id && !original) return <p>{t("此存储连接已移除。")}</p>;
          return (
            <div className="st-form">
              <Field label={t("标识")} required>
                <Input
                  value={form.id}
                  disabled={Boolean(id)}
                  onChange={(value) => edit("id", value)}
                />
              </Field>
              <Field label={t("类型")}>
                <Select
                  value={form.type}
                  disabled={Boolean(id)}
                  onChange={(value) => edit("type", value as string)}
                  optionList={["local", "openlist", "webdav"].map((value) => ({
                    value,
                    label: t(CONNECTIONS[value] ?? ""),
                  }))}
                />
              </Field>
              {form.type === "local" ? (
                <Field label={t("Core 上的绝对目录，每行一个")} required>
                  <TextArea
                    rows={3}
                    value={form.roots}
                    onChange={(value) => edit("roots", value)}
                  />
                </Field>
              ) : (
                <>
                  <Field label={t("服务 URL")} required>
                    <Input
                      value={form.address}
                      onChange={(value) => edit("address", value)}
                    />
                  </Field>
                  {form.type === "webdav" ? (
                    <>
                      <Field label={t("用户名")}>
                        <Input
                          value={form.username}
                          onChange={(value) => edit("username", value)}
                        />
                      </Field>
                      <Field
                        label={t("密码")}
                        hint={
                          original?.hasPassword
                            ? t("留空保留已保存密码。")
                            : undefined
                        }
                      >
                        <Input
                          mode="password"
                          value={form.password}
                          onChange={(value) => edit("password", value)}
                        />
                      </Field>
                    </>
                  ) : null}
                  <Field
                    label={t("令牌")}
                    hint={
                      original?.hasToken ? t("留空保留已保存令牌。") : undefined
                    }
                  >
                    <Input
                      mode="password"
                      value={form.token}
                      onChange={(value) => edit("token", value)}
                    />
                  </Field>
                </>
              )}
              <Feedback error={action.error} />
            </div>
          );
        }}
      </Loaded>
    </Modal>
  );
}

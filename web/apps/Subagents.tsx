import React, { useEffect, useState } from "react";
import {
  Banner,
  Button,
  Empty,
  Popconfirm,
  Select,
  Space,
  Tag,
  TextArea,
  Typography,
} from "../semi/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import {
  Feedback,
  Field,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "../settings/ui.tsx";
import { formatTimestamp } from "../settings/model.ts";
import type {
  AgentClient,
  PendingPermissionItem,
  SessionSummary,
} from "../lib/agent-client.ts";

interface SubagentActivity {
  id: string;
  kind?: string;
  at?: string;
  title?: string;
  input?: string;
  progress?: string;
  output?: string;
  detail?: string;
}

interface SubagentRun {
  runId: string;
  type?: string;
  status?: string;
  profileName: string;
  task: string;
  parentSessionId?: string;
  turns?: number;
  maxTurns?: number;
  createdAt?: string;
  error?: string;
  result?: string;
  responseText?: string;
  activity?: SubagentActivity[];
}

interface SubagentProfile {
  name: string;
  description?: string;
  scope?: string;
  maxTurns?: number;
  tools?: string[];
}

const statusLabels: Record<string, string> = {
  queued: "排队中",
  running: "运行中",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "已中断",
  awaiting_permission: "等待审批",
  idle: "空闲",
};

const isActive = (status: unknown) =>
  status === "queued" || status === "running";

function SubagentDetails({
  client,
  runId,
  onOpenSession,
  onUpdated,
}: {
  client: AgentClient;
  runId: string;
  onOpenSession?: (id?: string) => void;
  onUpdated: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<SubagentRun>(() => client.getSubagent(runId));
  const { setData } = loader;
  const action = useAction();
  const [reconnecting, setReconnecting] = useState(false);
  const [permissions, setPermissions] = useState<PendingPermissionItem[]>([]);
  const run = loader.data;
  const active = isActive(run?.status);

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function follow() {
      let ended = false;
      await client.streamSubagent(
        runId,
        (event) => {
          const snapshot = event as unknown as SubagentRun;
          if (snapshot.type !== "worker_update" || snapshot.runId !== runId)
            return;
          ended = !isActive(snapshot.status);
          setData(snapshot);
          setReconnecting(false);
          if (ended) onUpdated();
        },
        controller.signal
      );
      if (ended || controller.signal.aborted) return;
      setReconnecting(true);
      retry = setTimeout(follow, 2000);
    }
    void follow();
    return () => {
      controller.abort();
      clearTimeout(retry);
    };
  }, [active, client, onUpdated, runId, setData]);

  const parentSessionId = run?.parentSessionId;
  const hasApprovalActivity = run?.activity?.some(
    (item) => item.kind === "approval"
  );
  useEffect(() => {
    if (!active || !hasApprovalActivity) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      const items = await client.listPermissions(controller.signal);
      if (controller.signal.aborted) return;
      setPermissions(
        items.filter((item) => item.sessionId === parentSessionId)
      );
      timer = setTimeout(read, 2000);
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [active, client, hasApprovalActivity, parentSessionId]);

  async function cancel() {
    const outcome = await action.run(
      () => client.cancelSubagent(runId),
      t("已停止子代理")
    );
    if (outcome.ok) {
      setData(outcome.result);
      onUpdated();
    }
  }

  return (
    <Loaded loader={loader} label={t("子代理详情")}>
      {(current) => (
        <Section
          title={current.profileName}
          actions={
            active && (
              <Button
                type="danger"
                loading={action.busy}
                onClick={() => void cancel()}
              >
                {t("取消运行")}
              </Button>
            )
          }
        >
          <Feedback message={action.message} error={action.error} />
          <Space wrap>
            <Tag>
              {t(statusLabels[current.status ?? ""] ?? current.status ?? "")}
            </Tag>
            <span>
              {t("{turns} / {maxTurns} 轮", {
                turns: current.turns!,
                maxTurns: current.maxTurns!,
              })}
            </span>
            <Button
              theme="borderless"
              size="small"
              onClick={() => onOpenSession?.(current.parentSessionId)}
            >
              {t("打开父会话")}
            </Button>
          </Space>
          <p className="worker-text">{current.task}</p>
          {active && reconnecting ? (
            <p role="status">{t("日志连接中断，正在重连…")}</p>
          ) : null}
          {active && permissions.length > 0 ? (
            <p role="status">
              {t("父会话有待审批请求。请打开父会话或通知中心处理。")}
            </p>
          ) : null}
          {current.error ? (
            <Typography.Text type="danger">{current.error}</Typography.Text>
          ) : null}
          {current.result || current.responseText ? (
            <div>
              <strong>{active ? t("当前输出") : t("结果")}</strong>
              <p className="worker-text">
                {current.result || current.responseText}
              </p>
            </div>
          ) : null}
          <div>
            <strong>{t("运行日志")}</strong>
            {current.activity?.length ? (
              <ul className="worker-log">
                {current.activity.map((item) => (
                  <li key={item.id}>
                    <details>
                      <summary>
                        {formatTimestamp(item.at)} · {item.title}
                      </summary>
                      {[item.input, item.progress, item.output, item.detail]
                        .filter(
                          (detail, index, all) =>
                            detail && all.indexOf(detail) === index
                        )
                        .map((detail) => (
                          <p className="worker-text" key={detail}>
                            {detail}
                          </p>
                        ))}
                    </details>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{t("暂无日志。")}</p>
            )}
          </div>
        </Section>
      )}
    </Loaded>
  );
}

export function Subagents({
  client,
  bodyProps,
  requestedRun,
  onOpenSession,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
  requestedRun?: { id?: string } | null;
  onOpenSession?: (id?: string) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const runs = useLoader<{ subagents?: SubagentRun[] }>(() =>
    client.listSubagents()
  );
  const { reload } = runs;
  const options = useLoader<{
    profiles: SubagentProfile[];
    sessions: SessionSummary[];
  }>(async () => {
    const [profiles, sessions] = await Promise.all([
      client.listSubagentProfiles(),
      client.listSessions(),
    ]);
    return { profiles: profiles.profiles ?? [], sessions };
  });
  const control = useLoader<{
    quiesced: boolean;
    maxConcurrency?: number;
    runningSessions: SessionSummary[];
  }>(async () => {
    const [status, running, settings] = await Promise.all([
      client.systemStatus(),
      client.getRunningSessions(),
      client.getAgentSettings(),
    ]);
    return {
      quiesced: Boolean(status?.quiesced),
      maxConcurrency:
        typeof settings?.maxSubagentConcurrency === "number"
          ? settings.maxSubagentConcurrency
          : undefined,
      runningSessions: Array.isArray(running?.sessions) ? running.sessions : [],
    };
  });
  const action = useAction();
  const controlAction = useAction();
  const [selected, setSelected] = useState("");
  const [parentSessionId, setParentSessionId] = useState("");
  const [profileName, setProfileName] = useState("");
  const [task, setTask] = useState("");

  useEffect(() => {
    if (requestedRun?.id) setSelected(requestedRun.id);
  }, [requestedRun]);

  async function start(event: React.FormEvent) {
    event.preventDefault();
    const result = await action.run(
      () =>
        client.startSubagent({
          parentSessionId,
          profileName,
          task: task.trim(),
        }),
      t("已启动子代理")
    );
    if (result.ok) {
      setSelected(result.result.runId);
      setTask("");
      void reload();
    }
  }

  async function toggleQuiesce(quiesced: boolean) {
    const result = await controlAction.run(
      () => (quiesced ? client.unquiesceSystem() : client.quiesceSystem()),
      quiesced ? t("已恢复后台调度") : t("已暂停后台调度")
    );
    if (result.ok) void control.reload();
  }

  const sessions = options.data?.sessions ?? [];
  const profiles = options.data?.profiles ?? [];
  const profile = profiles.find((item) => item.name === profileName);
  const canStart = Boolean(
    profile &&
    sessions.some((item) => item.thebeSessionId === parentSessionId) &&
    task.trim()
  );

  return (
    <SemiSurface bodyProps={bodyProps} className="panel-scroll">
      <div className="panel-heading">
        <Typography.Title heading={4} component="h2">
          {t("子代理")}
        </Typography.Title>
        <Button
          loading={runs.status === "loading"}
          onClick={() => {
            void reload();
            void options.reload();
          }}
        >
          {t("刷新")}
        </Button>
      </div>
      <Feedback message={action.message} error={action.error} />
      <Section title={t("后台进程")}>
        <Loaded loader={control} label={t("后台进程")}>
          {({ quiesced, maxConcurrency, runningSessions }) => {
            const queued = (runs.data?.subagents ?? []).filter(
              (run) => run.status === "queued"
            ).length;
            const runningCount = (runs.data?.subagents ?? []).filter(
              (run) => run.status === "running"
            ).length;
            return (
              <>
                {quiesced ? (
                  <Banner
                    fullMode={false}
                    bordered
                    closeIcon={null}
                    type="warning"
                    description={t(
                      "后台调度已暂停。新工作和排队任务不会开始，直到恢复。"
                    )}
                  />
                ) : null}
                <p>
                  {t("执行器：{running} 运行中 · {queued} 排队 · 上限 {max}", {
                    running: runningCount,
                    queued,
                    max: maxConcurrency ?? "—",
                  })}
                </p>
                <div className="st-actions">
                  <Button
                    onClick={() => {
                      void reload();
                      void control.reload();
                    }}
                  >
                    {t("刷新")}
                  </Button>
                  {quiesced ? (
                    <Button
                      theme="solid"
                      type="primary"
                      loading={controlAction.busy}
                      onClick={() => void toggleQuiesce(true)}
                    >
                      {t("恢复后台调度")}
                    </Button>
                  ) : (
                    <Popconfirm
                      title={t("暂停后台调度？")}
                      content={t(
                        "运行中的任务会继续，新的后台任务和排队任务会等待恢复。"
                      )}
                      onConfirm={() => void toggleQuiesce(false)}
                    >
                      <Button
                        type="danger"
                        theme="light"
                        loading={controlAction.busy}
                      >
                        {t("暂停后台调度")}
                      </Button>
                    </Popconfirm>
                  )}
                </div>
                <div>
                  <strong>{t("运行中的会话")}</strong>
                  {runningSessions.length ? (
                    <ul className="worker-log">
                      {runningSessions.map((session) => (
                        <li key={session.thebeSessionId}>
                          <Button
                            theme="borderless"
                            onClick={() =>
                              onOpenSession?.(session.thebeSessionId)
                            }
                          >
                            {session.title || session.thebeSessionId}
                          </Button>
                          {session.status ? (
                            <Tag size="small" type="light">
                              {t(
                                statusLabels[session.status] ?? session.status
                              )}
                            </Tag>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>{t("没有运行中的会话。")}</p>
                  )}
                </div>
              </>
            );
          }}
        </Loaded>
      </Section>
      <Section title={t("启动子代理")}>
        <Loaded loader={options} label={t("父会话与配置")}>
          {() => (
            <form className="st-form" onSubmit={start}>
              <label className="st-stack">
                {t("父会话")}
                <Select
                  style={{ width: "100%" }}
                  placeholder={t("选择父会话")}
                  value={parentSessionId || undefined}
                  optionList={sessions.map((item) => ({
                    value: item.thebeSessionId,
                    label: item.title || item.thebeSessionId,
                  }))}
                  onChange={(next) => setParentSessionId(String(next))}
                />
              </label>
              <label className="st-stack">
                {t("子代理配置")}
                <Select
                  style={{ width: "100%" }}
                  placeholder={t("选择配置")}
                  value={profileName || undefined}
                  optionList={profiles.map((item) => ({
                    value: item.name,
                    label: item.name,
                  }))}
                  onChange={(next) => setProfileName(String(next))}
                />
              </label>
              {profile ? (
                <p>
                  {profile.description} · {profile.scope}
                  {profile.maxTurns
                    ? ` · ${t("最多 {count} 轮", {
                        count: profile.maxTurns,
                      })}`
                    : ""}
                  {profile.tools?.length
                    ? ` · ${profile.tools.join(", ")}`
                    : ""}
                </p>
              ) : null}
              {sessions.length === 0 ? (
                <p>{t("先在聊天中创建一个会话。")}</p>
              ) : null}
              <Field label={t("任务")} required>
                <TextArea
                  value={task}
                  rows={3}
                  onChange={setTask}
                  aria-label={t("子代理任务")}
                />
              </Field>
              <Button
                htmlType="submit"
                theme="solid"
                type="primary"
                disabled={!canStart}
                loading={action.busy}
              >
                {t("启动")}
              </Button>
            </form>
          )}
        </Loaded>
      </Section>
      <Section title={t("运行记录")}>
        <Loaded loader={runs} label={t("运行记录")}>
          {({ subagents = [] }) =>
            subagents.length ? (
              <ul className="worker-log">
                {subagents.map((run) => (
                  <li key={run.runId}>
                    <Button
                      theme={selected === run.runId ? "light" : "borderless"}
                      onClick={() => setSelected(run.runId)}
                    >
                      {run.profileName} ·{" "}
                      {t(statusLabels[run.status ?? ""] ?? run.status ?? "")} ·{" "}
                      {formatTimestamp(run.createdAt)}
                    </Button>
                    <p className="worker-text">{run.task}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty description={t("暂无子代理运行记录。")} />
            )
          }
        </Loaded>
      </Section>
      {selected ? (
        <SubagentDetails
          key={selected}
          client={client}
          runId={selected}
          onOpenSession={onOpenSession}
          onUpdated={reload}
        />
      ) : null}
    </SemiSurface>
  );
}

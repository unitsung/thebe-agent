import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Card,
  Empty,
  IconArrowLeft,
  IconPlus,
  IconRefresh,
  Input,
  Modal,
  Radio,
  RadioGroup,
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
import {
  isActiveStage,
  STAGE_META,
  type TicketRecord,
} from "../lib/ticket-stage.ts";
import type {
  AgentClient,
  PendingPermissionItem,
  TicketReplyInput,
} from "../lib/agent-client.ts";

const FILTERS = [
  { value: "all", label: "全部" },
  { value: "active", label: "进行中" },
  { value: "done", label: "已完成" },
];

const LOG_LIMIT = 200;

type TicketLogEvent = Record<string, any>;

/** The short label for one execution-log event. */
function ticketLogLabel(
  event: TicketLogEvent,
  t: (key: string, vars?: Record<string, string | number>) => string
): string {
  switch (event.type) {
    case "ticket_started":
      return t("开始执行");
    case "ticket_iteration":
      return t("{current} / {total} 轮", {
        current: Number(event.iteration ?? 0),
        total: Number(event.maxIterations ?? 0),
      });
    case "ticket_reviewed":
      return event.complete === true ? t("验收通过") : t("继续修订");
    case "ticket_status":
      return t("状态更新");
    case "ticket_watchdog":
      return t("看门狗");
    case "ticket_subagent_update":
      return t("执行器更新");
    case "ticket_completed":
      return t("已结束");
    default:
      return t("事件");
  }
}

/** The readable detail under an execution-log label, with duplicates removed. */
function ticketLogDetail(event: TicketLogEvent): string {
  const worker = event.worker
    ? [event.worker.role, event.worker.status, event.worker.title]
        .filter((part) => typeof part === "string" && part.trim())
        .join(" · ")
    : "";
  const parts = [
    event.title,
    event.message,
    event.summary,
    event.critique,
    worker,
    event.status,
  ].filter(
    (part): part is string => typeof part === "string" && Boolean(part.trim())
  );
  return [...new Set(parts)].join(" · ");
}

export function Tickets({
  client,
  bodyProps,
  requestedTicket,
  onOpenMainSession,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
  requestedTicket?: { id?: string } | null;
  onOpenMainSession?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<{ tickets?: TicketRecord[] }>(() =>
    client.listTickets()
  );
  const action = useAction();
  const [filter, setFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [task, setTask] = useState("");
  const [noteTarget, setNoteTarget] = useState<TicketRecord | null>(null);
  const [noteText, setNoteText] = useState("");
  const [selectedTicket, setSelectedTicket] = useState("");
  const createRequest = useRef<{
    task: string;
    title: string;
    idempotencyKey: string;
  } | null>(null);

  useEffect(() => {
    if (requestedTicket?.id) setSelectedTicket(requestedTicket.id);
  }, [requestedTicket]);

  const items = useMemo(() => {
    const raw = loader.data?.tickets ?? [];
    return raw
      .filter((item) => {
        const stage = item.stage ?? item.receipt?.state ?? "";
        if (filter === "active") return isActiveStage(stage);
        if (filter === "done") return !isActiveStage(stage);
        return true;
      })
      .sort((a, b) =>
        (b.execution?.updatedAt ?? b.ticket?.createdAt ?? "").localeCompare(
          a.execution?.updatedAt ?? a.ticket?.createdAt ?? ""
        )
      );
  }, [filter, loader.data]);

  async function submitCreate() {
    if (!task.trim()) {
      action.fail(t("请填写任务内容"));
      return;
    }
    const text = task.trim();
    const name = title.trim();
    if (
      createRequest.current?.task !== text ||
      createRequest.current?.title !== name
    ) {
      const key = crypto.getRandomValues(new Uint32Array(4)).join("-");
      createRequest.current = {
        task: text,
        title: name,
        idempotencyKey: `web-${key}`,
      };
    }
    const request = createRequest.current!;
    const result = await action.run(
      () => client.createTicket(request),
      t("已创建工单")
    );
    if (result.ok) {
      createRequest.current = null;
      setTitle("");
      setTask("");
      setCreateOpen(false);
      if (result.result?.ticket?.id) setSelectedTicket(result.result.ticket.id);
      void loader.reload();
    }
  }

  async function runControl(ticketId: string, verb: string, okLabel: string) {
    const result = await action.run(
      () => client.controlTicket(ticketId, verb),
      okLabel
    );
    if (result.ok) void loader.reload();
  }

  async function submitNote() {
    if (!noteTarget || !noteText.trim()) return;
    const result = await action.run(
      () => client.noteTicket(noteTarget.id, noteText.trim()),
      t("已补充备注")
    );
    if (result.ok) {
      setNoteTarget(null);
      setNoteText("");
      void loader.reload();
    }
  }

  return (
    <SemiSurface bodyProps={bodyProps} className="panel-scroll">
      <div className="panel-heading">
        <Typography.Title heading={4} component="h2" style={{ margin: 0 }}>
          {t("工单")}
        </Typography.Title>
        {selectedTicket ? null : (
          <Space>
            <Button
              icon={<IconRefresh />}
              loading={loader.status === "loading"}
              onClick={() => void loader.reload()}
            >
              {t("刷新")}
            </Button>
            <Button icon={<IconPlus />} onClick={() => setCreateOpen(true)}>
              {t("直接创建")}
            </Button>
            {onOpenMainSession ? (
              <Button theme="solid" type="primary" onClick={onOpenMainSession}>
                {t("在主会话委派")}
              </Button>
            ) : null}
          </Space>
        )}
      </div>

      {selectedTicket ? (
        <TicketDetails
          key={selectedTicket}
          client={client}
          ticketId={selectedTicket}
          onClose={() => setSelectedTicket("")}
          onChanged={loader.reload}
        />
      ) : (
        <>
          <RadioGroup
            type="button"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            {FILTERS.map((opt) => (
              <Radio key={opt.value} value={opt.value}>
                {t(opt.label)}
              </Radio>
            ))}
          </RadioGroup>

          <Feedback message={action.message} error={action.error} />

          <Loaded loader={loader} label={t("工单列表")}>
            {() =>
              items.length === 0 ? (
                <Empty description={t("暂无工单任务，可点击右上角新建。")} />
              ) : (
                <div className="st-stack">
                  {items.map((item) => {
                    const ticket = item.ticket ?? item;
                    const stage = item.stage ?? item.receipt?.state ?? "queued";
                    const meta = STAGE_META[stage] ?? {
                      label: stage || "处理中",
                      color: "grey",
                    };
                    const controls = item.execution?.controls ?? {};
                    const summary =
                      item.receipt?.summary ||
                      item.execution?.currentStep ||
                      ticket.mandate?.intent ||
                      "";
                    return (
                      <Card
                        key={ticket.id}
                        headerStyle={{ padding: "12px 16px" }}
                        bodyStyle={{ padding: "12px 16px" }}
                        title={
                          <Space align="center">
                            <Typography.Text strong>
                              {ticket.title || ticket.id}
                            </Typography.Text>
                            <Tag color={meta.color} type="light" size="small">
                              {t(meta.label)}
                            </Tag>
                          </Space>
                        }
                        headerExtraContent={
                          <Typography.Text type="tertiary" size="small">
                            {formatTimestamp(
                              item.execution?.updatedAt || ticket.createdAt
                            )}
                          </Typography.Text>
                        }
                      >
                        <div className="st-section-body">
                          {summary ? (
                            <Typography.Text type="secondary">
                              {summary}
                            </Typography.Text>
                          ) : null}
                          {item.receipt?.error ? (
                            <Typography.Text type="danger" size="small">
                              {item.receipt.error}
                            </Typography.Text>
                          ) : null}
                          <Space wrap>
                            <Button
                              size="small"
                              onClick={() => setSelectedTicket(ticket.id)}
                            >
                              {t("查看详情")}
                            </Button>
                            {controls.pause ? (
                              <Button
                                size="small"
                                disabled={action.busy}
                                onClick={() =>
                                  void runControl(
                                    ticket.id,
                                    "pause",
                                    t("已暂停")
                                  )
                                }
                              >
                                {t("暂停")}
                              </Button>
                            ) : null}
                            {controls.resume ? (
                              <Button
                                size="small"
                                theme="solid"
                                type="primary"
                                disabled={action.busy}
                                onClick={() =>
                                  void runControl(
                                    ticket.id,
                                    "resume",
                                    t("已恢复")
                                  )
                                }
                              >
                                {t("恢复")}
                              </Button>
                            ) : null}
                            {controls.retry || item.canRetry ? (
                              <Button
                                size="small"
                                disabled={action.busy}
                                onClick={() =>
                                  void runControl(
                                    ticket.id,
                                    "retry",
                                    t("已发起重试")
                                  )
                                }
                              >
                                {t("重试")}
                              </Button>
                            ) : null}
                            {controls.stop ? (
                              <Button
                                size="small"
                                type="danger"
                                disabled={action.busy}
                                onClick={() =>
                                  void runControl(
                                    ticket.id,
                                    "stop",
                                    t("已停止")
                                  )
                                }
                              >
                                {t("停止")}
                              </Button>
                            ) : null}
                            <Button
                              size="small"
                              theme="borderless"
                              disabled={action.busy}
                              onClick={() => {
                                setNoteTarget(ticket);
                                setNoteText("");
                              }}
                            >
                              {t("补充备注")}
                            </Button>
                          </Space>
                        </div>
                      </Card>
                    );
                  })}
                </div>
              )
            }
          </Loaded>
        </>
      )}

      <Modal
        title={t("新建后台工单")}
        visible={createOpen}
        onOk={() => void submitCreate()}
        onCancel={() => setCreateOpen(false)}
        okText={t("创建并执行")}
        cancelText={t("取消")}
        confirmLoading={action.busy}
      >
        <div className="st-form">
          <Field label={t("标题（可选）")}>
            <Input
              value={title}
              placeholder={t("例如：巡检容器状态")}
              onChange={(next) => setTitle(next)}
            />
          </Field>
          <Field label={t("任务说明")} required>
            <TextArea
              autosize={{ minRows: 3, maxRows: 8 }}
              value={task}
              placeholder={t("描述希望助手在后台持续跟进完成的任务…")}
              onChange={(next) => setTask(next)}
            />
          </Field>
        </div>
      </Modal>

      <Modal
        title={t("补充备注 · {title}", { title: noteTarget?.title ?? "" })}
        visible={Boolean(noteTarget)}
        onOk={() => void submitNote()}
        onCancel={() => setNoteTarget(null)}
        okText={t("提交备注")}
        cancelText={t("取消")}
        confirmLoading={action.busy}
      >
        <Field label={t("备注内容")} required>
          <TextArea
            autosize={{ minRows: 3, maxRows: 6 }}
            value={noteText}
            placeholder={t("补充新的上下文或要求…")}
            onChange={(next) => setNoteText(next)}
          />
        </Field>
      </Modal>
    </SemiSurface>
  );
}

function TicketDetails({
  client,
  ticketId,
  onClose,
  onChanged,
}: {
  client: AgentClient;
  ticketId: string;
  onClose: () => void;
  onChanged: () => Promise<void>;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<TicketRecord>(() => client.getTicket(ticketId));
  const { setData } = loader;
  const action = useAction();
  const [answer, setAnswer] = useState("");
  const [stale, setStale] = useState(false);
  const [log, setLog] = useState<TicketLogEvent[]>([]);
  const [artifactOpen, setArtifactOpen] = useState(false);
  const [artifactTitle, setArtifactTitle] = useState("");
  const [artifactContent, setArtifactContent] = useState("");
  const [artifactError, setArtifactError] = useState("");
  const [artifactLoading, setArtifactLoading] = useState(false);
  const refresh = isActiveStage(loader.data?.stage);

  useEffect(() => {
    const controller = new AbortController();
    setLog([]);
    void client.streamTicketLog(
      ticketId,
      0,
      (event) => {
        setLog((current) => {
          const next = [...current, event];
          return next.length > LOG_LIMIT ? next.slice(-LOG_LIMIT) : next;
        });
      },
      controller.signal
    );
    return () => controller.abort();
  }, [client, ticketId]);

  useEffect(() => {
    if (!refresh) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      try {
        const snapshot = await client.getTicket(ticketId, controller.signal);
        if (controller.signal.aborted) return;
        setData(snapshot);
        setStale(false);
      } catch {
        if (!controller.signal.aborted) setStale(true);
      }
      if (!controller.signal.aborted) timer = setTimeout(read, 3000);
    }
    timer = setTimeout(read, 3000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [client, refresh, setData, ticketId]);

  async function reply(input: TicketReplyInput) {
    const result = await action.run(
      () => client.replyTicket(ticketId, input),
      t("已提交")
    );
    if (result.ok) {
      setAnswer("");
      await loader.reload();
      void onChanged();
    }
  }

  async function openArtifact(artifactId: string) {
    setArtifactOpen(true);
    setArtifactLoading(true);
    setArtifactError("");
    setArtifactTitle("");
    setArtifactContent("");
    try {
      const result = await client.getArtifactContent(artifactId);
      setArtifactTitle(
        typeof result?.artifact?.title === "string" ? result.artifact.title : ""
      );
      setArtifactContent(
        typeof result?.content === "string" ? result.content : ""
      );
    } catch {
      setArtifactError(t("无法读取报告"));
    } finally {
      setArtifactLoading(false);
    }
  }

  return (
    <Section
      title={loader.data?.ticket.title || t("工单详情")}
      actions={
        <Button theme="borderless" icon={<IconArrowLeft />} onClick={onClose}>
          {t("返回列表")}
        </Button>
      }
    >
      <Feedback message={action.message} error={action.error} />
      <Loaded loader={loader} label={t("工单详情")}>
        {({
          ticket,
          receipt,
          stage,
          execution,
          assignment,
          pendingPermissions = [],
        }) => (
          <>
            {stale ? (
              <p role="status">{t("连接中断，正在刷新工单状态…")}</p>
            ) : null}
            <div>
              <strong>{t("目标")}</strong>
              <p className="worker-text">
                {ticket.mandate?.intent || ticket.title}
              </p>
              {execution?.criteria?.length ? (
                <ul>
                  {execution.criteria.map((criterion: string) => (
                    <li key={criterion}>{criterion}</li>
                  ))}
                </ul>
              ) : null}
            </div>
            <div>
              <strong>{t("进度")}</strong>
              <p>
                {t(STAGE_META[stage]?.label ?? stage)}
                {execution?.iteration !== undefined
                  ? ` · ${t("{current} / {total} 轮", {
                      current: execution.iteration,
                      total: execution.maxIterations,
                    })}`
                  : ""}
              </p>
              <p className="worker-text">
                {execution?.currentStep || receipt?.summary}
              </p>
              {receipt?.error ? (
                <Typography.Text type="danger">{receipt.error}</Typography.Text>
              ) : null}
            </div>
            {receipt?.attention ? (
              <div className="st-stack" key={receipt.attention.id}>
                <strong>{t("需人工处理")}</strong>
                <p className="worker-text">{receipt.attention.question}</p>
                {receipt.attention.kind === "answer" ? (
                  <>
                    {receipt.attention.options?.length ? (
                      <Space wrap>
                        {receipt.attention.options.map((option: string) => (
                          <Button
                            key={option}
                            disabled={action.busy}
                            onClick={() => setAnswer(option)}
                          >
                            {option}
                          </Button>
                        ))}
                      </Space>
                    ) : null}
                    <TextArea
                      aria-label={t("答复工单")}
                      value={answer}
                      onChange={setAnswer}
                    />
                    <Button
                      disabled={!answer.trim() || action.busy}
                      onClick={() =>
                        void reply({
                          attentionId: receipt.attention.id,
                          answer: answer.trim(),
                        })
                      }
                    >
                      {t("提交答复")}
                    </Button>
                  </>
                ) : (
                  <Space>
                    <Button
                      disabled={action.busy}
                      onClick={() =>
                        void reply({
                          attentionId: receipt.attention.id,
                          decision: "accept",
                        })
                      }
                    >
                      {t("接受结果")}
                    </Button>
                    <Button
                      type="danger"
                      disabled={action.busy}
                      onClick={() =>
                        void reply({
                          attentionId: receipt.attention.id,
                          decision: "reject",
                        })
                      }
                    >
                      {t("拒绝结果")}
                    </Button>
                  </Space>
                )}
              </div>
            ) : null}
            {receipt?.placementAttention ? (
              <div className="st-stack">
                <strong>{t("文件放置审批")}</strong>
                <p className="worker-text">
                  {t("来源 {path}", {
                    path: receipt.placementAttention.source,
                  })}
                </p>
                <p className="worker-text">
                  {t("目标 {path}", {
                    path: receipt.placementAttention.destination,
                  })}
                </p>
                <Space>
                  <Button
                    disabled={action.busy}
                    onClick={() =>
                      void reply({
                        placementId: receipt.placementAttention.id,
                        placementDecision: "allow",
                      })
                    }
                  >
                    {t("允许放置")}
                  </Button>
                  <Button
                    type="danger"
                    disabled={action.busy}
                    onClick={() =>
                      void reply({
                        placementId: receipt.placementAttention.id,
                        placementDecision: "deny",
                      })
                    }
                  >
                    {t("拒绝放置")}
                  </Button>
                </Space>
              </div>
            ) : null}
            {pendingPermissions.length > 0 ? (
              <div className="st-stack">
                <strong>{t("待审批")}</strong>
                {pendingPermissions.map((permission: PendingPermissionItem) => (
                  <div key={permission.id}>
                    <p>{permission.title || permission.toolName}</p>
                    <p className="worker-text">
                      {permission.argsSummary || permission.reason}
                    </p>
                    <Space>
                      <Button
                        disabled={action.busy}
                        onClick={() =>
                          void reply({
                            permissionId: permission.id,
                            permissionDecision: "allow",
                          })
                        }
                      >
                        {t("允许一次")}
                      </Button>
                      <Button
                        type="danger"
                        disabled={action.busy}
                        onClick={() =>
                          void reply({
                            permissionId: permission.id,
                            permissionDecision: "deny",
                          })
                        }
                      >
                        {t("拒绝")}
                      </Button>
                    </Space>
                  </div>
                ))}
              </div>
            ) : null}
            <div>
              <strong>{t("执行指派")}</strong>
              <ul className="worker-log">
                {(ticket.assignments ?? []).map((item: TicketRecord) => (
                  <li key={item.id}>
                    <div>
                      {formatTimestamp(item.createdAt)} ·{" "}
                      {t(STAGE_META[item.state]?.label ?? item.state)}
                    </div>
                    {item.id === assignment?.id ? (
                      <div>
                        {t("已启动 {count} 次执行", {
                          count: assignment.agentRuns,
                        })}
                      </div>
                    ) : null}
                    {item.endedReason ? <div>{item.endedReason}</div> : null}
                    {item.report ? (
                      <p className="worker-text">{item.report.summary}</p>
                    ) : null}
                    {item.report?.evidence ? (
                      <p className="worker-text">{item.report.evidence}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
            {receipt?.report || receipt?.finalReport ? (
              <div>
                <strong>{t("最新报告")}</strong>
                <p className="worker-text">
                  {receipt.finalReport ||
                    receipt.report?.summary ||
                    receipt.report?.reason ||
                    receipt.report?.blocker}
                </p>
                {receipt.report?.evidence ? (
                  <p className="worker-text">{receipt.report.evidence}</p>
                ) : null}
                {receipt.artifactId ? (
                  <Button
                    size="small"
                    disabled={artifactLoading}
                    onClick={() => void openArtifact(receipt.artifactId)}
                  >
                    {t("查看完整报告")}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {receipt?.placementReport ? (
              <div>
                <strong>{t("文件放置报告")}</strong>
                <p className="worker-text">
                  {receipt.placementReport.destination} ·{" "}
                  {receipt.placementReport.state}
                </p>
              </div>
            ) : null}
            <div>
              <strong>{t("实时日志")}</strong>
              {log.length ? (
                <ul className="worker-log" aria-live="polite">
                  {log.map((event, index) => {
                    const detail = ticketLogDetail(event);
                    return (
                      <li key={`${event.id ?? index}-${index}`}>
                        <details>
                          <summary>
                            {formatTimestamp(event.at)} ·{" "}
                            {ticketLogLabel(event, t)}
                          </summary>
                          {detail ? (
                            <p className="worker-text">{detail}</p>
                          ) : null}
                        </details>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p>{t("暂无日志。")}</p>
              )}
            </div>
          </>
        )}
      </Loaded>
      <Modal
        title={artifactTitle || t("执行报告")}
        visible={artifactOpen}
        footer={null}
        onCancel={() => setArtifactOpen(false)}
        width={680}
      >
        {artifactLoading ? (
          <Typography.Text type="tertiary">
            {t("正在读取报告…")}
          </Typography.Text>
        ) : null}
        {artifactError ? (
          <Typography.Text type="danger">{artifactError}</Typography.Text>
        ) : null}
        {!artifactLoading && !artifactError ? (
          <pre className="st-mono st-block" style={{ maxHeight: 420 }}>
            {artifactContent}
          </pre>
        ) : null}
      </Modal>
    </Section>
  );
}

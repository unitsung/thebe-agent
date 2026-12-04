import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Card,
  Empty,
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
} from "./semi/index.js";
import { SemiSurface } from "./semi/SemiSurface.jsx";
import {
  Feedback,
  Field,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "./settings/ui.jsx";
import { formatTimestamp } from "./settings/model.js";

const STAGE_META = {
  queued: { label: "排队中", color: "grey" },
  running: { label: "进行中", color: "blue" },
  waiting: { label: "等待处理", color: "amber" },
  attention: { label: "需关注", color: "amber" },
  paused: { label: "已暂停", color: "orange" },
  ready: { label: "已完成", color: "green" },
  done: { label: "已完成", color: "green" },
  completed: { label: "已完成", color: "green" },
  blocked: { label: "已阻塞", color: "red" },
  failed: { label: "失败", color: "red" },
  stopped: { label: "已停止", color: "grey" },
  dropped: { label: "已放弃", color: "grey" },
};

const FILTERS = [
  { value: "all", label: "全部" },
  { value: "active", label: "进行中" },
  { value: "done", label: "已完成" },
];

function isActiveStage(stage) {
  return [
    "queued",
    "running",
    "waiting",
    "attention",
    "paused",
    "blocked",
  ].includes(stage);
}

export function Tickets({
  client,
  bodyProps,
  requestedTicket,
  onOpenMainSession,
}) {
  const loader = useLoader(() => client.listTickets());
  const action = useAction();
  const [filter, setFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [task, setTask] = useState("");
  const [noteTarget, setNoteTarget] = useState(null);
  const [noteText, setNoteText] = useState("");
  const [selectedTicket, setSelectedTicket] = useState("");
  const createRequest = useRef(null);

  useEffect(() => {
    if (requestedTicket?.id) setSelectedTicket(requestedTicket.id);
  }, [requestedTicket]);

  const items = useMemo(() => {
    const raw = loader.data?.tickets ?? [];
    return raw.filter((item) => {
      const stage = item.stage ?? item.receipt?.state ?? "";
      if (filter === "active") return isActiveStage(stage);
      if (filter === "done") return !isActiveStage(stage);
      return true;
    });
  }, [filter, loader.data]);

  async function submitCreate() {
    if (!task.trim()) {
      action.fail("请填写任务内容");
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
    const request = createRequest.current;
    const result = await action.run(
      () => client.createTicket(request),
      "已创建工单"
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

  async function runControl(ticketId, verb, okLabel) {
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
      "已补充备注"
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
          工单
        </Typography.Title>
        <Space>
          <Button
            icon={<IconRefresh />}
            loading={loader.status === "loading"}
            onClick={() => void loader.reload()}
          >
            刷新
          </Button>
          <Button icon={<IconPlus />} onClick={() => setCreateOpen(true)}>
            直接创建
          </Button>
          {onOpenMainSession ? (
            <Button theme="solid" type="primary" onClick={onOpenMainSession}>
              在主会话委派
            </Button>
          ) : null}
        </Space>
      </div>

      <RadioGroup
        type="button"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      >
        {FILTERS.map((opt) => (
          <Radio key={opt.value} value={opt.value}>
            {opt.label}
          </Radio>
        ))}
      </RadioGroup>

      <Feedback message={action.message} error={action.error} />

      {selectedTicket ? (
        <TicketDetails
          key={selectedTicket}
          client={client}
          ticketId={selectedTicket}
          onClose={() => setSelectedTicket("")}
          onChanged={loader.reload}
        />
      ) : null}

      <Loaded loader={loader} label="工单列表">
        {() =>
          items.length === 0 ? (
            <Empty description="暂无工单任务，可点击右上角新建。" />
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
                          {meta.label}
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
                          查看详情
                        </Button>
                        {controls.pause ? (
                          <Button
                            size="small"
                            disabled={action.busy}
                            onClick={() =>
                              void runControl(ticket.id, "pause", "已暂停")
                            }
                          >
                            暂停
                          </Button>
                        ) : null}
                        {controls.resume ? (
                          <Button
                            size="small"
                            theme="solid"
                            type="primary"
                            disabled={action.busy}
                            onClick={() =>
                              void runControl(ticket.id, "resume", "已恢复")
                            }
                          >
                            恢复
                          </Button>
                        ) : null}
                        {controls.retry || item.canRetry ? (
                          <Button
                            size="small"
                            disabled={action.busy}
                            onClick={() =>
                              void runControl(ticket.id, "retry", "已发起重试")
                            }
                          >
                            重试
                          </Button>
                        ) : null}
                        {controls.stop ? (
                          <Button
                            size="small"
                            type="danger"
                            disabled={action.busy}
                            onClick={() =>
                              void runControl(ticket.id, "stop", "已停止")
                            }
                          >
                            停止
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
                          补充备注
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

      <Modal
        title="新建后台工单"
        visible={createOpen}
        onOk={() => void submitCreate()}
        onCancel={() => setCreateOpen(false)}
        okText="创建并执行"
        cancelText="取消"
        confirmLoading={action.busy}
      >
        <div className="st-form">
          <Field label="标题（可选）">
            <Input
              value={title}
              placeholder="例如：巡检容器状态"
              onChange={(next) => setTitle(next)}
            />
          </Field>
          <Field label="任务说明" required>
            <TextArea
              autosize={{ minRows: 3, maxRows: 8 }}
              value={task}
              placeholder="描述希望助手在后台持续跟进完成的任务…"
              onChange={(next) => setTask(next)}
            />
          </Field>
        </div>
      </Modal>

      <Modal
        title={`补充备注 · ${noteTarget?.title ?? ""}`}
        visible={Boolean(noteTarget)}
        onOk={() => void submitNote()}
        onCancel={() => setNoteTarget(null)}
        okText="提交备注"
        cancelText="取消"
        confirmLoading={action.busy}
      >
        <Field label="备注内容" required>
          <TextArea
            autosize={{ minRows: 3, maxRows: 6 }}
            value={noteText}
            placeholder="补充新的上下文或要求…"
            onChange={(next) => setNoteText(next)}
          />
        </Field>
      </Modal>
    </SemiSurface>
  );
}

function TicketDetails({ client, ticketId, onClose, onChanged }) {
  const loader = useLoader(() => client.getTicket(ticketId));
  const { setData } = loader;
  const action = useAction();
  const [answer, setAnswer] = useState("");
  const [stale, setStale] = useState(false);
  const refresh = isActiveStage(loader.data?.stage);

  useEffect(() => {
    if (!refresh) return;
    const controller = new AbortController();
    let timer;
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

  async function reply(input) {
    const result = await action.run(
      () => client.replyTicket(ticketId, input),
      "已提交"
    );
    if (result.ok) {
      setAnswer("");
      await loader.reload();
      void onChanged();
    }
  }

  return (
    <Section
      title={loader.data?.ticket.title || "工单详情"}
      actions={
        <Button theme="borderless" onClick={onClose}>
          关闭详情
        </Button>
      }
    >
      <Feedback message={action.message} error={action.error} />
      <Loaded loader={loader} label="工单详情">
        {({
          ticket,
          receipt,
          stage,
          execution,
          assignment,
          pendingPermissions = [],
        }) => (
          <>
            {stale ? <p role="status">连接中断，正在刷新工单状态…</p> : null}
            <div>
              <strong>目标</strong>
              <p className="worker-text">
                {ticket.mandate?.intent || ticket.title}
              </p>
              {execution?.criteria?.length ? (
                <ul>
                  {execution.criteria.map((criterion) => (
                    <li key={criterion}>{criterion}</li>
                  ))}
                </ul>
              ) : null}
            </div>
            <div>
              <strong>进度</strong>
              <p>
                {STAGE_META[stage]?.label ?? stage}
                {execution?.iteration !== undefined
                  ? ` · ${execution.iteration} / ${execution.maxIterations} 轮`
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
                <strong>需人工处理</strong>
                <p className="worker-text">{receipt.attention.question}</p>
                {receipt.attention.kind === "answer" ? (
                  <>
                    {receipt.attention.options?.length ? (
                      <Space wrap>
                        {receipt.attention.options.map((option) => (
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
                      aria-label="答复工单"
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
                      提交答复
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
                      接受结果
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
                      拒绝结果
                    </Button>
                  </Space>
                )}
              </div>
            ) : null}
            {receipt?.placementAttention ? (
              <div className="st-stack">
                <strong>文件放置审批</strong>
                <p className="worker-text">
                  来源 {receipt.placementAttention.source}
                </p>
                <p className="worker-text">
                  目标 {receipt.placementAttention.destination}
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
                    允许放置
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
                    拒绝放置
                  </Button>
                </Space>
              </div>
            ) : null}
            {pendingPermissions.length > 0 ? (
              <div className="st-stack">
                <strong>待审批</strong>
                {pendingPermissions.map((permission) => (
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
                        允许一次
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
                        拒绝
                      </Button>
                    </Space>
                  </div>
                ))}
              </div>
            ) : null}
            <div>
              <strong>执行指派</strong>
              <ul className="worker-log">
                {(ticket.assignments ?? []).map((item) => (
                  <li key={item.id}>
                    <div>
                      {formatTimestamp(item.createdAt)} ·{" "}
                      {STAGE_META[item.state]?.label ?? item.state}
                    </div>
                    {item.id === assignment?.id ? (
                      <div>已启动 {assignment.agentRuns} 次执行</div>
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
                <strong>最新报告</strong>
                <p className="worker-text">
                  {receipt.finalReport ||
                    receipt.report?.summary ||
                    receipt.report?.reason ||
                    receipt.report?.blocker}
                </p>
                {receipt.report?.evidence ? (
                  <p className="worker-text">{receipt.report.evidence}</p>
                ) : null}
              </div>
            ) : null}
            {receipt?.placementReport ? (
              <div>
                <strong>文件放置报告</strong>
                <p className="worker-text">
                  {receipt.placementReport.destination} ·{" "}
                  {receipt.placementReport.state}
                </p>
              </div>
            ) : null}
          </>
        )}
      </Loaded>
    </Section>
  );
}

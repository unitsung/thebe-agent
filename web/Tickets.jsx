import React, { useMemo, useState } from "react";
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

export function Tickets({ client, bodyProps }) {
  const loader = useLoader(() => client.listTickets());
  const action = useAction();
  const [filter, setFilter] = useState("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [task, setTask] = useState("");
  const [noteTarget, setNoteTarget] = useState(null);
  const [noteText, setNoteText] = useState("");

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
    const result = await action.run(
      () =>
        client.createTicket({
          task: task.trim(),
          ...(title.trim() ? { title: title.trim() } : {}),
          idempotencyKey: `web-${Date.now()}`,
        }),
      "已创建工单"
    );
    if (result.ok) {
      setTitle("");
      setTask("");
      setCreateOpen(false);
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
          工单任务
        </Typography.Title>
        <Space>
          <Button
            icon={<IconRefresh />}
            loading={loader.status === "loading"}
            onClick={() => void loader.reload()}
          >
            刷新
          </Button>
          <Button
            theme="solid"
            type="primary"
            icon={<IconPlus />}
            onClick={() => setCreateOpen(true)}
          >
            新建工单
          </Button>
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
                    shadows="hover"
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

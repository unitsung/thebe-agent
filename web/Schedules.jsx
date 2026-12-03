import React, { useState } from "react";
import { connectionError } from "./agent-client.js";
import { SemiSurface } from "./semi/SemiSurface.jsx";
import {
  Banner,
  Button,
  Card,
  DatePicker,
  Empty,
  IconCalendar,
  IconEdit,
  IconPlay,
  IconPlus,
  IconRefresh,
  Input,
  Modal,
  Select,
  Space,
  Switch as SemiSwitch,
  Tag,
  TextArea,
  Typography,
} from "./semi/index.js";
import {
  ConfirmButton,
  Feedback,
  Field,
  Loaded,
  useAction,
  useLoader,
} from "./settings/ui.jsx";

const DATE_FORMAT = "yyyy-MM-dd HH:mm";

function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatTime(value) {
  const date = parseDate(value);
  if (!date) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}

const ACCEPT_MODES = [
  {
    value: "auto",
    label: "自动执行",
    hint: "到点后按常规目标运行，可在工作区内修改文件。",
  },
  {
    value: "observe",
    label: "只看不做",
    hint: "只读运行，汇报发现和计划，不修改任何内容。",
  },
];

const REPEAT_MODES = [
  { value: "once", label: "只运行一次" },
  { value: "interval", label: "固定间隔" },
  { value: "cron", label: "Cron 表达式" },
];

function repeatSummary(schedule) {
  if (schedule.cron) {
    return `Cron ${schedule.cron}${schedule.timeZone ? ` · ${schedule.timeZone}` : ""}`;
  }
  if (schedule.intervalMinutes) {
    const minutes = schedule.intervalMinutes;
    if (minutes % 1440 === 0) return `每 ${minutes / 1440} 天`;
    if (minutes % 60 === 0) return `每 ${minutes / 60} 小时`;
    return `每 ${minutes} 分钟`;
  }
  return "只运行一次";
}

function emptyForm() {
  return {
    title: "",
    goal: "",
    criteriaText: "",
    startAt: new Date(Date.now() + 5 * 60_000),
    mode: "once",
    intervalMinutes: "1440",
    cron: "",
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? "",
    acceptMode: "auto",
    allowAsk: false,
    reviewBeforeDone: false,
    maxIterations: "8",
  };
}

function formFromSchedule(schedule) {
  return {
    title: schedule.title ?? "",
    goal: schedule.goal ?? "",
    criteriaText: (schedule.criteria ?? []).join("\n"),
    startAt: parseDate(schedule.startAt) ?? new Date(),
    mode: schedule.cron
      ? "cron"
      : schedule.intervalMinutes
        ? "interval"
        : "once",
    intervalMinutes: String(schedule.intervalMinutes ?? 1440),
    cron: schedule.cron ?? "",
    timeZone:
      schedule.timeZone ??
      Intl.DateTimeFormat().resolvedOptions().timeZone ??
      "",
    acceptMode: schedule.acceptMode === "observe" ? "observe" : "auto",
    allowAsk: Boolean(schedule.allowAsk),
    reviewBeforeDone: Boolean(schedule.reviewBeforeDone),
    maxIterations: String(schedule.maxIterations ?? 8),
  };
}

function buildInput(form) {
  const errors = [];
  const title = form.title.trim();
  const goal = form.goal.trim();
  if (!title) errors.push("请填写任务名称");
  if (!goal) errors.push("请填写目标");
  if (!form.startAt) errors.push("请选择开始时间");
  const input = {
    title,
    goal,
    startAt: form.startAt ? form.startAt.toISOString() : "",
    acceptMode: form.acceptMode,
    allowAsk: form.allowAsk,
    reviewBeforeDone: form.reviewBeforeDone,
  };
  const criteria = form.criteriaText
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (criteria.length > 0) input.criteria = criteria;
  const maxIterations = Number(form.maxIterations);
  if (
    form.maxIterations.trim() &&
    (!Number.isInteger(maxIterations) || maxIterations < 1)
  ) {
    errors.push("最大迭代次数需为正整数");
  } else if (form.maxIterations.trim()) {
    input.maxIterations = maxIterations;
  }
  if (form.mode === "interval") {
    const minutes = Number(form.intervalMinutes);
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 525_600) {
      errors.push("间隔需在 5 到 525600 分钟之间");
    } else {
      input.intervalMinutes = minutes;
    }
  }
  if (form.mode === "cron") {
    const cron = form.cron.trim();
    if (!cron) {
      errors.push("请填写 Cron 表达式");
    } else {
      input.cron = cron;
      if (form.timeZone.trim()) input.timeZone = form.timeZone.trim();
    }
  }
  return { input, errors };
}

function ScheduleForm({ initial, busy, onCancel, onSave }) {
  const [form, setForm] = useState(initial ?? emptyForm);
  const [error, setError] = useState("");
  const patch = (next) => setForm((prev) => ({ ...prev, ...next }));

  function submit(event) {
    event.preventDefault();
    const { input, errors } = buildInput(form);
    if (errors.length > 0) {
      setError(errors.join("；"));
      return;
    }
    setError("");
    onSave(input);
  }

  return (
    <form className="st-form" onSubmit={submit} aria-label="定时任务">
      <Field label="任务名称" required>
        <Input
          value={form.title}
          maxLength={120}
          placeholder="例如：每晚整理下载目录"
          onChange={(next) => patch({ title: next })}
        />
      </Field>
      <Field label="目标" required hint="Thebe 每次会为此目标建立独立会话并运行。">
        <TextArea
          autosize={{ minRows: 3, maxRows: 8 }}
          value={form.goal}
          placeholder="例如：检查下载目录中已完成的任务，整理并汇报异常。"
          onChange={(next) => patch({ goal: next })}
        />
      </Field>
      <Field label="验收条件" hint="每行一条，可选。">
        <TextArea
          autosize={{ minRows: 2, maxRows: 6 }}
          value={form.criteriaText}
          placeholder={"下载目录已清空已完成项\n异常任务已列出"}
          onChange={(next) => patch({ criteriaText: next })}
        />
      </Field>
      <Field label="开始时间" required>
        <DatePicker
          type="dateTime"
          format={DATE_FORMAT}
          value={form.startAt}
          style={{ width: "100%" }}
          onChange={(date) => patch({ startAt: date })}
        />
      </Field>
      <Field label="重复方式">
        <Select
          style={{ width: "100%" }}
          value={form.mode}
          optionList={REPEAT_MODES}
          onChange={(next) => patch({ mode: String(next) })}
        />
      </Field>
      {form.mode === "interval" ? (
        <Field label="间隔分钟数" required hint="最短 5 分钟，按实际经过时间计算。">
          <Input
            inputMode="numeric"
            value={form.intervalMinutes}
            onChange={(next) => patch({ intervalMinutes: next })}
          />
        </Field>
      ) : null}
      {form.mode === "cron" ? (
        <div className="st-form-row">
          <Field label="Cron 表达式" required hint="五段式，例如 0 3 * * *。">
            <Input
              value={form.cron}
              placeholder="0 3 * * *"
              onChange={(next) => patch({ cron: next })}
            />
          </Field>
          <Field label="时区">
            <Input
              value={form.timeZone}
              placeholder="Asia/Shanghai"
              onChange={(next) => patch({ timeZone: next })}
            />
          </Field>
        </div>
      ) : null}
      <Field label="执行方式">
        <Select
          style={{ width: "100%" }}
          value={form.acceptMode}
          optionList={ACCEPT_MODES.map(({ value, label }) => ({ value, label }))}
          onChange={(next) => patch({ acceptMode: String(next) })}
        />
      </Field>
      <Typography.Text type="tertiary" size="small">
        {ACCEPT_MODES.find((item) => item.value === form.acceptMode)?.hint}
      </Typography.Text>
      <div className="st-form-row">
        <Field label="最大迭代次数">
          <Input
            inputMode="numeric"
            value={form.maxIterations}
            onChange={(next) => patch({ maxIterations: next })}
          />
        </Field>
      </div>
      <div className="st-inline">
        <SemiSwitch
          checked={form.allowAsk}
          onChange={(next) => patch({ allowAsk: next })}
        />
        <span>允许运行中向人提问</span>
      </div>
      <div className="st-inline">
        <SemiSwitch
          checked={form.reviewBeforeDone}
          onChange={(next) => patch({ reviewBeforeDone: next })}
        />
        <span>独立评审通过后等待我确认</span>
      </div>
      {error ? (
        <Banner
          fullMode={false}
          bordered
          closeIcon={null}
          type="danger"
          description={error}
        />
      ) : null}
      <div className="st-actions">
        <Button
          htmlType="submit"
          theme="solid"
          type="primary"
          loading={busy}
        >
          保存
        </Button>
        <Button onClick={onCancel}>取消</Button>
      </div>
    </form>
  );
}

export function Schedules({ client, bodyProps }) {
  const loader = useLoader(() => client.listSchedules());
  const action = useAction();
  const [editing, setEditing] = useState(null);
  const [running, setRunning] = useState("");
  const [note, setNote] = useState("");

  async function refresh() {
    await loader.reload();
  }

  async function toggle(schedule, enabled) {
    const result = await action.run(
      () => client.setScheduleEnabled(schedule.id, enabled),
      enabled ? `已启用「${schedule.title}」` : `已暂停「${schedule.title}」`
    );
    if (result.ok) void refresh();
  }

  async function runNow(schedule) {
    setRunning(schedule.id);
    setNote("");
    const result = await action.run(() => client.runSchedule(schedule.id));
    setRunning("");
    if (result.ok) {
      setNote(`「${schedule.title}」已触发，可在会话中查看运行情况。`);
      void refresh();
    }
  }

  async function remove(schedule) {
    const result = await action.run(
      () => client.deleteSchedule(schedule.id),
      `已删除「${schedule.title}」`
    );
    if (result.ok) void refresh();
  }

  async function save(input) {
    const current = editing === "new" ? null : editing;
    const result = await action.run(
      () =>
        current
          ? client.updateSchedule(current.id, input)
          : client.createSchedule(input),
      current ? "已保存定时任务" : "已创建定时任务"
    );
    if (result.ok) {
      setEditing(null);
      void refresh();
    }
  }

  const list = loader.data?.schedules ?? [];

  return (
    <SemiSurface bodyProps={bodyProps} className="settings-root web-page">
      <div className="st-stack">
        <div className="panel-heading">
          <Typography.Text type="tertiary" size="small">
            按计划自动运行长期目标。每次运行都会建立独立会话，完成后写入执行记录。
          </Typography.Text>
          <Space>
            <Button
              size="small"
              icon={<IconRefresh />}
              loading={loader.status === "loading"}
              onClick={() => void refresh()}
            >
              刷新
            </Button>
            <Button
              size="small"
              theme="solid"
              type="primary"
              icon={<IconPlus />}
              onClick={() => setEditing("new")}
            >
              新建任务
            </Button>
          </Space>
        </div>
        <Feedback message={action.message || note} error={action.error} />
        <Loaded loader={loader} label="定时任务">
          {(data) => {
            const schedules = data.schedules ?? [];
            if (schedules.length === 0) {
              return (
                <Empty
                  image={<IconCalendar size="extra-large" />}
                  title="还没有定时任务"
                  description="创建一个每日或周期任务，让 Thebe 按计划执行。"
                />
              );
            }
            return (
              <div className="st-stack">
                {schedules.map((schedule) => (
                  <Card
                    key={schedule.id}
                    bodyStyle={{ padding: "14px 16px" }}
                    title={
                      <div className="st-item-title" style={{ margin: 0 }}>
                        <Typography.Text strong>
                          {schedule.title}
                        </Typography.Text>
                        <Tag
                          color={schedule.enabled ? "green" : "grey"}
                          type="light"
                          size="small"
                        >
                          {schedule.enabled ? "已启用" : "已暂停"}
                        </Tag>
                        {schedule.acceptMode === "observe" ? (
                          <Tag color="blue" type="light" size="small">
                            只看不做
                          </Tag>
                        ) : null}
                        {schedule.dispatching ? (
                          <Tag color="orange" type="light" size="small">
                            正在触发
                          </Tag>
                        ) : null}
                      </div>
                    }
                    headerExtraContent={
                      <Space>
                        <SemiSwitch
                          checked={schedule.enabled}
                          disabled={action.busy}
                          onChange={(next) =>
                            void toggle(schedule, next)
                          }
                        />
                      </Space>
                    }
                  >
                    <div className="st-stack" style={{ gap: 8 }}>
                      <Typography.Text
                        type="secondary"
                        size="small"
                        component="p"
                        ellipsis={{ rows: 2 }}
                      >
                        {schedule.goal}
                      </Typography.Text>
                      <Typography.Text type="tertiary" size="small">
                        {repeatSummary(schedule)} · 下次运行{" "}
                        {formatTime(schedule.nextRunAt)} · 上次运行{" "}
                        {formatTime(schedule.lastRunAt)}
                      </Typography.Text>
                      {schedule.lastError ? (
                        <Banner
                          fullMode={false}
                          bordered
                          closeIcon={null}
                          type="warning"
                          description={schedule.lastError}
                        />
                      ) : null}
                      <Space>
                        <Button
                          size="small"
                          icon={<IconPlay />}
                          loading={running === schedule.id}
                          disabled={action.busy || running === schedule.id}
                          onClick={() => void runNow(schedule)}
                        >
                          立即运行
                        </Button>
                        <Button
                          size="small"
                          icon={<IconEdit />}
                          onClick={() => setEditing(schedule)}
                        >
                          编辑
                        </Button>
                        <ConfirmButton
                          label="删除"
                          confirmLabel="确认删除"
                          disabled={action.busy}
                          onConfirm={() => void remove(schedule)}
                        />
                      </Space>
                    </div>
                  </Card>
                ))}
              </div>
            );
          }}
        </Loaded>
        <Modal
          title={editing === "new" ? "新建定时任务" : "编辑定时任务"}
          visible={Boolean(editing)}
          footer={null}
          width={620}
          onCancel={() => setEditing(null)}
        >
          {editing ? (
            <ScheduleForm
              key={editing === "new" ? "new" : editing.id}
              initial={
                editing === "new" ? undefined : formFromSchedule(editing)
              }
              busy={action.busy}
              onCancel={() => setEditing(null)}
              onSave={(input) => void save(input)}
            />
          ) : null}
        </Modal>
      </div>
    </SemiSurface>
  );
}

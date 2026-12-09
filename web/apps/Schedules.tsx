import React, { useState } from "react";
import {
  buildInput,
  formFromSchedule,
  type ScheduleForm as ScheduleFormValues,
  type ScheduleInput,
  type ScheduleRecord,
} from "../lib/schedule-form.ts";
import { formatDateTime, useI18n } from "../i18n/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { DatePicker } from "../semi/pickers.ts";
import {
  Banner,
  Button,
  Card,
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
} from "../semi/index.ts";
import {
  ConfirmButton,
  Feedback,
  Field,
  Loaded,
  useAction,
  useLoader,
} from "../settings/ui.tsx";
import type { AgentClient } from "../lib/agent-client.ts";

const DATE_FORMAT = "yyyy-MM-dd HH:mm";

interface ScheduleRow extends ScheduleRecord {
  id: string;
  enabled?: boolean;
  dispatching?: boolean;
  nextRunAt?: string;
  lastRunAt?: string;
  lastError?: string;
}

function parseDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatTime(value: string | null | undefined): string {
  const date = parseDate(value);
  if (!date) return "—";
  return formatDateTime(date);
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

function repeatSummary(
  schedule: ScheduleRecord,
  t: ReturnType<typeof useI18n>["t"]
): string {
  if (schedule.cron) {
    return `Cron ${schedule.cron}${schedule.timeZone ? ` · ${schedule.timeZone}` : ""}`;
  }
  if (schedule.intervalMinutes) {
    const minutes = schedule.intervalMinutes;
    if (minutes % 1440 === 0)
      return t("每 {count} 天", { count: minutes / 1440 });
    if (minutes % 60 === 0)
      return t("每 {count} 小时", { count: minutes / 60 });
    return t("每 {count} 分钟", { count: minutes });
  }
  return t("只运行一次");
}

function emptyForm(): ScheduleFormValues {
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

function ScheduleForm({
  initial,
  onSave,
}: {
  initial?: ScheduleFormValues;
  onSave: (input: ScheduleInput) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [form, setForm] = useState<ScheduleFormValues>(initial ?? emptyForm);
  const [error, setError] = useState("");
  const patch = (next: Partial<ScheduleFormValues>) =>
    setForm((prev) => ({ ...prev, ...next }));

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const { input, errors } = buildInput(form);
    if (errors.length > 0) {
      setError(errors.join(t("；")));
      event.currentTarget
        .closest(".semi-modal-body")
        ?.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setError("");
    onSave(input);
  }

  return (
    <form
      id="schedule-form"
      className="st-form"
      onSubmit={submit}
      aria-label={t("定时任务")}
    >
      {error ? (
        <Banner
          fullMode={false}
          bordered
          closeIcon={null}
          type="danger"
          description={error}
        />
      ) : null}
      <Field label={t("任务名称")} required>
        <Input
          value={form.title}
          maxLength={120}
          placeholder={t("例如：每晚整理下载目录")}
          onChange={(next) => patch({ title: next })}
        />
      </Field>
      <Field
        label={t("目标")}
        required
        hint={t("Thebe 每次会为此目标建立独立会话并运行。")}
      >
        <TextArea
          autosize={{ minRows: 3, maxRows: 8 }}
          value={form.goal}
          placeholder={t("例如：检查下载目录中已完成的任务，整理并汇报异常。")}
          onChange={(next) => patch({ goal: next })}
        />
      </Field>
      <Field label={t("验收条件")} hint={t("每行一条，可选。")}>
        <TextArea
          autosize={{ minRows: 2, maxRows: 6 }}
          value={form.criteriaText}
          placeholder={t("下载目录已清空已完成项\n异常任务已列出")}
          onChange={(next) => patch({ criteriaText: next })}
        />
      </Field>
      <Field label={t("开始时间")} required>
        <DatePicker
          type="dateTime"
          format={DATE_FORMAT}
          value={form.startAt}
          style={{ width: "100%" }}
          onChange={(date) => patch({ startAt: date as Date })}
        />
      </Field>
      <Field label={t("重复方式")}>
        <Select
          style={{ width: "100%" }}
          value={form.mode}
          optionList={REPEAT_MODES.map(({ value, label }) => ({
            value,
            label: t(label),
          }))}
          onChange={(next) =>
            patch({ mode: String(next) as ScheduleFormValues["mode"] })
          }
        />
      </Field>
      {form.mode === "interval" ? (
        <Field
          label={t("间隔分钟数")}
          required
          hint={t("最短 5 分钟，按实际经过时间计算。")}
        >
          <Input
            inputMode="numeric"
            value={form.intervalMinutes}
            onChange={(next) => patch({ intervalMinutes: next })}
          />
        </Field>
      ) : null}
      {form.mode === "cron" ? (
        <div className="st-form-row">
          <Field
            label={t("Cron 表达式")}
            required
            hint={t("五段式，例如 0 3 * * *。")}
          >
            <Input
              value={form.cron}
              placeholder="0 3 * * *"
              onChange={(next) => patch({ cron: next })}
            />
          </Field>
          <Field label={t("时区")}>
            <Input
              value={form.timeZone}
              placeholder="Asia/Shanghai"
              onChange={(next) => patch({ timeZone: next })}
            />
          </Field>
        </div>
      ) : null}
      <Field label={t("执行方式")}>
        <Select
          style={{ width: "100%" }}
          value={form.acceptMode}
          optionList={ACCEPT_MODES.map(({ value, label }) => ({
            value,
            label: t(label),
          }))}
          onChange={(next) =>
            patch({
              acceptMode: String(next) as ScheduleFormValues["acceptMode"],
            })
          }
        />
      </Field>
      <Typography.Text type="tertiary" size="small">
        {t(
          ACCEPT_MODES.find((item) => item.value === form.acceptMode)?.hint ??
            ""
        )}
      </Typography.Text>
      <div className="st-form-row">
        <Field label={t("最大迭代次数")}>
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
        <span>{t("允许运行中向人提问")}</span>
      </div>
      <div className="st-inline">
        <SemiSwitch
          checked={form.reviewBeforeDone}
          onChange={(next) => patch({ reviewBeforeDone: next })}
        />
        <span>{t("独立评审通过后等待我确认")}</span>
      </div>
    </form>
  );
}

export function Schedules({
  client,
  bodyProps,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<{ schedules?: ScheduleRow[] }>(() =>
    client.listSchedules()
  );
  const action = useAction();
  const [editing, setEditing] = useState<ScheduleRow | "new" | null>(null);
  const [running, setRunning] = useState("");
  const [note, setNote] = useState("");

  async function refresh() {
    await loader.reload();
  }

  async function toggle(schedule: ScheduleRow, enabled: boolean) {
    const result = await action.run(
      () => client.setScheduleEnabled(schedule.id, enabled),
      enabled
        ? t("已启用「{name}」", { name: schedule.title! })
        : t("已暂停「{name}」", { name: schedule.title! })
    );
    if (result.ok) void refresh();
  }

  async function runNow(schedule: ScheduleRow) {
    setRunning(schedule.id);
    setNote("");
    const result = await action.run(() => client.runSchedule(schedule.id));
    setRunning("");
    if (result.ok) {
      setNote(
        t("「{name}」已触发，可在会话中查看运行情况。", {
          name: schedule.title!,
        })
      );
      void refresh();
    }
  }

  async function remove(schedule: ScheduleRow) {
    const result = await action.run(
      () => client.deleteSchedule(schedule.id),
      t("已删除「{name}」", { name: schedule.title! })
    );
    if (result.ok) void refresh();
  }

  async function save(input: ScheduleInput) {
    const current = editing === "new" ? null : editing;
    const result = await action.run(
      () =>
        current
          ? client.updateSchedule(current.id, input)
          : client.createSchedule(input),
      current ? t("已保存定时任务") : t("已创建定时任务")
    );
    if (result.ok) {
      setEditing(null);
      void refresh();
    }
  }

  return (
    <SemiSurface bodyProps={bodyProps} className="settings-root web-page">
      <div className="st-stack">
        <div className="panel-heading">
          <Typography.Text type="tertiary" size="small">
            {t(
              "按计划自动运行长期目标。每次运行都会建立独立会话，完成后写入执行记录。"
            )}
          </Typography.Text>
          <Space>
            <Button
              size="small"
              icon={<IconRefresh />}
              loading={loader.status === "loading"}
              onClick={() => void refresh()}
            >
              {t("刷新")}
            </Button>
            <Button
              size="small"
              theme="solid"
              type="primary"
              icon={<IconPlus />}
              onClick={() => setEditing("new")}
            >
              {t("新建任务")}
            </Button>
          </Space>
        </div>
        <Feedback message={action.message || note} error={action.error} />
        <Loaded loader={loader} label={t("定时任务")}>
          {(data) => {
            const schedules = data.schedules ?? [];
            if (schedules.length === 0) {
              return (
                <Empty
                  image={<IconCalendar size="extra-large" />}
                  title={t("还没有定时任务")}
                  description={t(
                    "创建一个每日或周期任务，让 Thebe 按计划执行。"
                  )}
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
                          {schedule.enabled ? t("已启用") : t("已暂停")}
                        </Tag>
                        {schedule.acceptMode === "observe" ? (
                          <Tag color="blue" type="light" size="small">
                            {t("只看不做")}
                          </Tag>
                        ) : null}
                        {schedule.dispatching ? (
                          <Tag color="orange" type="light" size="small">
                            {t("正在触发")}
                          </Tag>
                        ) : null}
                      </div>
                    }
                    headerExtraContent={
                      <Space>
                        <SemiSwitch
                          checked={schedule.enabled}
                          disabled={action.busy}
                          onChange={(next) => void toggle(schedule, next)}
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
                        {repeatSummary(schedule, t)} · {t("下次运行")}{" "}
                        {formatTime(schedule.nextRunAt)} · {t("上次运行")}{" "}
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
                          {t("立即运行")}
                        </Button>
                        <Button
                          size="small"
                          icon={<IconEdit />}
                          onClick={() => setEditing(schedule)}
                        >
                          {t("编辑")}
                        </Button>
                        <ConfirmButton
                          label={t("删除")}
                          confirmLabel={t("确认删除")}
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
          title={editing === "new" ? t("新建定时任务") : t("编辑定时任务")}
          visible={Boolean(editing)}
          width={620}
          footer={
            editing ? (
              <Space>
                <Button onClick={() => setEditing(null)}>{t("取消")}</Button>
                <Button
                  htmlType="submit"
                  form="schedule-form"
                  theme="solid"
                  type="primary"
                  loading={action.busy}
                >
                  {t("保存")}
                </Button>
              </Space>
            ) : null
          }
          onCancel={() => setEditing(null)}
        >
          {editing ? (
            <ScheduleForm
              key={editing === "new" ? "new" : editing.id}
              initial={
                editing === "new" ? undefined : formFromSchedule(editing)
              }
              onSave={(input) => void save(input)}
            />
          ) : null}
        </Modal>
      </div>
    </SemiSurface>
  );
}

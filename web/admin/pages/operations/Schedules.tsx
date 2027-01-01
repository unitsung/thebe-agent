import { PageActions, PageAction } from "../../shell/PageActions.tsx";
import { fieldError, requiredField } from "../../shared/validation.ts";
import {
  parseCron,
  isValidTimeZone,
} from "../../../../src/agent/orchestration/schedules/cron.ts";
import { useMemo, useState } from "react";
import type { GoalScheduleInput } from "../../../../src/agent/orchestration/schedules/types.ts";
import { useTaskLabels } from "../tasks/labels.ts";
import { ScheduleReview, ScheduleHistory } from "./ScheduleReview.tsx";
import { planTimes, privateText, submissionId } from "./schedule-plan.ts";
import { useCompactTable } from "../../shared/useCompactTable.ts";
import "./schedules.css";
import { errorMessage } from "../../shared/api.ts";
import {
  Banner,
  Button,
  Empty,
  Space,
  Form,
  Input,
  Modal,
  Select,
  Table,
  Tag,
  Steps,
} from "@douyinfe/semi-ui-19";
import {
  IconEdit,
  IconDelete,
  IconSave,
  IconPlus,
  IconCalendarClock,
  IconHistogram,
  IconChevronRight,
  IconSearch,
  IconHistory,
  IconPause,
  IconPlay,
  IconBolt,
} from "@douyinfe/semi-icons";
import {
  buildAdminScheduleInput,
  localScheduleDate,
} from "./schedule-payload.ts";
import type { AdminAction, AdminApi, Schedule } from "../../shared/types.ts";
import { pathName, when } from "../../shared/types.ts";

type ScheduleFilter = "all" | "enabled" | "paused" | "errors";
const scheduleFilters: ScheduleFilter[] = [
  "all",
  "enabled",
  "paused",
  "errors",
];

export function Schedules({
  schedules,
  apiCall,
  action,
  busy,
  openTasks,
}: {
  schedules: Schedule[];
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
  openTasks?: (id: string) => void;
}) {
  const { t, language, copy } = useTaskLabels();
  const [template, choose] = useState(false);
  const [review, setReview] = useState<{
    input: GoalScheduleInput;
    times: string[];
    requestId: string;
  }>();
  const [manual, run] = useState<{ row: Schedule; requestId: string }>();
  const [history, showHistory] = useState<Schedule>();
  const dryRun = copy("试运行", "Dry run");
  const steps = [copy("模板", "Template"), copy("计划", "Schedule"), dryRun];
  const step = template ? 0 : review ? 2 : 1;
  const display = (value: string) =>
    privateText(value)
      ? copy("敏感内容已隐藏", "Sensitive content hidden")
      : value;
  const templates: Partial<Schedule>[] = [
    { title: "", goal: "", enabled: true, acceptMode: "observe" },
    {
      title: copy("每日容量检查", "Daily disk capacity"),
      goal: copy(
        "只读检查可用空间，报告低于 15% 的磁盘。",
        "Check free space read-only and report disks below 15%."
      ),
      cron: "0 9 * * *",
      acceptMode: "observe",
      maxIterations: 3,
    },
    {
      title: copy("每周服务摘要", "Weekly service summary"),
      goal: copy(
        "只读汇总服务状态，列出异常与建议。",
        "Summarize service health read-only and list anomalies and recommendations."
      ),
      cron: "0 9 * * 1",
      acceptMode: "observe",
      maxIterations: 4,
    },
  ];
  const [draft, setDraft] = useState<Partial<Schedule> | null>(null);
  const [formError, setFormError] = useState("");
  const [repeat, setRepeat] = useState("once");
  function edit(row: Partial<Schedule>) {
    choose(false);
    setReview(undefined);
    setFormError("");
    setRepeat(row.cron ? "cron" : row.intervalMinutes ? "interval" : "once");
    setDraft(row);
  }
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ScheduleFilter>("all");

  const filtered = useMemo(() => {
    const normalized = search.trim().toLocaleLowerCase();
    return schedules.filter((schedule) => {
      const matchesText =
        !normalized ||
        schedule.title.toLocaleLowerCase().includes(normalized) ||
        String(schedule.goal).toLocaleLowerCase().includes(normalized);
      const matchesFilter =
        filter === "all" ||
        (filter === "enabled" && schedule.enabled) ||
        (filter === "paused" && !schedule.enabled) ||
        (filter === "errors" && Boolean(schedule.lastError));
      return matchesText && matchesFilter;
    });
  }, [filter, schedules, search]);

  function preview(fields: Record<string, unknown>) {
    if (!draft || busy) return;
    setFormError("");
    const values = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      if (value == null || value === false) continue;
      values.set(
        key,
        value instanceof Date
          ? localScheduleDate(value.toISOString())
          : value === true
            ? "on"
            : String(value)
      );
    }
    try {
      const input = buildAdminScheduleInput(values, draft);
      if (
        privateText(
          [input.title, input.goal, ...(input.criteria ?? [])].join("\n")
        )
      ) {
        setFormError(
          copy("请移除凭据后再试。", "Remove credentials before continuing.")
        );
        return;
      }
      setReview({
        input,
        times: planTimes(input, draft.id ? (draft as Schedule) : undefined),
        requestId: submissionId(),
      });
    } catch (error) {
      setFormError(t(errorMessage(error)));
    }
  }
  async function save() {
    if (!review || !draft || busy) return;
    const { input, requestId } = review;
    const saved = await action(async () => {
      try {
        const base = "/v1/schedules";
        const path = draft.id ? base + "/" + pathName(draft.id) : base;
        if (draft.id && (await apiCall(path)).updatedAt !== draft.updatedAt)
          throw new Error(
            copy(
              "计划已变化，请刷新后重试。",
              "Schedule changed. Refresh and try again."
            )
          );
        const result = await (draft.id
          ? apiCall(path, "PUT", input)
          : apiCall(path, "POST", { ...input, requestId }));
        if (
          !result.id ||
          (draft.id && result.id !== draft.id) ||
          result.title !== input.title ||
          result.goal !== input.goal
        )
          throw new Error(
            copy(
              "未能确认保存，请刷新核对。",
              "Save unconfirmed. Refresh to check."
            )
          );
      } catch (error) {
        setFormError(t(errorMessage(error)));
        throw error;
      }
    }, t("Schedule saved"));
    if (saved) {
      setDraft(null);
      setReview(undefined);
    }
  }

  const compact = useCompactTable(740);
  const columns = [
    {
      title: t("Name"),
      dataIndex: "title",
      render: (_value: unknown, row: Schedule) => (
        <>
          <span className="row-primary">{display(row.title)}</span>
          <span className="row-secondary">
            {privateText(row.goal)
              ? copy("敏感内容已隐藏", "Sensitive content hidden")
              : String(row.goal).slice(0, 110)}
          </span>
          <span className="row-secondary">
            {row.cron
              ? row.cron + " · " + row.timeZone
              : row.intervalMinutes
                ? copy("每 ", "Every ") +
                  row.intervalMinutes +
                  copy(" 分钟", " min")
                : t("Once")}{" "}
            ·{" "}
            {row.acceptMode === "observe" ? t("Observe only") : t("Automatic")}
          </span>
        </>
      ),
    },
    {
      title: t("State"),
      dataIndex: "enabled",
      render: (_value: unknown, row: Schedule) => (
        <div>
          <Tag color={row.enabled ? "green" : "grey"}>
            {row.enabled ? t("Enabled") : t("Paused")}
          </Tag>
          {row.lastError && (
            <span className="row-secondary error">
              {display(row.lastError)}
            </span>
          )}
        </div>
      ),
    },
    {
      title: t("Last attempt / status"),
      dataIndex: "lastRunAt",
      render: (_value: unknown, row: Schedule) => (
        <>
          <span>{when(row.lastRunAt, language)}</span>
          <span className="row-secondary">
            {row.dispatching
              ? t("Dispatching")
              : row.lastError
                ? t("Dispatch failed or skipped")
                : row.lastRunAt
                  ? t("Requested")
                  : t("Not run")}
          </span>
        </>
      ),
    },
    {
      title: t("Next run"),
      dataIndex: "nextRunAt",
      render: (_value: unknown, row: Schedule) => when(row.nextRunAt, language),
    },
    {
      title: t("Actions"),
      dataIndex: "id",
      width: 204,
      render: (_value: unknown, row: Schedule) => (
        <div
          className="row-actions schedule-actions"
          role="group"
          aria-label={display(row.title)}
        >
          <Button
            icon={<IconEdit />}
            aria-label={t("Edit")}
            title={t("Edit")}
            disabled={busy}
            size="small"
            theme="borderless"
            onClick={() => edit(row)}
          />
          <Button
            icon={row.enabled ? <IconPause /> : <IconPlay />}
            aria-label={t(row.enabled ? "Pause" : "Resume")}
            title={t(row.enabled ? "Pause" : "Resume")}
            disabled={busy}
            size="small"
            theme="borderless"
            onClick={() =>
              void action(
                () =>
                  apiCall(`/v1/schedules/${pathName(row.id)}`, "PATCH", {
                    enabled: !row.enabled,
                  }),
                row.enabled ? t("Schedule paused") : t("Schedule resumed")
              )
            }
          />
          <Button
            icon={<IconBolt />}
            aria-label={t("Run now")}
            title={t("Run now")}
            size="small"
            theme="borderless"
            type="primary"
            disabled={busy || Boolean(row.dispatching)}
            onClick={() => run({ row, requestId: submissionId() })}
          />
          <Button
            size="small"
            theme="borderless"
            icon={<IconHistory />}
            aria-label={copy("运行历史", "Run history")}
            title={copy("运行历史", "Run history")}
            onClick={() => showHistory(row)}
          />
          <Button
            icon={<IconDelete />}
            aria-label={t("Delete")}
            title={t("Delete")}
            disabled={busy}
            size="small"
            theme="borderless"
            type="danger"
            onClick={() =>
              Modal.confirm({
                title: t("Delete schedule?"),
                content:
                  display(row.title) +
                  " · " +
                  copy(
                    "删除计划不会停止正在运行的任务。",
                    "Deleting this schedule will not stop active runs."
                  ),
                okText: t("Delete"),
                cancelText: t("Cancel"),
                okType: "danger",
                onOk: () =>
                  action(
                    () =>
                      apiCall(`/v1/schedules/${pathName(row.id)}`, "DELETE"),
                    t("Schedule deleted")
                  ),
              })
            }
          />
        </div>
      ),
    },
  ] as const;
  const [name, state, previous, next, actions] = columns;
  const compactColumns = [
    {
      dataIndex: "id",
      render: (_: unknown, row: Schedule) => (
        <div className="schedule-summary">
          {name.render(_, row)}
          {state.render(_, row)}
          <div>
            {previous.title} · {previous.render(_, row)}
          </div>
          <div>
            {next.title} · {next.render(_, row)}
          </div>
          {actions.render(_, row)}
        </div>
      ),
    },
  ];

  return (
    <>
      <div className="toolbar">
        <div>
          <span>
            {t("Total")}: {filtered.length}
          </span>
        </div>
        <div className="toolbar-controls">
          <Input
            prefix={<IconSearch aria-hidden="true" />}
            showClear
            value={search}
            placeholder={t("Search schedules")}
            onChange={setSearch}
            aria-label={t("Search schedules")}
          />
          <Select
            value={filter}
            aria-label={t("Filter by status")}
            onChange={(value) => {
              const next = scheduleFilters.find((item) => item === value);
              if (next) setFilter(next);
            }}
          >
            <Select.Option value="all">{t("All statuses")}</Select.Option>
            <Select.Option value="enabled">{t("Enabled")}</Select.Option>
            <Select.Option value="paused">{t("Paused")}</Select.Option>
            <Select.Option value="errors">{t("With errors")}</Select.Option>
          </Select>
          <PageActions>
            <PageAction
              disabled={busy}
              label={t("New schedule")}
              icon={<IconPlus />}
              onClick={() => choose(true)}
            />
          </PageActions>
        </div>
      </div>
      <div className="table-wrap">
        <Table
          showHeader={!compact && filtered.length > 0}
          scroll={
            !compact && filtered.length ? { x: "max(100%, 680px)" } : undefined
          }
          rowKey="id"
          columns={compact ? compactColumns : [...columns]}
          dataSource={filtered}
          loading={busy}
          pagination={filtered.length > 8 ? { pageSize: 8 } : false}
          empty={
            <Empty
              description={
                schedules.length
                  ? t("No matching items")
                  : t("No schedules yet.")
              }
            />
          }
        />
      </div>
      {history && (
        <ScheduleHistory
          api={apiCall}
          row={history}
          close={() => showHistory(undefined)}
          openTasks={openTasks}
          busy={busy}
          action={action}
        />
      )}
      {manual && (
        <Modal
          visible
          title={t("Run now")}
          width="min(520px,94vw)"
          confirmLoading={busy}
          okButtonProps={{ disabled: busy }}
          okText={t("Run now")}
          cancelText={t("Cancel")}
          onCancel={() => {
            if (!busy) run(undefined);
          }}
          onOk={async () => {
            const { row, requestId } = manual;
            const ok = await action(async () => {
              const result = await apiCall(
                "/v1/schedules/" + pathName(row.id) + "/run",
                "POST",
                { requestId, expectedUpdatedAt: row.updatedAt }
              );
              if (result.id !== row.id || !result.lastSessionId)
                throw new Error(
                  copy(
                    "未确认运行，请核对历史。",
                    "Run unconfirmed. Check history."
                  )
                );
            }, t("Run requested"));
            if (ok) run(undefined);
          }}
        >
          <ScheduleReview api={apiCall} input={manual.row} />
        </Modal>
      )}
      <Modal
        centered
        visible={Boolean(draft) || template}
        title={draft?.id ? t("Edit schedule") : t("New schedule")}
        onCancel={() => {
          if (!busy) {
            setDraft(null);
            choose(false);
            setReview(undefined);
          }
        }}
        footer={
          template ? null : (
            <Space wrap spacing="tight" className="schedule-footer">
              <Button
                disabled={busy}
                type="tertiary"
                onClick={() => {
                  setDraft(null);
                  setReview(undefined);
                }}
              >
                {t("Cancel")}
              </Button>
              {review ? (
                <>
                  <PageAction
                    icon={<IconEdit />}
                    label={t("Edit")}
                    disabled={busy}
                    onClick={() => {
                      setReview(undefined);
                      setFormError("");
                    }}
                  />
                  <Button
                    icon={<IconSave />}
                    theme="solid"
                    disabled={busy}
                    loading={busy}
                    onClick={() => void save()}
                  >
                    {t("Save schedule")}
                  </Button>
                </>
              ) : (
                <Button
                  disabled={busy}
                  loading={busy}
                  form="schedule-editor"
                  htmlType="submit"
                  theme="solid"
                >
                  {dryRun}
                </Button>
              )}
            </Space>
          )
        }
        width="min(720px, 96vw)"
      >
        <div className="schedule-steps">
          <Steps type="basic" size="small" current={step}>
            {steps.map((title) => (
              <Steps.Step key={title} title={title} />
            ))}
          </Steps>
        </div>
        <div className="schedule-step-summary" role="status">
          {step + 1} / {steps.length} · {steps[step]}
        </div>
        {template && (
          <div className="schedule-review">
            <p>
              {copy(
                "定时触发独立于事件规则。模板默认只读，工具调用仍受运行时审批限制。",
                "Timers are independent of event rules. Templates start read-only. Runtime approvals still apply."
              )}
            </p>
            {templates.map((row, i) => (
              <Button
                className="schedule-choice"
                key={row.title}
                theme="borderless"
                type="tertiary"
                onClick={() => edit(row)}
              >
                {i === 0 ? (
                  <IconPlus />
                ) : i === 1 ? (
                  <IconCalendarClock />
                ) : (
                  <IconHistogram />
                )}
                <span>{row.title || copy("空白计划", "Blank schedule")}</span>
                <IconChevronRight />
              </Button>
            ))}
          </div>
        )}
        {review && (
          <ScheduleReview
            api={apiCall}
            input={review.input}
            times={review.times}
          />
        )}
        {formError && (
          <div role="alert">
            <Banner type="danger" description={formError} />
          </div>
        )}
        {draft && (
          <div hidden={!!review}>
            <Form
              key={draft.id ?? "new"}
              id="schedule-editor"
              trigger="blur"
              className="dialog-form"
              disabled={busy}
              onSubmit={preview}
            >
              <div className="field-wide">
                <Form.Input
                  field="title"
                  label={t("Name")}
                  initValue={draft.title}
                  rules={requiredField(t)}
                />
                <Form.TextArea
                  field="goal"
                  label={t("Goal")}
                  initValue={draft.goal}
                  rows={2}
                  rules={requiredField(t)}
                />
                <Form.TextArea
                  field="criteria"
                  label={t("Acceptance criteria, one per line")}
                  initValue={draft.criteria?.join("\n") ?? ""}
                  rows={2}
                />
              </div>
              <Form.DatePicker
                field="startAt"
                type="dateTime"
                format="yyyy-MM-dd HH:mm"
                style={{ width: "100%" }}
                label={t("First run")}
                initValue={new Date(localScheduleDate(draft.startAt))}
                validate={(v) =>
                  v instanceof Date && Number.isFinite(v.getTime())
                    ? ""
                    : t("Enter a valid first run time.")
                }
              />
              <Form.Select
                field="repeat"
                label={t("Repeat")}
                initValue={repeat}
                onChange={(value) => setRepeat(String(value))}
                optionList={[
                  { value: "once", label: t("Once") },
                  { value: "interval", label: t("Interval") },
                  { value: "cron", label: "Cron" },
                ]}
              />
              {repeat === "interval" && (
                <Form.Input
                  field="intervalMinutes"
                  label={t("Repeat interval in minutes")}
                  inputMode="numeric"
                  validate={(v) =>
                    Number.isInteger(Number(v)) &&
                    Number(v) >= 5 &&
                    Number(v) <= 525600
                      ? ""
                      : t("Interval must be an integer from 5 to 525600.")
                  }
                  initValue={draft.intervalMinutes?.toString()}
                />
              )}
              {repeat === "cron" && (
                <>
                  <Form.Input
                    field="cron"
                    label={t("Cron schedule")}
                    validate={(v) =>
                      fieldError(
                        t,
                        () => parseCron(v ?? ""),
                        "Invalid cron expression."
                      )
                    }
                    initValue={draft.cron ?? ""}
                    placeholder="0 3 * * *"
                  />
                  <Form.Input
                    field="timeZone"
                    validate={(v) =>
                      !v?.trim() || isValidTimeZone(v.trim())
                        ? ""
                        : t("Invalid time zone.")
                    }
                    label={t("Time zone")}
                    initValue={
                      draft.timeZone ??
                      Intl.DateTimeFormat().resolvedOptions().timeZone
                    }
                  />
                </>
              )}
              <Form.Input
                field="maxIterations"
                label={t("Maximum iterations")}
                inputMode="numeric"
                validate={(v) =>
                  !v?.trim() ||
                  (Number.isSafeInteger(Number(v)) && Number(v) > 0)
                    ? ""
                    : t("Maximum iterations must be a positive integer.")
                }
                initValue={draft.maxIterations?.toString()}
              />
              <Form.Select
                field="acceptMode"
                label={t("Run mode")}
                initValue={draft.acceptMode ?? "auto"}
                optionList={[
                  { value: "auto", label: t("Automatic") },
                  { value: "observe", label: t("Observe only") },
                ]}
              />
              <Form.Checkbox
                noLabel
                field="allowAsk"
                initValue={Boolean(draft.allowAsk)}
              >
                {t("Allow the worker to ask a question")}
              </Form.Checkbox>
              <Form.Checkbox
                noLabel
                field="reviewBeforeDone"
                initValue={Boolean(draft.reviewBeforeDone)}
              >
                {t("Require review before completion")}
              </Form.Checkbox>
            </Form>
          </div>
        )}
      </Modal>
    </>
  );
}

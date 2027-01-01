import { fieldError, requiredField } from "../../shared/validation.ts";
import {
  parseCron,
  isValidTimeZone,
} from "../../../../src/agent/orchestration/schedules/cron.ts";
import { useMemo, useState } from "react";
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
} from "@douyinfe/semi-ui-19";
import {
  IconEdit,
  IconDelete,
  IconSave,
  IconPlus,
  IconSearch,
} from "@douyinfe/semi-icons";
import {
  buildAdminScheduleInput,
  localScheduleDate,
} from "./schedule-payload.ts";
import type { AdminAction, AdminApi, Schedule } from "../../shared/types.ts";
import { pathName, when } from "../../shared/types.ts";
import { useAdminLocale } from "../../shared/locale.tsx";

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
}: {
  schedules: Schedule[];
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
}) {
  const { t, language } = useAdminLocale();
  const [draft, setDraft] = useState<Partial<Schedule> | null>(null);
  const [formError, setFormError] = useState("");
  const [repeat, setRepeat] = useState("once");
  function edit(row: Partial<Schedule>) {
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

  async function save(fields: Record<string, unknown>) {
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
    const saved = await action(async () => {
      try {
        const input = buildAdminScheduleInput(values, draft);
        return await (draft.id
          ? apiCall(`/v1/schedules/${pathName(draft.id)}`, "PUT", input)
          : apiCall("/v1/schedules", "POST", input));
      } catch (error) {
        setFormError(t(errorMessage(error)));
        throw error;
      }
    }, t("Schedule saved"));
    if (saved) setDraft(null);
  }

  const columns = [
    {
      title: t("Name"),
      dataIndex: "title",
      render: (_value: unknown, row: Schedule) => (
        <>
          <span className="row-primary">{row.title}</span>
          <span className="row-secondary">
            {String(row.goal).slice(0, 110)}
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
            <span className="row-secondary error">{row.lastError}</span>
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
      width: 245,
      render: (_value: unknown, row: Schedule) => (
        <div className="row-actions">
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
            disabled={busy}
            size="small"
            theme="light"
            onClick={() =>
              void action(
                () =>
                  apiCall(`/v1/schedules/${pathName(row.id)}`, "PATCH", {
                    enabled: !row.enabled,
                  }),
                row.enabled ? t("Schedule paused") : t("Schedule resumed")
              )
            }
          >
            {row.enabled ? t("Pause") : t("Resume")}
          </Button>
          <Button
            size="small"
            theme="light"
            type="primary"
            disabled={busy || Boolean(row.dispatching)}
            onClick={() =>
              void action(
                () =>
                  apiCall(`/v1/schedules/${pathName(row.id)}/run`, "POST", {}),
                t("Run requested")
              )
            }
          >
            {t("Run now")}
          </Button>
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
                content: row.title,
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
          <Button
            disabled={busy}
            type="primary"
            theme="solid"
            onClick={() => edit({ title: "", goal: "", enabled: true })}
            icon={<IconPlus />}
          >
            {t("New schedule")}
          </Button>
        </div>
      </div>
      <div className="table-wrap">
        <Table
          showHeader={filtered.length > 0}
          scroll={filtered.length ? { x: "max(100%, 680px)" } : undefined}
          rowKey="id"
          columns={columns}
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
      <Modal
        centered
        visible={Boolean(draft)}
        title={draft?.id ? t("Edit schedule") : t("New schedule")}
        onCancel={() => {
          if (!busy) setDraft(null);
        }}
        footer={
          <Space>
            <Button
              disabled={busy}
              type="tertiary"
              onClick={() => setDraft(null)}
            >
              {t("Cancel")}
            </Button>
            <Button
              icon={<IconSave />}
              disabled={busy}
              loading={busy}
              form="schedule-editor"
              htmlType="submit"
              theme="solid"
            >
              {t("Save schedule")}
            </Button>
          </Space>
        }
        width="min(720px, 96vw)"
      >
        {draft && (
          <Form
            key={draft.id ?? "new"}
            id="schedule-editor"
            trigger="blur"
            className="dialog-form"
            disabled={busy}
            onSubmit={save}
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
                !v?.trim() || (Number.isSafeInteger(Number(v)) && Number(v) > 0)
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
            {formError && (
              <Banner
                className="field-wide"
                type="danger"
                description={formError}
              />
            )}
          </Form>
        )}
      </Modal>
    </>
  );
}

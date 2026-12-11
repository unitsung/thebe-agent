import { useMemo, useState } from "react";
import { Button, Input, Modal, Select, Table, Tag } from "@douyinfe/semi-ui-19";
import { IconSearch } from "@douyinfe/semi-icons";
import type { GoalScheduleInput } from "../../../src/agent/schedules/types.ts";
import { buildAdminScheduleInput } from "./schedule-payload.ts";
import type { AdminAction, AdminApi, Schedule } from "../shared/types.ts";
import { pathName, when } from "../shared/types.ts";
import { useAdminLocale } from "../shared/locale.tsx";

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

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const input: GoalScheduleInput = buildAdminScheduleInput(
      new FormData(event.currentTarget),
      draft
    );
    const saved = await action(
      () =>
        draft.id
          ? apiCall(`/v1/schedules/${pathName(draft.id)}`, "PUT", input)
          : apiCall("/v1/schedules", "POST", input),
      t("Schedule saved")
    );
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
        <div className="state-stack">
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
          <Button size="small" theme="borderless" onClick={() => setDraft(row)}>
            {t("Edit")}
          </Button>
          <Button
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
            disabled={busy}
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
          >
            {t("Delete")}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      <div className="toolbar">
        <div>
          <p>{t("Manage recurring and one time jobs.")}</p>
          <span className="toolbar-count">
            {t("Total")}: {filtered.length}
          </span>
        </div>
        <div className="toolbar-controls">
          <Input
            prefix={<IconSearch />}
            showClear
            value={search}
            placeholder={`${t("Search")} ${t("Schedules").toLocaleLowerCase()}`}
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
            type="primary"
            theme="solid"
            onClick={() => setDraft({ title: "", goal: "", enabled: true })}
          >
            + {t("New schedule")}
          </Button>
        </div>
      </div>
      <div className="table-wrap">
        <Table
          rowKey="id"
          columns={columns}
          dataSource={filtered}
          loading={busy}
          pagination={{ pageSize: 8 }}
          empty={
            <p className="empty">
              {schedules.length
                ? t("No matching items")
                : t("No schedules yet.")}
            </p>
          }
        />
      </div>
      <Modal
        visible={Boolean(draft)}
        title={draft?.id ? t("Edit schedule") : t("New schedule")}
        onCancel={() => setDraft(null)}
        footer={null}
        width={720}
      >
        {draft && (
          <form className="dialog-form" onSubmit={(event) => void save(event)}>
            <label>
              {t("Name")}
              <input name="title" defaultValue={draft.title} required />
            </label>
            <label>
              {t("Goal")}
              <textarea name="goal" defaultValue={draft.goal} required />
            </label>
            <label>
              {t("Acceptance criteria, one per line")}
              <textarea
                name="criteria"
                defaultValue={draft.criteria?.join("\n") ?? ""}
              />
            </label>
            <label>
              {t("First run")}
              <input
                type="datetime-local"
                name="startAt"
                defaultValue={localDate(draft.startAt)}
                required
              />
            </label>
            <label>
              {t("Repeat interval in minutes")}
              <input
                name="intervalMinutes"
                type="number"
                min="5"
                defaultValue={draft.intervalMinutes}
                placeholder={t("Leave blank for one time")}
              />
            </label>
            <label>
              {t("Cron schedule")}
              <input
                name="cron"
                defaultValue={draft.cron ?? ""}
                placeholder="0 3 * * *"
              />
            </label>
            <label>
              {t("Time zone")}
              <input
                name="timeZone"
                defaultValue={
                  draft.timeZone ??
                  Intl.DateTimeFormat().resolvedOptions().timeZone
                }
              />
            </label>
            <label>
              {t("Maximum iterations")}
              <input
                name="maxIterations"
                type="number"
                min="1"
                defaultValue={draft.maxIterations ?? 8}
              />
            </label>
            <label>
              {t("Run mode")}
              <select
                name="acceptMode"
                defaultValue={draft.acceptMode ?? "auto"}
              >
                <option value="auto">{t("Automatic")}</option>
                <option value="observe">{t("Observe only")}</option>
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                name="allowAsk"
                defaultChecked={Boolean(draft.allowAsk)}
              />
              {t("Allow the worker to ask a question")}
            </label>
            <label className="check">
              <input
                type="checkbox"
                name="reviewBeforeDone"
                defaultChecked={Boolean(draft.reviewBeforeDone)}
              />
              {t("Require review before completion")}
            </label>
            <div className="dialog-actions">
              <Button theme="borderless" onClick={() => setDraft(null)}>
                {t("Cancel")}
              </Button>
              <Button
                type="primary"
                theme="solid"
                htmlType="submit"
                loading={busy}
              >
                {t("Save schedule")}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}

function localDate(value?: string) {
  const date = value ? new Date(value) : new Date(Date.now() + 300000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

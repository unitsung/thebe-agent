import { PageAction } from "../../shell/PageActions.tsx";
import {
  IconPlus,
  IconPlay,
  IconPause,
  IconRefresh,
  IconSave,
  IconEdit,
  IconDelete,
} from "@douyinfe/semi-icons";
import { useEffect, useState } from "react";
import {
  Button,
  Card,
  Form,
  Tag,
  Modal,
  SideSheet,
  Space,
} from "@douyinfe/semi-ui-19";
import { requiredField } from "../../shared/validation.ts";
import type { RecipeSchedule } from "../../../../src/agent/orchestration/schedules/recipe-schema.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { AdminApiError } from "../../shared/api.ts";
import { IncidentHistory } from "./IncidentHistory.tsx";
import {
  pathName,
  when,
  type AdminAction,
  type AdminApi,
} from "../../shared/types.ts";
import {
  inspectionInput,
  inspectionTarget,
  type Instance,
} from "./inspection-input.ts";

type Props = {
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
  updated?: Date;
};
const names = {
  container_list: "Container health",
  download_list: "Download queue",
  storage_space: "Free disk space",
};
const states = {
  passed: "All checks passed",
  anomaly: "Anomalies found",
  binding_changed: "Connection changed",
  assertion_failed: "Too few resources",
  window_limited: "Partial queue only",
  offline: "Offline",
  unauthorized: "Access denied",
  contract_drift: "Incompatible response",
  watching: "Low space under observation",
  capacity_unknown: "Capacity unavailable",
  mount_changed: "Check the mount",
};

function Evidence({
  row,
  apiCall,
}: {
  row: RecipeSchedule;
  apiCall: AdminApi;
}) {
  const { t, language } = useAdminLocale();
  const result = row.lastInspection;
  const [records, setRecords] = useState<string[]>();
  const [ticket, setTicket] = useState("");
  const ticketId = row.incident?.ticketId;
  return (
    <details>
      <summary>
        {t("Inspection details")} · {when(row.lastRunAt, language)}
      </summary>
      {result && (
        <>
          <p>
            {t("Resources checked")} {result.checked} · {t("Anomalies")}{" "}
            {result.anomalies}
            {result.windows?.length ? " · " + t("Partial queue only") : ""}
            {result.flags.includes("partial_offline")
              ? " · " + t("Incomplete coverage")
              : ""}
          </p>
          {result.volumes?.map((v) => (
            <p key={v.resource}>
              {v.resource.slice(0, 8)} · {v.availablePercent.toFixed(2)}% ·{" "}
              {v.availableBytes.toLocaleString(language)} /{" "}
              {v.totalBytes.toLocaleString(language)} B · {t("Low readings")}{" "}
              {v.lowReadings}
            </p>
          ))}
          {result.findings.slice(0, 10).map((f) => (
            <p key={f.resource}>
              {f.resource.slice(0, 8)} · {t(f.reason)}
            </p>
          ))}
        </>
      )}
      <div className="row-actions">
        {ticketId && (
          <Button
            onClick={async () => {
              try {
                const item = await apiCall("/v1/tickets/" + pathName(ticketId));
                setTicket(String(item.title ?? ""));
              } catch {
                setTicket(t("Unavailable"));
              }
            }}
          >
            {t("Ticket")} · {ticketId.slice(0, 8)}
          </Button>
        )}
        <Button
          onClick={async () => {
            try {
              const { entries } = await apiCall(
                "/v1/audit?method=schedule.inspect&limit=100"
              );
              if (!Array.isArray(entries)) throw new Error();
              setRecords(
                entries
                  .filter((e) => e.subjectId === row.id)
                  .slice(0, 10)
                  .map(
                    (e) =>
                      when(e.timestamp, language) +
                      " · " +
                      t(e.result === "ok" ? "Passed" : "Review required")
                  )
              );
            } catch {
              setRecords([t("Unavailable")]);
            }
          }}
        >
          {t("Recent audit")}
        </Button>
      </div>
      {ticket && <p>{ticket}</p>}
      {records &&
        (records.length ? (
          records.map((text, i) => <p key={i}>{text}</p>)
        ) : (
          <p>{t("No recent entries")}</p>
        ))}
    </details>
  );
}

export function Inspections({ apiCall, action, busy, updated }: Props) {
  const { t, language } = useAdminLocale();
  const [rows, setRows] = useState<RecipeSchedule[] | null>();
  const [instances, setInstances] = useState<Instance[] | null>();
  const [editing, setEditing] = useState<RecipeSchedule | null>();
  const [selected, setSelected] = useState("");
  const [capacity, setCapacity] = useState(false);
  const [reload, setReload] = useState(0);
  const [problem, setProblem] = useState("");
  const refresh = () => setReload((n) => n + 1);
  useEffect(() => {
    let active = true;
    void apiCall("/v1/schedules?kind=recipe")
      .then(({ schedules }) => {
        if (active)
          setRows(
            Array.isArray(schedules)
              ? schedules.filter((row) => row.kind === "recipe")
              : null
          );
      })
      .catch(() => {
        if (active) setRows(null);
      });
    void apiCall("/v1/instances")
      .then(({ instances }) => {
        if (active)
          setInstances(
            Array.isArray(instances) ? instances.filter(inspectionTarget) : null
          );
      })
      .catch(() => {
        if (active) setInstances(null);
      });
    return () => {
      active = false;
    };
  }, [apiCall, reload, updated]);
  const options = (instances ?? []).filter(
    (i) => !editing || inspectionTarget(i) === editing.recipe.capability
  );
  const target = options.find((i) => i.connectionRevision === selected);
  const prior = editing?.recipe;
  function edit(row: RecipeSchedule | null) {
    setEditing(row);
    setProblem("");
    setSelected(row?.recipe.connectionRevision ?? "");
    setCapacity(row?.recipe.capability === "storage_space");
  }
  const mutate = (
    path: string,
    method: string,
    body: unknown,
    message: string
  ) =>
    action(
      async () => {
        try {
          await apiCall(path, method, body);
        } catch (e) {
          if (e instanceof AdminApiError && e.status === 409) {
            refresh();
            throw new Error(
              t(
                e.code === "recipe_binding_changed"
                  ? "Refresh the connection and select it again"
                  : "Inspection conflict. Refresh and review the plan."
              )
            );
          }
          throw e;
        }
      },
      t(message),
      false
    ).then((ok) => {
      if (ok) refresh();
      else if (editing !== undefined) setProblem(t("Could not save settings."));
      return ok;
    });
  return (
    <Card
      title={t("Read-only inspections")}
      headerExtraContent={
        <div className="row-actions">
          <PageAction
            icon={<IconRefresh />}
            label={t("Refresh")}
            disabled={busy}
            onClick={refresh}
          />
          <PageAction
            icon={<IconPlus />}
            label={t("Add inspection")}
            disabled={busy || !instances?.length}
            onClick={() => edit(null)}
          />
        </div>
      }
    >
      <p>
        {t("No model is used. Manual checks can open tickets and send alerts.")}
      </p>
      {(rows === null || instances === null) && (
        <p role="alert">
          {t(
            rows === null
              ? "Inspection list unavailable"
              : "Instance list unavailable"
          )}{" "}
          <Button icon={<IconRefresh />} onClick={refresh}>
            {t("Retry")}
          </Button>
        </p>
      )}
      {instances?.length === 0 && (
        <p>{t("Configure a supported instance first")}</p>
      )}
      <SideSheet
        maskClosable={false}
        visible={editing !== undefined}
        title={
          editing ? t("Edit") + " · " + editing.title : t("Add inspection")
        }
        width="min(510px, 100vw)"
        onCancel={() => {
          if (!busy) setEditing(undefined);
        }}
        footer={
          <Space>
            <Button disabled={busy} onClick={() => setEditing(undefined)}>
              {t("Cancel")}
            </Button>
            <Button
              icon={<IconSave />}
              form="inspection-editor"
              htmlType="submit"
              theme="solid"
              loading={busy}
              disabled={busy || !target}
            >
              {t("Save")}
            </Button>
          </Space>
        }
      >
        {editing !== undefined && (
          <Form
            id="inspection-editor"
            key={editing?.id ?? "new"}
            disabled={busy}
            trigger="blur"
            onSubmit={async (values) => {
              if (!target) return;
              setProblem("");
              try {
                const data = new FormData();
                for (const [key, value] of Object.entries(values)) {
                  if (value != null) data.set(key, String(value));
                }
                const input = inspectionInput(
                  target,
                  data,
                  editing ?? undefined
                );
                if (
                  await mutate(
                    "/v1/schedules" +
                      (editing ? "/" + pathName(editing.id) : ""),
                    editing ? "PUT" : "POST",
                    input,
                    "Inspection saved"
                  )
                )
                  setEditing(undefined);
              } catch (error) {
                setProblem(
                  t(error instanceof Error ? error.message : "Invalid settings")
                );
              }
            }}
          >
            <Form.Input
              field="title"
              label={t("Title")}
              rules={requiredField(t)}
              maxLength={200}
              initValue={editing?.title}
            />
            <Form.Select
              key={selected && !target ? "stale" : "available"}
              field="instance"
              filter
              searchPosition="dropdown"
              label={t("Instance")}
              style={{ width: "100%" }}
              placeholder={t("Choose a configured instance")}
              rules={requiredField(t)}
              initValue={target?.connectionRevision}
              onChange={(value) => {
                const instance = options.find(
                  (i) => i.connectionRevision === value
                );
                if (!instance) return;
                setSelected(instance.connectionRevision);
                setCapacity(inspectionTarget(instance) === "storage_space");
              }}
              optionList={options.map((i) => ({
                value: i.connectionRevision,
                label: [
                  i.displayName,
                  i.instanceId.slice(-6),
                  t(names[inspectionTarget(i)!]),
                ].join(" · "),
              }))}
            />
            {selected && !target && (
              <p role="alert">
                {t("Refresh the connection and select it again")}
              </p>
            )}
            {editing?.cron ? (
              <span>
                {editing.cron} · {editing.timeZone}
              </span>
            ) : (
              <Form.InputNumber
                field="interval"
                label={t("Interval in minutes")}
                style={{ width: "100%" }}
                min={5}
                max={525600}
                precision={0}
                rules={
                  editing
                    ? undefined
                    : [{ required: true, message: t("Required field") }]
                }
                initValue={editing ? editing.intervalMinutes : 60}
              />
            )}
            {capacity ? (
              <>
                <Form.InputNumber
                  field="alert"
                  label={t("Alert below %")}
                  style={{ width: "100%" }}
                  min={0.01}
                  max={99.99}
                  step={0.01}
                  precision={2}
                  rules={[{ required: true, message: t("Required field") }]}
                  initValue={
                    prior?.capability === "storage_space"
                      ? prior.alertBelowPercent
                      : 10
                  }
                />
                <Form.InputNumber
                  field="recover"
                  label={t("Recover at %")}
                  style={{ width: "100%" }}
                  min={0.01}
                  max={100}
                  step={0.01}
                  precision={2}
                  rules={[{ required: true, message: t("Required field") }]}
                  initValue={
                    prior?.capability === "storage_space"
                      ? prior.recoverAtPercent
                      : 15
                  }
                />
                <Form.InputNumber
                  field="checks"
                  label={t("Consecutive checks")}
                  style={{ width: "100%" }}
                  min={1}
                  max={100}
                  precision={0}
                  rules={[{ required: true, message: t("Required field") }]}
                  initValue={
                    prior?.capability === "storage_space"
                      ? prior.consecutiveChecks
                      : 2
                  }
                />
              </>
            ) : (
              <Form.InputNumber
                field="minimum"
                label={t("Minimum checked")}
                style={{ width: "100%" }}
                min={0}
                precision={0}
                initValue={
                  prior && prior.capability !== "storage_space"
                    ? prior.minimumChecked
                    : undefined
                }
              />
            )}
            {problem && <p role="alert">{problem}</p>}
            {!editing && <p>{t("First check in five minutes")}</p>}
          </Form>
        )}
      </SideSheet>
      {rows === undefined ? (
        <p>{t("Loading")}</p>
      ) : rows?.length === 0 ? (
        <p>{t("No inspections yet")}</p>
      ) : null}
      {rows?.map((row) => {
        const { recipe } = row;
        const instance = instances?.find(
          (i) => i.instanceId === recipe.instanceId
        );
        const changed =
          instances &&
          instance?.connectionRevision !== recipe.connectionRevision;
        const base = "/v1/schedules/" + pathName(row.id);
        const status = row.lastInspection?.status;
        const recheck =
          !row.enabled &&
          !!row.lastRunAt &&
          !row.quarantined &&
          (!status ||
            status === "contract_drift" ||
            status === "binding_changed");
        const blocked = busy || !!row.dispatching;
        const runBlocked = blocked || !!row.quarantined || !!changed;
        const run = () =>
          mutate(base + "/run", "POST", {}, "Inspection completed");
        return (
          <article key={row.id} className="inspection-item">
            <div className="toolbar">
              <strong>{row.title}</strong>
              <Tag
                color={
                  row.quarantined || changed
                    ? "red"
                    : row.enabled
                      ? "green"
                      : "grey"
                }
              >
                {t(
                  row.quarantined
                    ? "Quarantined"
                    : changed
                      ? "Connection changed"
                      : row.enabled
                        ? "Enabled"
                        : "Paused"
                )}
              </Tag>
            </div>
            <p>
              {instance?.displayName} · {recipe.instanceId.slice(-6)} ·{" "}
              {t(names[recipe.capability])} ·{" "}
              {status ? t(states[status]) : t("Not checked")}
            </p>
            <p>
              {t("Next run")} · {when(row.nextRunAt, language)}
            </p>
            {(row.quarantined || changed) && (
              <p>
                {t(
                  "Repair the connection, edit and save, then run once before resuming."
                )}
              </p>
            )}
            <Evidence key={row.updatedAt} row={row} apiCall={apiCall} />
            <IncidentHistory
              row={row}
              apiCall={apiCall}
              action={action}
              blocked={runBlocked}
              run={run}
            />
            {recheck && (
              <p>{t("Run once to verify this inspection before resuming.")}</p>
            )}
            <div className="row-actions">
              <Button
                icon={<IconEdit />}
                theme="borderless"
                size="small"
                aria-label={t("Edit")}
                title={t("Edit")}
                disabled={blocked}
                onClick={() => edit(row)}
              />
              <Button
                disabled={runBlocked}
                onClick={() => void run()}
                icon={<IconRefresh />}
                size="small"
                theme="borderless"
                title={t("Run now")}
                aria-label={t("Run now")}
              />
              <Button
                theme="borderless"
                size="small"
                icon={row.enabled ? <IconPause /> : <IconPlay />}
                title={t(row.enabled ? "Pause" : "Resume")}
                aria-label={t(row.enabled ? "Pause" : "Resume")}
                disabled={
                  blocked ||
                  recheck ||
                  (!row.enabled && (!!row.quarantined || !!changed))
                }
                onClick={() =>
                  void mutate(
                    base,
                    "PATCH",
                    { enabled: !row.enabled },
                    row.enabled ? "Schedule paused" : "Schedule resumed"
                  )
                }
              />
              <Button
                icon={<IconDelete />}
                size="small"
                aria-label={t("Delete")}
                title={t("Delete")}
                disabled={blocked}
                type="danger"
                theme="borderless"
                onClick={() =>
                  Modal.confirm({
                    title: t("Delete schedule?"),
                    content: row.title,
                    okText: t("Delete"),
                    cancelText: t("Cancel"),
                    onOk: () =>
                      mutate(base, "DELETE", undefined, "Schedule deleted"),
                  })
                }
              />
            </div>
          </article>
        );
      })}
    </Card>
  );
}

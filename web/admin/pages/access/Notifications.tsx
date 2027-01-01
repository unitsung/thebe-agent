import { useEffect, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Empty,
  Input,
  Modal,
  Select,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import type { NotificationChannelInfo } from "../../../../src/agent/communication/notifications/channels.ts";
import type {
  NotificationSettings,
  NotificationTarget,
  NotificationTargetStatus,
} from "../../../../src/agent/communication/notifications/types.ts";
import type { AdminApi, AdminAction, Json } from "../../shared/types.ts";
import { when } from "../../shared/types.ts";
import { AdminApiError, apiOrigin } from "../../shared/api.ts";
import { testLinkOrigin } from "../../../../src/agent/communication/notifications/test-link.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { ChannelHistory, DeliveryResult } from "./ChannelHistory.tsx";
import { WechatAccount } from "./WechatAccount.tsx";
import { ChannelIcon } from "./ChannelIcon.tsx";
import { matchesOption, option } from "../../shared/options.tsx";

const path = "/v1/notifications/";
type Snapshot = {
  settings: NotificationSettings;
  channels: NotificationChannelInfo[];
  status: NotificationTargetStatus[];
};

async function loadTargets(api: AdminApi): Promise<Snapshot> {
  const [saved, catalog, state] = await Promise.all([
    api(path + "settings"),
    api(path + "channels"),
    api(path + "status"),
  ]);
  const settings = saved.settings as NotificationSettings;
  if (
    !Array.isArray(settings?.targets) ||
    !Array.isArray(catalog.channels) ||
    !Array.isArray(state.targets)
  ) {
    throw new Error("Invalid notification settings");
  }
  return { settings, channels: catalog.channels, status: state.targets };
}

export function Notifications({
  apiCall,
  action,
  busy,
  updatedAt,
}: {
  apiCall: AdminApi;
  action: AdminAction;
  busy: boolean;
  updatedAt?: Date | null;
}) {
  const { t, language } = useAdminLocale();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState<{
    target?: NotificationTarget;
    revision: string;
  }>();
  const [result, setResult] = useState<{ id: string; data: Json }>();
  const [trackReceipt, setTrackReceipt] = useState(false);
  const canTrack =
    apiOrigin() === location.origin &&
    !!testLinkOrigin(location.origin, location.host);
  useEffect(() => {
    let current = true;
    void loadTargets(apiCall)
      .then((data) => {
        if (current) {
          setSnapshot(data);
          setFailed(false);
        }
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [apiCall, revision, updatedAt]);

  function reload() {
    setRevision((value) => value + 1);
  }
  if (failed)
    return (
      <Card>
        <p>{t("Could not load notification targets.")}</p>
        <Button onClick={reload}>{t("Refresh data")}</Button>
      </Card>
    );
  if (!snapshot) return <p>{t("Loading")}</p>;
  const { settings, channels, status } = snapshot;
  const controls = { apiCall, action, busy: busy || !!editing, reload };
  async function save(targets: NotificationTarget[]) {
    return action(
      async () => {
        try {
          await apiCall(path + "settings", "PUT", {
            settings: {
              ...settings,
              targets,
              expectedUpdatedAt: editing?.revision ?? settings.updatedAt,
            },
          });
        } catch (error) {
          if (
            error instanceof AdminApiError &&
            error.code === "notification_settings_changed"
          ) {
            setEditing(undefined);
            reload();
          }
          throw error;
        }
        setResult(undefined);
        setEditing(undefined);
        reload();
      },
      t("Saved"),
      false
    );
  }

  function outcome(data: Json) {
    if (data.status === "sent" && data.ok === true)
      return t(
        "Provider accepted the test. Check the destination for receipt."
      );
    if (data.status === "unknown")
      return t("Result unknown. Check the destination before retrying.");
    if (data.status === "retry")
      return t("Temporarily unavailable. Test again later.");
    if (data.reason === "address_rejected")
      return t("Check the address and required fields.");
    return t("Rejected. Check credentials and destination permissions.");
  }

  return (
    <>
      <Card
        title={t("Notification targets")}
        headerExtraContent={
          <Button
            theme="solid"
            disabled={busy || !!editing}
            onClick={() => setEditing({ revision: settings.updatedAt })}
          >
            {t("Add target")}
          </Button>
        }
      >
        <p>
          {t(
            "Tests send one message immediately, even when a target is disabled or quiet hours are active."
          )}
        </p>
        {settings.targets.length > 0 && (
          <p>
            <Checkbox
              disabled={busy || !!editing || !canTrack}
              checked={trackReceipt}
              onChange={(event) => setTrackReceipt(!!event.target.checked)}
            >
              {t("Track the next test")}
            </Checkbox>{" "}
            <Typography.Text type="tertiary">
              {canTrack
                ? t(
                    "Shares this Core address with the recipient for a 15-minute test link. Automatic receipts require a connected receiver."
                  )
                : t(
                    "Tracking requires the admin page and Core on the same HTTPS or loopback origin."
                  )}
            </Typography.Text>
          </p>
        )}
        {settings.targets.length === 0 && (
          <Empty description={t("No notification targets yet.")} />
        )}
        {settings.targets.map((row) => {
          const stats = status.find((s) => s.targetId === row.id);
          const latest = stats?.latestTest;
          const info = channels.find((c) => c.id === row.channel.source);
          const replace = (target: NotificationTarget) =>
            settings.targets.map((item) =>
              item.id === row.id ? target : item
            );
          return (
            <div className="notification-target" key={row.id}>
              <div className="toolbar">
                <div>
                  <Typography.Text strong>
                    <ChannelIcon source={row.channel.source} />
                    {row.label || row.id}
                  </Typography.Text>{" "}
                  · {t(info?.label ?? row.channel.source)}{" "}
                  <Tag color={row.enabled ? "green" : "grey"}>
                    {t(row.enabled ? "Enabled" : "Disabled")}
                  </Tag>
                  {row.reports?.map((period) => (
                    <Tag key={period}>
                      {t(period === "daily" ? "Daily report" : "Weekly report")}
                    </Tag>
                  ))}
                </div>
                <div className="row-actions">
                  <Button
                    disabled={busy || !!editing}
                    onClick={() =>
                      void action(
                        async () => {
                          setResult(undefined);
                          setTrackReceipt(false);
                          const data = await apiCall(path + "test", "POST", {
                            targetId: row.id,
                            ...(canTrack && trackReceipt
                              ? { trackReceipt: true }
                              : {}),
                          });
                          setResult({ id: row.id, data });
                          reload();
                        },
                        "",
                        false
                      )
                    }
                  >
                    {t(
                      latest?.status === "failed" ? "Retry test" : "Send test"
                    )}
                  </Button>
                  <Button
                    disabled={busy || !!editing}
                    onClick={() =>
                      void save(replace({ ...row, enabled: !row.enabled }))
                    }
                  >
                    {t(row.enabled ? "Disable" : "Enable")}
                  </Button>
                  {info && (
                    <Button
                      disabled={busy || !!editing}
                      onClick={() =>
                        setEditing({
                          target: row,
                          revision: settings.updatedAt,
                        })
                      }
                    >
                      {t("Edit")}
                    </Button>
                  )}
                  <Button
                    type="danger"
                    theme="borderless"
                    disabled={busy || !!editing}
                    onClick={() =>
                      Modal.confirm({
                        title: t("Remove this notification target?"),
                        content: row.label || row.id,
                        okText: t("Remove"),
                        cancelText: t("Cancel"),
                        okType: "danger",
                        onOk: () =>
                          save(
                            settings.targets.filter(
                              (item) => item.id !== row.id
                            )
                          ),
                      })
                    }
                  >
                    {t("Remove")}
                  </Button>
                </div>
              </div>
              {stats && (
                <p>
                  {t("Pending")} {stats.pending} · {t("Failed")} {stats.dropped}{" "}
                  · {t("Unknown")} {stats.unknown} · {t("Last accepted")}{" "}
                  {when(stats.lastSentAt, language)}
                </p>
              )}
              {latest?.transport === "channel" && (
                <>
                  <Typography.Text strong>{t("Latest test")}</Typography.Text>
                  <DeliveryResult row={latest} controls={controls} />
                </>
              )}
              {result?.id === row.id &&
                (!latest || result.data.eventId !== latest.eventId) && (
                  <p role="status">
                    {outcome(result.data)}{" "}
                    {result.data.recorded === false &&
                      t(
                        "Core could not save this test. Check the destination before retrying."
                      )}
                  </p>
                )}
            </div>
          );
        })}
      </Card>
      {editing && (
        <TargetForm
          apiCall={apiCall}
          action={action}
          reload={reload}
          key={editing.target?.id ?? "new"}
          target={editing.target}
          channels={channels}
          busy={busy}
          cancel={() => setEditing(undefined)}
          save={(target) =>
            save(
              !editing.target
                ? [...settings.targets, target]
                : settings.targets.map((row) =>
                    row.id === target.id ? target : row
                  )
            )
          }
        />
      )}
      <ChannelHistory targets={settings.targets} controls={controls} />
    </>
  );
}

function TargetForm({
  target,
  channels,
  save,
  cancel,
  busy,
  action,
  reload,
  apiCall,
}: {
  apiCall: AdminApi;
  action: AdminAction;
  reload: () => void;
  target?: NotificationTarget;
  channels: NotificationChannelInfo[];
  save: (target: NotificationTarget) => Promise<boolean>;
  cancel: () => void;
  busy: boolean;
}) {
  const { t, language } = useAdminLocale();
  const [source, setSource] = useState(
    target?.channel.source ?? (language === "zh-CN" ? "wecom" : "slack")
  );
  const [label, setLabel] = useState(target?.label ?? "");
  const [reports, setReports] = useState(target?.reports ?? []);
  const reportsAllowed =
    target?.minPriority !== "critical" &&
    (!target ||
      target.categories === "all" ||
      target.categories.includes("completed"));
  const [fields, setFields] = useState<Record<string, string>>(
    target?.channel.address ?? {}
  );
  const info = channels.find((c) => c.id === source) ?? channels[0];
  if (!info) return null;
  const missing = info.addressFields.some(
    (field) => field.required && !fields[field.key]?.trim()
  );
  return (
    <Card title={t(target ? "Edit target" : "Add target")}>
      {(source === "telegram" || source === "smtp") && (
        <Credentials
          apiCall={apiCall}
          key={source}
          source={source}
          action={action}
          busy={busy}
          reload={reload}
        />
      )}
      <form
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault();
          if (missing || !info.available || busy) return;
          const id =
            target?.id ??
            "target-" + crypto.getRandomValues(new Uint32Array(3)).join("-");
          const address = Object.fromEntries(
            Object.entries(fields).filter(([, value]) => value.trim())
          );
          void save({
            ...target,
            id,
            label: label.trim() || info.label,
            channel: {
              source: info.id,
              thread: target?.channel.thread ?? id,
              address,
            },
            categories: target?.categories ?? "all",
            reports,
            enabled: target?.enabled ?? false,
          });
        }}
      >
        <label>
          {t("Channel")}
          <Select
            style={{ width: "100%" }}
            aria-label={t("Channel")}
            disabled={!!target || busy}
            value={info.id}
            filter={matchesOption}
            searchPosition="dropdown"
            searchPlaceholder={t("Search channels")}
            optionList={channels.map((c) =>
              option(c.id, t(c.label), <ChannelIcon source={c.id} />, c.label)
            )}
            onChange={(value) => {
              setSource(String(value));
              setFields({});
            }}
          />
        </label>
        <label>
          {t("Name")}
          <Input
            aria-label={t("Name")}
            value={label}
            placeholder={info.label}
            maxLength={100}
            onChange={setLabel}
          />
        </label>
        {!info.available && (
          <div className="field-wide">
            <Banner
              closeIcon={null}
              type="warning"
              description={t(info.setup ?? "Unavailable")}
            />
          </div>
        )}
        {source === "wechat" && info.available ? (
          <WechatAccount
            api={apiCall}
            value={fields.accountId}
            onChange={(accountId) => setFields({ accountId })}
          />
        ) : (
          info.addressFields.map((field) => (
            <label key={field.key}>
              {t(field.label)}
              {field.required ? " *" : ""}
              <Input
                aria-label={t(field.label)}
                type={field.secret ? "password" : "text"}
                autoComplete="off"
                value={fields[field.key] ?? ""}
                placeholder={field.placeholder}
                onChange={(value) =>
                  setFields((values) => ({ ...values, [field.key]: value }))
                }
              />
            </label>
          ))
        )}
        <div className="field-wide">
          <div className="row-actions">
            {(["daily", "weekly"] as const).map((period) => (
              <Checkbox
                key={period}
                disabled={busy || !reportsAllowed}
                checked={reports.includes(period)}
                onChange={(event) =>
                  setReports(
                    event.target.checked
                      ? [...reports, period]
                      : reports.filter((p) => p !== period)
                  )
                }
              >
                {t(period === "daily" ? "Daily report" : "Weekly report")}
              </Checkbox>
            ))}
          </div>
          <Typography.Text type="tertiary">
            {t(
              reportsAllowed
                ? "Send operation totals at 00:00 UTC daily or on Mondays. Quiet hours apply."
                : "Reports require normal priority and the completed category."
            )}
          </Typography.Text>
        </div>
        {!target && (
          <p className="field-wide">
            {t(
              "New targets start disabled. Send a test, then enable the target to receive all categories."
            )}
          </p>
        )}
        <div className="form-actions">
          <Button
            htmlType="submit"
            theme="solid"
            disabled={busy || missing || !info.available}
          >
            {t("Save")}
          </Button>
          <Button disabled={busy} onClick={cancel}>
            {t("Cancel")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function Credentials({
  source,
  apiCall,
  busy,
  action,
  reload,
}: {
  source: "telegram" | "smtp";
  apiCall: AdminApi;
  busy: boolean;
  action: AdminAction;
  reload: () => void;
}) {
  const { t } = useAdminLocale();
  const [values, setValues] = useState<Record<string, string>>({});
  const fields =
    source === "smtp"
      ? [
          {
            key: "url",
            label: "SMTP URL",
            placeholder: "smtps://user:password@mail.example.com:465",
          },
          {
            key: "from",
            label: "From address",
            placeholder: "thebe@example.com",
          },
        ]
      : [{ key: "botToken", label: "Bot token", placeholder: "123456:ABC…" }];
  const ready = fields.every((field) => values[field.key]?.trim());
  return (
    <details className="notification-target">
      <summary>{t("Server credentials")}</summary>
      <p>
        {t(
          "These credentials apply to all targets on this channel. Saving replaces the current values."
        )}
      </p>
      <form
        className="form-grid"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready || busy) return;
          void action(
            async () => {
              const { config } = await apiCall(path + "config");
              if (
                !config ||
                typeof config !== "object" ||
                Array.isArray(config)
              )
                throw new Error(t("Unavailable"));
              await apiCall(path + "config", "PUT", {
                config: { ...config, [source]: values },
              });
              setValues({});
              reload();
            },
            t("Credentials saved"),
            false
          );
        }}
      >
        {fields.map((field) => (
          <label key={field.key}>
            {t(field.label)}
            <Input
              aria-label={t(field.label)}
              autoComplete="off"
              type={field.key === "from" ? "text" : "password"}
              value={values[field.key] ?? ""}
              placeholder={field.placeholder}
              onChange={(v) => setValues((old) => ({ ...old, [field.key]: v }))}
            />
          </label>
        ))}
        <div className="form-actions">
          <Button htmlType="submit" disabled={busy || !ready}>
            {t("Save credentials")}
          </Button>
        </div>
      </form>
    </details>
  );
}

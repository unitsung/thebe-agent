import {
  IconRefresh,
  IconKey,
  IconPlus,
  IconEdit,
  IconDelete,
  IconSave,
  IconPlay,
  IconSetting,
  IconPause,
  IconSend,
} from "@douyinfe/semi-icons";
import { useEffect, useState } from "react";
import {
  Form,
  Banner,
  Button,
  Card,
  Checkbox,
  Empty,
  Input,
  Modal,
  Select,
  SideSheet,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import type { NotificationChannelInfo } from "../../../../src/agent/communication/notifications/channels.ts";
import type { NotificationChannelConfigGroup } from "../../../../src/agent/communication/notifications/channel-config.ts";
import {
  GlobalRouting,
  RoutePreview,
  TargetRouting,
  useCopy,
  type TargetPolicy,
} from "./NotificationPolicy.tsx";
import {
  allowsReport,
  prepareTest,
  submitTest,
  validMinutes,
  validQuiet,
  type TestRequest,
} from "./notification-actions.ts";
import type {
  NotificationSettings,
  NotificationTarget,
  NotificationTargetStatus,
} from "../../../../src/agent/communication/notifications/types.ts";
import type { AdminApi, AdminAction, Json } from "../../shared/types.ts";
import { when } from "../../shared/types.ts";
import { AdminApiError, apiOrigin, errorMessage } from "../../shared/api.ts";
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
  groups: NotificationChannelConfigGroup[];
};

async function loadTargets(api: AdminApi): Promise<Snapshot> {
  const [saved, catalog, state, credentials] = await Promise.all([
    api(path + "settings"),
    api(path + "channels"),
    api(path + "status"),
    api(path + "config").catch(() => undefined),
  ]);
  const settings = saved.settings as NotificationSettings;
  if (
    !Array.isArray(settings?.targets) ||
    !Array.isArray(catalog.channels) ||
    !Array.isArray(state.targets)
  ) {
    throw new Error("Invalid notification settings");
  }
  return {
    settings,
    channels: catalog.channels,
    status: state.targets,
    groups: Array.isArray(credentials?.fields) ? credentials.fields : [],
  };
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
    error?: string;
    conflict?: boolean;
  }>();
  const [result, setResult] = useState<{ id: string; data: Json }>();
  const [trackReceipt, setTrackReceipt] = useState(false);
  const copy = useCopy();
  const [defaults, setDefaults] = useState<NotificationSettings>();
  const [preview, showPreview] = useState(false);
  const [review, showReview] = useState<{
    target: NotificationTarget;
    request: TestRequest;
  }>();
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
  if (failed && !editing)
    return (
      <Card>
        <p>{t("Could not load notification targets.")}</p>
        <Button
          icon={<IconRefresh />}
          aria-label={t("Refresh data")}
          title={t("Refresh data")}
          onClick={reload}
        />
      </Card>
    );
  if (!snapshot) return <p>{t("Loading")}</p>;
  const { settings, channels, status } = snapshot;
  const controls = { apiCall, action, busy: busy || !!editing, reload };
  async function save(targets: NotificationTarget[], base = settings) {
    return action(
      async () => {
        try {
          const response = await apiCall(path + "settings", "PUT", {
            settings: {
              ...base,
              targets,
              expectedUpdatedAt: editing?.revision ?? base.updatedAt,
            },
          });
          const saved = response.settings as NotificationSettings | undefined;
          if (
            typeof saved?.updatedAt !== "string" ||
            saved.updatedAt === base.updatedAt ||
            !Array.isArray(saved.targets)
          )
            throw new Error(
              copy(
                "未确认保存结果，请刷新。",
                "Save unconfirmed. Refresh to check."
              )
            );
        } catch (error) {
          const conflict =
            error instanceof AdminApiError &&
            error.code === "notification_settings_changed";
          if (editing) {
            setEditing({ ...editing, error: errorMessage(error), conflict });
          } else if (conflict) {
            setDefaults(undefined);
            reload();
          }
          throw error;
        }
        setResult(undefined);
        setDefaults(undefined);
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
  function reviewTest(target: NotificationTarget) {
    void action(
      async () => {
        try {
          const request = await prepareTest(
            apiCall,
            settings,
            target,
            canTrack && trackReceipt
          );
          showReview({ target, request });
        } catch {
          reload();
          throw new Error(
            copy(
              "无法核对目标，请刷新并检查渠道配置和 Core 版本。",
              "Cannot verify target. Refresh and check the channel and Core version."
            )
          );
        }
      },
      "",
      false
    );
  }
  function sendTest(request: TestRequest) {
    return action(
      async () => {
        showReview(undefined);
        setResult(undefined);
        setTrackReceipt(false);
        try {
          const data = await submitTest(apiCall, request);
          setResult({ id: request.targetId, data });
        } catch (error) {
          if (
            error instanceof AdminApiError &&
            error.code === "notification_settings_changed"
          )
            throw new Error(
              copy(
                "目标已更改，没有发送。请重新核对。",
                "Target changed. Nothing sent. Review the current settings."
              )
            );
          throw new Error(
            t("Result unknown. Check the destination before retrying.")
          );
        } finally {
          reload();
        }
      },
      "",
      false
    );
  }
  const previewLabel = copy("投递试运行", "Preview routing");
  const defaultsLabel = copy("全局投递规则", "Delivery defaults");

  return (
    <>
      <Card
        title={t("Notification targets")}
        headerExtraContent={
          <div className="row-actions">
            <Button
              icon={<IconRefresh />}
              aria-label={t("Refresh data")}
              title={t("Refresh data")}
              disabled={busy}
              onClick={reload}
            />
            <Button
              icon={<IconPlay />}
              aria-label={previewLabel}
              title={previewLabel}
              disabled={busy || !settings.targets.length}
              onClick={() => showPreview(true)}
            />
            <Button
              icon={<IconSetting />}
              aria-label={defaultsLabel}
              title={defaultsLabel}
              disabled={busy}
              onClick={() => setDefaults(settings)}
            />
            <Button
              theme="solid"
              disabled={busy || !!editing}
              icon={<IconPlus />}
              title={t("Add target")}
              aria-label={t("Add target")}
              onClick={() => setEditing({ revision: settings.updatedAt })}
            />
          </div>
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
          const testLabel = t(
            latest?.status === "failed" ? "Retry test" : "Send test"
          );
          const toggleLabel = t(row.enabled ? "Disable" : "Enable");
          const replace = (target: NotificationTarget) =>
            settings.targets.map((item) =>
              item.id === row.id ? target : item
            );
          return (
            <div
              className="notification-target"
              key={row.id}
              data-target-id={row.id}
            >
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
                    icon={<IconSend />}
                    aria-label={testLabel}
                    title={testLabel}
                    disabled={busy || !!editing || !info?.available}
                    onClick={() => reviewTest(row)}
                  />
                  <Button
                    icon={row.enabled ? <IconPause /> : <IconPlay />}
                    aria-label={toggleLabel}
                    title={toggleLabel}
                    disabled={
                      busy || !!editing || (!row.enabled && !info?.available)
                    }
                    onClick={() =>
                      Modal.confirm({
                        title: toggleLabel,
                        content: row.label || row.id,
                        okText: toggleLabel,
                        cancelText: t("Cancel"),
                        onOk: () =>
                          save(replace({ ...row, enabled: !row.enabled })),
                      })
                    }
                  />
                  {info && (
                    <Button
                      icon={<IconEdit />}
                      aria-label={t("Edit")}
                      title={t("Edit")}
                      disabled={busy || !!editing}
                      onClick={() =>
                        setEditing({
                          target: row,
                          revision: settings.updatedAt,
                        })
                      }
                    />
                  )}
                  <Button
                    icon={<IconDelete />}
                    aria-label={t("Remove")}
                    title={t("Remove")}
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
                  />
                </div>
              </div>
              {!info?.available && (
                <Typography.Text type="warning">
                  {t(info?.setup ?? "Unavailable")}
                </Typography.Text>
              )}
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
      {preview && (
        <RoutePreview
          api={apiCall}
          settings={settings}
          close={() => showPreview(false)}
        />
      )}
      {defaults && (
        <GlobalRouting
          settings={defaults}
          busy={busy}
          save={(value) => save(value.targets, value)}
          close={() => setDefaults(undefined)}
        />
      )}
      {review && (
        <Modal
          visible
          title={t("Send test")}
          okText={t("Send test")}
          cancelText={t("Cancel")}
          onOk={() => sendTest(review.request)}
          onCancel={() => showReview(undefined)}
        >
          <strong>
            {review.target.label || review.target.id} ·{" "}
            {review.target.channel.source} · {review.target.id}
          </strong>
          <p>
            {t(
              "Tests send one message immediately, even when a target is disabled or quiet hours are active."
            )}
          </p>
          {review.request.trackReceipt && (
            <p>
              {t(
                "Shares this Core address with the recipient for a 15-minute test link. Automatic receipts require a connected receiver."
              )}
            </p>
          )}
        </Modal>
      )}
      {editing && (
        <TargetForm
          apiCall={apiCall}
          action={action}
          reload={reload}
          key={editing.target?.id ?? "new"}
          target={editing.target}
          error={editing.error}
          conflict={editing.conflict}
          channels={channels}
          groups={snapshot.groups}
          busy={busy}
          cancel={() => {
            if (editing.conflict || failed) reload();
            setEditing(undefined);
          }}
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
  error,
  conflict,
  channels,
  groups,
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
  error?: string;
  conflict?: boolean;
  channels: NotificationChannelInfo[];
  groups: NotificationChannelConfigGroup[];
  save: (target: NotificationTarget) => Promise<boolean>;
  cancel: () => void;
  busy: boolean;
}) {
  const { t, language } = useAdminLocale();
  const [source, setSource] = useState(
    target?.channel.source ?? (language === "zh-CN" ? "wecom" : "slack")
  );
  const [label, setLabel] = useState(target?.label ?? "");
  const [credentialsOpen, setCredentialsOpen] = useState(false);
  const [reports, setReports] = useState(target?.reports ?? []);
  const [policy, setPolicy] = useState<TargetPolicy>({
    categories: target?.categories ?? "all",
    minPriority: target?.minPriority,
    digest: target?.digest,
    quietHours: target?.quietHours,
  });
  const reportsAllowed = allowsReport(policy.categories, policy.minPriority);
  const group = groups.find((item) => item.id === source);
  const [fields, setFields] = useState<Record<string, string>>(
    target?.channel.address ?? {}
  );
  const info = channels.find((c) => c.id === source) ?? channels[0];
  if (!info) return null;
  const missing =
    !validQuiet(policy.quietHours) ||
    !policy.categories.length ||
    (!!policy.digest &&
      (!validMinutes(policy.digest.windowMinutes) ||
        !policy.digest.categories.length)) ||
    (!reportsAllowed && !!reports.length) ||
    info.addressFields.some(
      (field) => field.required && !fields[field.key]?.trim()
    );
  return (
    <SideSheet
      visible
      title={t(target ? "Edit target" : "Add target")}
      width="min(540px, 100vw)"
      maskClosable={false}
      closeOnEsc={!credentialsOpen && !busy}
      onCancel={() => {
        if (!busy && !credentialsOpen) cancel();
      }}
    >
      {credentialsOpen && group && (
        <Credentials
          close={() => setCredentialsOpen(false)}
          apiCall={apiCall}
          key={source}
          group={group}
          action={action}
          busy={busy}
          reload={reload}
        />
      )}
      <Form
        className="form-grid"
        onSubmit={() => {
          if (missing || !info.available || busy || conflict) return;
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
            ...policy,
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
        {group && (
          <div className="field-wide">
            <Button
              htmlType="button"
              disabled={busy}
              icon={<IconKey />}
              onClick={() => setCredentialsOpen(true)}
            >
              {t("Server credentials")}
            </Button>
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
        <TargetRouting value={policy} change={setPolicy} />
        <div className="field-wide">
          <div className="row-actions">
            {(["daily", "weekly"] as const).map((period) => (
              <Checkbox
                key={period}
                disabled={
                  busy || (!reportsAllowed && !reports.includes(period))
                }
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
        {error && (
          <div className="field-wide">
            <Banner type="danger" closeIcon={null} description={t(error)} />
          </div>
        )}
        <div className="form-actions">
          <Button
            icon={<IconSave />}
            htmlType="submit"
            theme="solid"
            disabled={busy || missing || !info.available || conflict}
          >
            {t("Save")}
          </Button>
          <Button htmlType="button" disabled={busy} onClick={cancel}>
            {t("Cancel")}
          </Button>
        </div>
      </Form>
    </SideSheet>
  );
}

function Credentials({
  close,
  group,
  apiCall,
  busy,
  action,
  reload,
}: {
  group: NotificationChannelConfigGroup;
  close: () => void;
  apiCall: AdminApi;
  busy: boolean;
  action: AdminAction;
  reload: () => void;
}) {
  const { t } = useAdminLocale();
  const copy = useCopy();
  const { id: source, fields } = group;
  const [saved, loaded] = useState<{
    revision: string;
    config: Record<string, Record<string, string>>;
  }>();
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  useEffect(() => {
    let active = true;
    void apiCall(path + "config")
      .then(({ config, revision }) => {
        if (!active) return;
        if (
          !config ||
          typeof config !== "object" ||
          Array.isArray(config) ||
          typeof revision !== "string" ||
          !revision
        )
          throw new Error();
        loaded({
          config: config as Record<string, Record<string, string>>,
          revision,
        });
      })
      .catch(() => {
        if (active) setError(t("Unavailable"));
      });
    return () => {
      active = false;
    };
  }, [apiCall, t]);
  const current = saved?.config[source] ?? {};
  const changed = Object.fromEntries(
    Object.entries(values).filter(([, value]) => value.trim())
  );
  const ready =
    !!saved &&
    !!Object.keys(changed).length &&
    fields.every(
      (field) =>
        !(
          (field.secret && current[field.key]) ||
          source === "telegram" ||
          source === "smtp"
        ) ||
        changed[field.key] ||
        (!field.secret && current[field.key])
    );
  return (
    <Modal
      visible
      title={t("Server credentials") + " · " + t(group.label)}
      width="min(440px, calc(100vw - 32px))"
      footer={null}
      onCancel={() => {
        if (!busy) close();
      }}
    >
      <p>
        {t(
          "These credentials apply to all targets on this channel. Saving replaces the current values."
        )}
      </p>
      <p>
        {copy(
          "保存时需重新填写已配置的密钥。其他留空字段保持不变。",
          "Re-enter configured secrets to save. Other blank fields keep their current values."
        )}
      </p>
      <Form
        className="form-grid"
        onSubmit={() => {
          if (!ready || busy || !saved) return;
          setError(undefined);
          void action(
            async () => {
              try {
                const result = await apiCall(path + "config", "PUT", {
                  config: {
                    ...saved.config,
                    [source]: { ...current, ...changed },
                  },
                  expectedRevision: saved.revision,
                });
                if (
                  !result.config ||
                  typeof result.config !== "object" ||
                  !Object.hasOwn(result.config, source) ||
                  !result.revision ||
                  result.revision === saved.revision
                )
                  throw new Error();
              } catch {
                const message = copy(
                  "无法确认凭据已保存，请关闭并重新核对。",
                  "Save unconfirmed. Close and review current credentials."
                );
                setError(message);
                throw new Error(message);
              }
              close();
              reload();
            },
            t("Credentials saved"),
            false
          );
        }}
      >
        {fields.map((field) => (
          <label className="field-wide" key={field.key}>
            {t(field.label)}
            <Input
              aria-label={t(field.label)}
              autoComplete="off"
              type={field.secret ? "password" : "text"}
              disabled={!saved || busy}
              value={values[field.key] ?? ""}
              placeholder={
                current[field.key]
                  ? field.secret
                    ? copy("已配置，请重新输入", "Configured, re-enter to save")
                    : current[field.key]
                  : field.placeholder
              }
              onChange={(v) => setValues((old) => ({ ...old, [field.key]: v }))}
            />
          </label>
        ))}
        {error && (
          <div className="field-wide">
            <Banner type="danger" closeIcon={null} description={t(error)} />
          </div>
        )}
        <div className="form-actions">
          <Button htmlType="button" disabled={busy} onClick={close}>
            {t("Cancel")}
          </Button>
          <Button
            theme="solid"
            icon={<IconSave />}
            htmlType="submit"
            disabled={busy || !ready}
          >
            {t("Save credentials")}
          </Button>
        </div>
      </Form>
    </Modal>
  );
}

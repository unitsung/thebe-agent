import React, { useEffect, useState } from "react";
import {
  Banner,
  Button,
  Checkbox,
  Collapse,
  Descriptions,
  Empty,
  IconEdit,
  IconPlus,
  IconRefresh,
  IconSend,
  Input,
  Select,
  Tag,
  Typography,
} from "../semi/index.ts";
import { useI18n } from "../i18n/index.ts";
import type { AgentClient } from "../lib/agent-client.ts";
import {
  channelFieldLabel,
  channelLabel,
  channelText,
} from "../lib/notification-channels-i18n.ts";
import {
  ConfirmButton,
  DialogForm,
  Feedback,
  Field,
  Loaded,
  LoaderNotice,
  QuietHoursFields,
  Section,
  Switch,
  useAction,
  useLoader,
  type Loader,
} from "./ui.tsx";
import {
  CATEGORIES,
  PRIORITIES,
  applyConfigEdits,
  buildTargetFromForm,
  categoriesSummary,
  categoryLabel,
  describeTestResult,
  type ChannelCatalogEntry,
  type NotificationTargetLike,
  type QuietHoursInput,
  type QuietHoursValue,
  type TargetForm as TargetFormValues,
  devicePlatformLabel,
  emptyTargetForm,
  formFromTarget,
  formatPushStatusValue,
  formatQuietHours,
  formatTimestamp,
  isRedacted,
  parseQuietHoursInput,
  platformLabel,
  priorityLabel,
  pushStatusKeyLabel,
  quietHoursToInput,
} from "./model.ts";

interface NotificationSettings {
  targets?: NotificationTargetLike[];
  defaultQuietHours?: QuietHoursValue | null;
  rateLimitPerHour?: number;
  criticalBypassesQuietHours?: boolean;
  updatedAt?: string;
}

interface NotificationTargetStatus {
  targetId: string;
  lastSentAt?: string;
  lastError?: string;
  lastFailureAt?: string;
}

interface NotificationStatus {
  targets?: NotificationTargetStatus[];
  pending?: number;
  dropped?: number;
  unknown?: number;
  lastError?: string;
  lastFailureAt?: string;
}

type SaveSettings = (
  next: NotificationSettings,
  okMessage?: string
) => Promise<{ ok: boolean }>;

function TargetForm({
  open,
  title,
  channelsLoader,
  initial,
  existing,
  takenIds,
  onSave,
  onCancel,
  busy,
}: {
  open: boolean;
  title: React.ReactNode;
  channelsLoader: Loader<ChannelCatalogEntry[]>;
  initial?: TargetFormValues;
  existing?: NotificationTargetLike;
  takenIds: string[];
  onSave: (target: NotificationTargetLike) => void;
  onCancel: () => void;
  busy: boolean;
}): React.JSX.Element {
  const { locale, t } = useI18n();
  const channels = channelsLoader.data ?? [];
  const ready =
    channelsLoader.status === "ready" || Boolean(channelsLoader.data);
  const [form, setForm] = useState<TargetFormValues>(
    initial ?? emptyTargetForm(channels.find((c) => c.available !== false)?.id)
  );
  const [error, setError] = useState("");
  const channel = channels.find((item) => item.id === form.channel);
  const unavailable = channel && channel.available === false;
  const patch = (next: Partial<TargetFormValues>) =>
    setForm((prev) => ({ ...prev, ...next }));

  // The channel catalog can arrive after the dialog mounts; adopt its first
  // ready channel instead of leaving the picker empty.
  useEffect(() => {
    if (form.channel || channels.length === 0) return;
    setForm((prev) =>
      prev.channel
        ? prev
        : {
            ...prev,
            channel:
              channels.find((c) => c.available !== false)?.id ??
              channels[0]!.id,
          }
    );
  }, [channels, form.channel]);

  function submit() {
    const built = buildTargetFromForm(form, channel, { existing, takenIds });
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setError("");
    onSave(built.target);
  }

  const channelOptions: ChannelCatalogEntry[] = channels.some(
    (item) => item.id === form.channel
  )
    ? channels
    : [
        ...channels,
        {
          id: form.channel,
          label: channelLabel(
            form.channel,
            locale,
            platformLabel(form.channel)
          ),
        },
      ];
  const channelInfo = channel ? channelText(channel, locale) : null;

  return (
    <DialogForm
      visible={open}
      title={title}
      width={560}
      onSubmit={submit}
      onCancel={onCancel}
      footer={
        <>
          <Button
            htmlType="submit"
            theme="solid"
            type="primary"
            disabled={busy || Boolean(unavailable) || !ready}
          >
            {existing ? t("保存") : t("添加")}
          </Button>
          <Button htmlType="button" onClick={onCancel}>
            {t("取消")}
          </Button>
        </>
      }
    >
      <LoaderNotice loader={channelsLoader} label={t("渠道目录")} />
      {ready ? (
        <>
          <Field label={t("渠道")} required>
            <Select
              style={{ width: "100%" }}
              value={form.channel}
              disabled={Boolean(existing)}
              optionList={channelOptions.map((item) => ({
                value: item.id,
                label: `${channelText(item, locale).label || platformLabel(item.id)}${
                  item.available === false ? t("（未就绪）") : ""
                }`,
              }))}
              onChange={(next) =>
                patch({ channel: String(next ?? ""), address: {} })
              }
            />
          </Field>
          {channelInfo?.description ? (
            <Typography.Text type="tertiary" size="small">
              {channelInfo.description}
            </Typography.Text>
          ) : null}
          {unavailable ? (
            <Banner
              fullMode={false}
              bordered
              closeIcon={null}
              type="warning"
              description={`${t("此渠道尚未就绪。")}${
                channel.setup ? channel.setup : t("请先完成渠道凭据配置。")
              }`}
            />
          ) : (
            <>
              <Field label={t("名称")}>
                <Input
                  value={form.label}
                  maxLength={80}
                  placeholder={t("例如：我的通知群")}
                  onChange={(next) => patch({ label: next })}
                />
              </Field>
              <Field label={t("会话标识")} required>
                <Input
                  value={form.thread}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={t("目标会话或频道编号")}
                  onChange={(next) => patch({ thread: next })}
                />
              </Field>
              {(channel?.addressFields ?? []).map((field) => (
                <Field
                  key={field.key}
                  label={channelFieldLabel(form.channel, field, locale)}
                  required={field.required}
                >
                  <Input
                    type={field.secret ? "password" : "text"}
                    value={form.address[field.key] ?? ""}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(next) =>
                      patch({
                        address: {
                          ...form.address,
                          [field.key]: next,
                        },
                      })
                    }
                  />
                </Field>
              ))}
              <fieldset className="st-fieldset">
                <legend>{t("通知类别")}</legend>
                <Checkbox
                  checked={form.allCategories}
                  onChange={(event) =>
                    patch({ allCategories: event.target.checked })
                  }
                >
                  {t("全部")}
                </Checkbox>
                {CATEGORIES.map(([id, label]) => (
                  <Checkbox
                    key={id}
                    disabled={form.allCategories}
                    checked={form.allCategories || form.categories.includes(id)}
                    onChange={(event) =>
                      patch({
                        categories: event.target.checked
                          ? [...form.categories, id]
                          : form.categories.filter((item) => item !== id),
                      })
                    }
                  >
                    {t(label)}
                  </Checkbox>
                ))}
              </fieldset>
              <Field label={t("最低优先级")}>
                <Select
                  style={{ width: "100%" }}
                  value={form.minPriority}
                  optionList={PRIORITIES.map(([id, label]) => ({
                    value: id,
                    label: t(label),
                  }))}
                  onChange={(next) =>
                    patch({ minPriority: String(next ?? "") })
                  }
                />
              </Field>
              <fieldset className="st-fieldset">
                <legend>{t("单独免打扰（可选，留空沿用默认）")}</legend>
                <QuietHoursFields
                  idPrefix="target-quiet"
                  value={form.quiet}
                  onChange={(quiet) => patch({ quiet })}
                />
              </fieldset>
            </>
          )}
        </>
      ) : null}
      {error ? (
        <Banner
          fullMode={false}
          bordered
          closeIcon={null}
          type="danger"
          description={error}
        />
      ) : null}
    </DialogForm>
  );
}

function TargetsSection({
  client,
  settings,
  channels,
  status,
  saveSettings,
  action,
}: {
  client: AgentClient;
  settings: NotificationSettings;
  channels: Loader<ChannelCatalogEntry[]>;
  status: Loader<NotificationStatus>;
  saveSettings: SaveSettings;
  action: ReturnType<typeof useAction>;
}): React.JSX.Element {
  const { locale, t } = useI18n();
  const [editing, setEditing] = useState<string | null>(null);
  const [testNote, setTestNote] = useState<{
    id: string;
    text: string;
  } | null>(null);
  const [testing, setTesting] = useState("");
  const targets = settings.targets ?? [];
  const catalog = channels.data ?? [];
  const statusById = new Map<string, NotificationTargetStatus>(
    (status.data?.targets ?? []).map((item) => [item.targetId, item])
  );

  async function save(nextTargets: NotificationTargetLike[]) {
    const result = await saveSettings({ ...settings, targets: nextTargets });
    if (result.ok) setEditing(null);
    void status.reload();
  }

  async function test(target: NotificationTargetLike) {
    setTesting(target.id);
    setTestNote(null);
    const result = await action.run(() =>
      client.testNotificationTarget(target.id)
    );
    setTesting("");
    if (result.ok) {
      setTestNote({ id: target.id, text: describeTestResult(result.result) });
      void status.reload();
    }
  }

  const editingTarget =
    editing && editing !== "new" ? targets.find((t) => t.id === editing) : null;

  return (
    <Section
      title={t("投递目标")}
      hint={t("配置接收重要提醒的外部目标。")}
      actions={
        <Button
          theme="solid"
          type="primary"
          size="small"
          icon={<IconPlus />}
          onClick={() => setEditing("new")}
        >
          {t("添加目标")}
        </Button>
      }
    >
      {targets.length === 0 ? (
        <Empty description={t("还没有投递目标。")} />
      ) : null}
      {targets.length > 0 ? (
        <ul className="st-list">
          {targets.map((target) => {
            const info = statusById.get(target.id);
            const catalogEntry = catalog.find(
              (c) => c.id === target.channel?.source
            );
            const channelName = catalogEntry
              ? channelText(catalogEntry, locale).label
              : channelLabel(
                  target.channel?.source,
                  locale,
                  platformLabel(target.channel?.source)
                );
            return (
              <li key={target.id} className="st-item">
                <div className="st-item-main">
                  <div className="st-item-title">
                    <Switch
                      checked={target.enabled !== false}
                      label={t("启用 {name}", {
                        name: target.label || target.id,
                      })}
                      disabled={action.busy}
                      onChange={(enabled) =>
                        save(
                          targets.map((t) =>
                            t.id === target.id ? { ...t, enabled } : t
                          )
                        )
                      }
                    />
                    <strong>{target.label || target.id}</strong>
                    <Tag color="blue" type="light" size="small">
                      {channelName}
                    </Tag>
                    {target.enabled === false ? (
                      <Tag color="grey" type="light" size="small">
                        {t("已停用")}
                      </Tag>
                    ) : null}
                  </div>
                  <Typography.Text type="tertiary" size="small" component="p">
                    {categoriesSummary(target.categories)} ·{" "}
                    {priorityLabel(target.minPriority)}
                    {target.quietHours
                      ? ` · ${t("免打扰 {hours}", {
                          hours: formatQuietHours(target.quietHours),
                        })}`
                      : ""}
                  </Typography.Text>
                  <p className="st-muted st-mono">
                    {target.channel?.thread}
                    {Object.entries(target.channel?.address ?? {}).map(
                      ([key, value]) => ` · ${key}=${value}`
                    )}
                  </p>
                  {info?.lastSentAt ? (
                    <Typography.Text type="tertiary" size="small" component="p">
                      {t("上次发送 {time}", {
                        time: formatTimestamp(info.lastSentAt),
                      })}
                    </Typography.Text>
                  ) : null}
                  {info?.lastError ? (
                    <Banner
                      fullMode={false}
                      bordered
                      closeIcon={null}
                      type="danger"
                      description={`${t("上次错误：{error}", {
                        error: info.lastError,
                      })}${
                        info.lastFailureAt
                          ? t("（{time}）", {
                              time: formatTimestamp(info.lastFailureAt),
                            })
                          : ""
                      }`}
                    />
                  ) : null}
                  {testNote?.id === target.id ? (
                    <div role="status">
                      <Banner
                        fullMode={false}
                        bordered
                        closeIcon={null}
                        type="success"
                        description={testNote?.text}
                      />
                    </div>
                  ) : null}
                </div>
                <div className="st-item-actions">
                  <Button
                    size="small"
                    icon={<IconSend />}
                    loading={testing === target.id}
                    disabled={action.busy || testing === target.id}
                    onClick={() => test(target)}
                  >
                    {testing === target.id ? t("发送中…") : t("测试发送")}
                  </Button>
                  <Button
                    size="small"
                    icon={<IconEdit />}
                    onClick={() => setEditing(target.id)}
                  >
                    {t("编辑")}
                  </Button>
                  <ConfirmButton
                    label={t("删除")}
                    confirmLabel={t("确认删除")}
                    disabled={action.busy}
                    onConfirm={() =>
                      save(targets.filter((t) => t.id !== target.id))
                    }
                  />
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      {editing ? (
        <TargetForm
          key={editing}
          open
          title={editingTarget ? t("编辑投递目标") : t("添加投递目标")}
          channelsLoader={channels}
          initial={editingTarget ? formFromTarget(editingTarget) : undefined}
          existing={editingTarget ?? undefined}
          takenIds={targets.map((t) => t.id)}
          busy={action.busy}
          onCancel={() => setEditing(null)}
          onSave={(target) =>
            save(
              editingTarget
                ? targets.map((t) => (t.id === target.id ? target : t))
                : [...targets, target]
            )
          }
        />
      ) : null}
    </Section>
  );
}

function LimitsSection({
  settings,
  saveSettings,
  action,
}: {
  settings: NotificationSettings;
  saveSettings: SaveSettings;
  action: ReturnType<typeof useAction>;
}): React.JSX.Element {
  const { t } = useI18n();
  const [quiet, setQuiet] = useState<QuietHoursInput>(
    quietHoursToInput(settings.defaultQuietHours)
  );
  const [rate, setRate] = useState(String(settings.rateLimitPerHour ?? 0));

  async function save(overrides: Partial<NotificationSettings>) {
    const parsed = parseQuietHoursInput(quiet);
    if (!parsed.ok) return action.fail(parsed.error);
    const limit = Number(rate);
    if (!/^\d+$/.test(rate.trim()) || !Number.isSafeInteger(limit)) {
      return action.fail(t("每小时限流需为非负整数"));
    }
    const next: NotificationSettings = {
      ...settings,
      rateLimitPerHour: limit,
      ...overrides,
    };
    delete next.defaultQuietHours;
    if (parsed.value) next.defaultQuietHours = parsed.value;
    await saveSettings(next, t("已保存"));
  }

  return (
    <Section
      title={t("免打扰与限流")}
      hint={t("默认免打扰时段对未单独设置的目标生效。")}
    >
      <form
        className="st-form"
        onSubmit={(event) => {
          event.preventDefault();
          void save({});
        }}
      >
        <QuietHoursFields
          idPrefix="default-quiet"
          value={quiet}
          onChange={setQuiet}
        />
        <div className="st-actions">
          <Button
            size="small"
            onClick={() => setQuiet({ start: "", end: "", timeZone: "" })}
          >
            {t("关闭免打扰")}
          </Button>
        </div>
        <div className="st-inline">
          <Switch
            checked={settings.criticalBypassesQuietHours !== false}
            label={t("紧急通知不受免打扰限制")}
            disabled={action.busy}
            onChange={(value) =>
              void save({ criticalBypassesQuietHours: value })
            }
          />
          <span>{t("紧急通知不受免打扰限制")}</span>
        </div>
        <Field label={t("每小时限流（每个目标，0 为不限）")}>
          <Input
            type="number"
            min="0"
            step="1"
            inputMode="numeric"
            value={rate}
            onChange={(next) => setRate(next)}
          />
        </Field>
        <div className="st-actions">
          <Button
            htmlType="submit"
            theme="solid"
            type="primary"
            disabled={action.busy}
          >
            {t("保存")}
          </Button>
        </div>
      </form>
    </Section>
  );
}

interface ConfigField {
  key: string;
  label?: string;
  secret?: boolean;
  kind?: string;
  placeholder?: string;
}

interface ConfigGroup {
  id: string;
  label?: string;
  fields: ConfigField[];
}

interface NotificationConfigPayload {
  config?: Record<string, Record<string, string>>;
  fields?: ConfigGroup[];
}

function ConfigSection({ client }: { client: AgentClient }): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<NotificationConfigPayload>(() =>
    client.getNotificationConfig()
  );
  const action = useAction();
  const [edits, setEdits] = useState<Record<string, string>>({});

  async function save(config: Record<string, Record<string, string>>) {
    const next = applyConfigEdits(config, edits);
    const result = await action.run(
      () => client.putNotificationConfig(next),
      t("已保存")
    );
    if (result.ok) {
      setEdits({});
      loader.setData(result.result);
    }
  }

  return (
    <Loaded loader={loader} label={t("渠道凭据")}>
      {(data) => (
        <form
          className="st-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save(data.config ?? {});
          }}
        >
          {(data.fields ?? []).map((group) => (
            <fieldset key={group.id} className="st-fieldset">
              <legend>{group.label || platformLabel(group.id)}</legend>
              {group.fields.map((field) => {
                const path = `${group.id}.${field.key}`;
                const stored = data.config?.[group.id]?.[field.key];
                const touched = path in edits;
                const configured =
                  field.secret && isRedacted(stored) && !touched;
                const value = touched
                  ? (edits[path] ?? "")
                  : field.secret
                    ? ""
                    : (stored ?? "");
                const set = (next: string) =>
                  setEdits((prev) => ({ ...prev, [path]: next }));
                if (field.kind === "boolean") {
                  return (
                    <Checkbox
                      key={path}
                      checked={(touched ? edits[path] : stored) === "true"}
                      onChange={(event) =>
                        set(event.target.checked ? "true" : "false")
                      }
                    >
                      {field.label}
                    </Checkbox>
                  );
                }
                return (
                  <Field
                    key={path}
                    label={field.label}
                    extra={
                      configured ? (
                        <Tag color="green" type="light" size="small">
                          {t("已配置")}
                        </Tag>
                      ) : null
                    }
                  >
                    <Input
                      type={
                        field.secret
                          ? "password"
                          : field.kind === "number"
                            ? "number"
                            : "text"
                      }
                      value={value}
                      placeholder={
                        configured
                          ? t("已配置，留空则不修改")
                          : field.placeholder
                      }
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(next) => set(next)}
                    />
                  </Field>
                );
              })}
            </fieldset>
          ))}
          <div className="st-actions">
            <Button
              htmlType="submit"
              theme="solid"
              type="primary"
              disabled={action.busy || Object.keys(edits).length === 0}
            >
              {t("保存凭据")}
            </Button>
          </div>
          <Feedback message={action.message} error={action.error} />
        </form>
      )}
    </Loaded>
  );
}

interface QuietHoursPayload {
  quietHours?: QuietHoursValue | null;
}

interface PushDevice {
  registrationId: string;
  deviceId?: string;
  platform?: string;
  categories?: string[];
  updatedAt?: string;
}

interface PushIdentity {
  available?: boolean;
  pairingRequired?: boolean;
}

interface HealthPayload {
  push?: Record<string, unknown>;
}

export function PushQuietHours({
  client,
}: {
  client: AgentClient;
}): React.JSX.Element {
  return <DevicesSection client={client} quietOnly />;
}

function DevicesSection({
  client,
  quietOnly = false,
}: {
  client: AgentClient;
  quietOnly?: boolean;
}): React.JSX.Element {
  const { t } = useI18n();
  const quietLoader = useLoader<QuietHoursPayload>(() =>
    client.getQuietHours()
  );
  const devices = useLoader<{ devices?: PushDevice[] }>(() =>
    client.listDevices()
  );
  const identity = useLoader<PushIdentity>(() => client.getPushIdentity());
  const health = useLoader<HealthPayload>(() => client.health());
  const action = useAction();
  const [quiet, setQuiet] = useState<QuietHoursInput | null>(null);
  const shown = quiet ?? quietHoursToInput(quietLoader.data?.quietHours);

  async function saveQuiet(value: QuietHoursValue | null) {
    const result = await action.run(
      () => client.putQuietHours(value),
      t("已保存")
    );
    if (result.ok) {
      quietLoader.setData(
        result.result?.quietHours === undefined
          ? { quietHours: value }
          : result.result
      );
      setQuiet(null);
    }
  }

  function submitQuiet(event: React.FormEvent) {
    event.preventDefault();
    const parsed = parseQuietHoursInput(shown);
    if (!parsed.ok) return action.fail(parsed.error);
    void saveQuiet(parsed.value);
  }

  async function remove(id: string) {
    const result = await action.run(() => client.deleteDevice(id), t("已移除"));
    if (result.ok) void devices.reload();
  }

  return (
    <Section
      title={t("设备推送")}
      hint={t("管理已绑定设备的共享推送免打扰策略。")}
    >
      <Loaded loader={quietLoader} label={t("推送免打扰")}>
        {() => (
          <form className="st-form" onSubmit={submitQuiet}>
            <QuietHoursFields
              idPrefix="push-quiet"
              value={shown}
              onChange={setQuiet}
            />
            <div className="st-actions">
              <Button
                htmlType="submit"
                theme="solid"
                type="primary"
                disabled={action.busy}
              >
                {t("保存")}
              </Button>
              <Button
                disabled={action.busy}
                onClick={() => void saveQuiet(null)}
              >
                {t("关闭")}
              </Button>
            </div>
          </form>
        )}
      </Loaded>
      <Feedback message={action.message} error={action.error} />
      {!quietOnly ? (
        <>
          <Typography.Title heading={6} component="h4" className="st-subhead">
            {t("已注册设备")}
          </Typography.Title>
          <Loaded loader={devices} label={t("设备列表")}>
            {(data) => {
              const list = data.devices ?? [];
              if (list.length === 0) {
                return <Empty description={t("没有已注册的设备。")} />;
              }
              return (
                <ul className="st-list">
                  {list.map((device) => (
                    <li key={device.registrationId} className="st-item">
                      <div className="st-item-main">
                        <div className="st-item-title">
                          <strong>
                            {devicePlatformLabel(device.platform)}
                          </strong>
                          <span className="st-muted st-mono">
                            {device.deviceId ?? device.registrationId}
                          </span>
                        </div>
                        <Typography.Text
                          type="tertiary"
                          size="small"
                          component="p"
                        >
                          {(device.categories ?? []).length
                            ? t("类别：{categories}", {
                                categories: (device.categories ?? [])
                                  .map(categoryLabel)
                                  .join(t("、")),
                              })
                            : t("类别：默认")}
                          {device.updatedAt
                            ? ` · ${t("更新于 {time}", {
                                time: formatTimestamp(device.updatedAt),
                              })}`
                            : ""}
                        </Typography.Text>
                      </div>
                      <div className="st-item-actions">
                        <ConfirmButton
                          label={t("移除")}
                          confirmLabel={t("确认移除")}
                          disabled={action.busy}
                          onConfirm={() => remove(device.registrationId)}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              );
            }}
          </Loaded>
          <Loaded loader={identity} label={t("推送身份")}>
            {(data) => (
              <div className="st-inline">
                <Typography.Text type="tertiary" size="small">
                  {t("推送服务：")}
                </Typography.Text>
                <Tag
                  color={data.available ? "green" : "grey"}
                  type="light"
                  size="small"
                >
                  {data.available ? t("可用") : t("不可用")}
                  {data.pairingRequired ? t("（需要配对）") : ""}
                </Tag>
              </div>
            )}
          </Loaded>
          {health.status === "ready" && health.data?.push ? (
            <Collapse>
              <Collapse.Panel header={t("推送服务详情")} itemKey="push-status">
                <Descriptions
                  align="left"
                  data={Object.entries(health.data.push).map(
                    ([key, value]) => ({
                      key: pushStatusKeyLabel(key),
                      value: formatPushStatusValue(value),
                    })
                  )}
                />
              </Collapse.Panel>
            </Collapse>
          ) : null}
        </>
      ) : null}
    </Section>
  );
}

function QueueSection({
  status,
}: {
  status: Loader<NotificationStatus>;
}): React.JSX.Element {
  const { t } = useI18n();
  return (
    <Loaded loader={status} label={t("队列状态")}>
      {(data) => (
        <div className="st-section-body">
          <div className="st-actions">
            <Button
              size="small"
              icon={<IconRefresh />}
              onClick={() => void status.reload()}
            >
              {t("刷新队列")}
            </Button>
          </div>
          <Descriptions
            row
            size="small"
            data={[
              { key: t("待发送"), value: data.pending ?? 0 },
              { key: t("已丢弃"), value: data.dropped ?? 0 },
              { key: t("结果未知"), value: data.unknown ?? 0 },
            ]}
          />
          {data.lastError ? (
            <Banner
              fullMode={false}
              bordered
              closeIcon={null}
              type="danger"
              description={`${t("最近错误：{error}", {
                error: data.lastError,
              })}${
                data.lastFailureAt
                  ? t("（{time}）", {
                      time: formatTimestamp(data.lastFailureAt),
                    })
                  : ""
              }`}
            />
          ) : null}
        </div>
      )}
    </Loaded>
  );
}

export function PushTab({
  client,
  channelsOnly = false,
}: {
  client: AgentClient;
  channelsOnly?: boolean;
}): React.JSX.Element {
  const { t } = useI18n();
  const settings = useLoader<NotificationSettings>(() =>
    client.getNotificationSettings().then((r) => r.settings)
  );
  const channels = useLoader<ChannelCatalogEntry[]>(() =>
    client.listNotificationChannels().then((r) => r.channels ?? [])
  );
  const status = useLoader<NotificationStatus>(() =>
    client.getNotificationStatus()
  );
  const action = useAction();

  async function saveSettings(next: NotificationSettings, okMessage = "") {
    const result = await action.run(
      () => client.putNotificationSettings(next),
      okMessage
    );
    if (result.ok && result.result?.settings)
      settings.setData(result.result.settings);
    return result;
  }

  return (
    <div className="st-stack">
      <Feedback message={action.message} error={action.error} />
      <Loaded loader={settings} label={t("通知设置")}>
        {(data) => (
          <>
            <TargetsSection
              client={client}
              settings={data}
              channels={channels}
              status={status}
              saveSettings={saveSettings}
              action={action}
            />
            <LimitsSection
              key={data.updatedAt}
              settings={data}
              saveSettings={saveSettings}
              action={action}
            />
          </>
        )}
      </Loaded>
      {!channelsOnly ? <DevicesSection client={client} /> : null}
      <Collapse>
        <Collapse.Panel header={t("渠道凭据配置")} itemKey="config">
          <ConfigSection client={client} />
        </Collapse.Panel>
        <Collapse.Panel header={t("投递队列状态")} itemKey="queue">
          <QueueSection status={status} />
        </Collapse.Panel>
      </Collapse>
    </div>
  );
}

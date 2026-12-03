import React, { useState } from "react";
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
  Tag,
  Typography,
} from "../semi/index.js";
import {
  ConfirmButton,
  Feedback,
  Field,
  Loaded,
  QuietHoursFields,
  Section,
  Switch,
  useAction,
  useLoader,
} from "./ui.jsx";
import {
  CATEGORIES,
  PRIORITIES,
  applyConfigEdits,
  buildTargetFromForm,
  categoriesSummary,
  describeTestResult,
  emptyTargetForm,
  formFromTarget,
  formatQuietHours,
  formatTimestamp,
  isRedacted,
  parseQuietHoursInput,
  priorityLabel,
  quietHoursToInput,
} from "./model.js";

function TargetForm({
  channels,
  initial,
  existing,
  takenIds,
  onSave,
  onCancel,
  busy,
}) {
  const [form, setForm] = useState(
    initial ?? emptyTargetForm(channels.find((c) => c.available !== false)?.id)
  );
  const [error, setError] = useState("");
  const channel = channels.find((item) => item.id === form.channel);
  const unavailable = channel && channel.available === false;
  const patch = (next) => setForm((prev) => ({ ...prev, ...next }));

  function submit(event) {
    event.preventDefault();
    const built = buildTargetFromForm(form, channel, { existing, takenIds });
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setError("");
    onSave(built.target);
  }

  const channelOptions = channels.some((item) => item.id === form.channel)
    ? channels
    : [...channels, { id: form.channel, label: form.channel }];

  return (
    <form
      className="st-form st-subpanel"
      onSubmit={submit}
      aria-label={existing ? "编辑目标" : "添加目标"}
    >
      <Field label="渠道" required>
        <select
          className="semi-native-control"
          value={form.channel}
          disabled={Boolean(existing)}
          onChange={(event) =>
            patch({ channel: event.target.value, address: {} })
          }
        >
          {channelOptions.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label ?? item.id}
              {item.available === false ? "（未就绪）" : ""}
            </option>
          ))}
        </select>
      </Field>
      {channel?.description ? (
        <Typography.Text type="tertiary" size="small">
          {channel.description}
        </Typography.Text>
      ) : null}
      {unavailable ? (
        <Banner
          fullMode={false}
          bordered
          closeIcon={null}
          type="warning"
          description={`此渠道尚未就绪。${channel.setup ? channel.setup : "请先完成渠道配置。"}`}
        />
      ) : (
        <>
          <Field label="名称">
            <Input
              value={form.label}
              maxLength={80}
              onChange={(next) => patch({ label: next })}
            />
          </Field>
          <Field label="会话标识 (thread)" required>
            <Input
              value={form.thread}
              autoComplete="off"
              spellCheck={false}
              onChange={(next) => patch({ thread: next })}
            />
          </Field>
          {(channel?.addressFields ?? []).map((field) => (
            <Field
              key={field.key}
              label={field.label ?? field.key}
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
            <legend>类别</legend>
            <Checkbox
              checked={form.allCategories}
              onChange={(event) =>
                patch({ allCategories: event.target.checked })
              }
            >
              全部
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
                {label}
              </Checkbox>
            ))}
          </fieldset>
          <Field label="最低优先级">
            <select
              className="semi-native-control"
              value={form.minPriority}
              onChange={(event) => patch({ minPriority: event.target.value })}
            >
              {PRIORITIES.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <fieldset className="st-fieldset">
            <legend>此目标的免打扰（可选，留空沿用默认）</legend>
            <QuietHoursFields
              idPrefix="target-quiet"
              value={form.quiet}
              onChange={(quiet) => patch({ quiet })}
            />
          </fieldset>
        </>
      )}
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
          disabled={busy || unavailable}
        >
          {existing ? "保存" : "添加"}
        </Button>
        <Button onClick={onCancel}>取消</Button>
      </div>
    </form>
  );
}

function TargetsSection({
  client,
  settings,
  channels,
  status,
  saveSettings,
  action,
}) {
  const [editing, setEditing] = useState(null);
  const [testNote, setTestNote] = useState(null);
  const [testing, setTesting] = useState("");
  const targets = settings.targets ?? [];
  const catalog = channels.data ?? [];
  const statusById = new Map(
    (status.data?.targets ?? []).map((item) => [item.targetId, item])
  );

  async function save(nextTargets) {
    const result = await saveSettings({ ...settings, targets: nextTargets });
    if (result.ok) setEditing(null);
    void status.reload();
  }

  async function test(target) {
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
      title="投递目标"
      actions={
        <Button
          theme="solid"
          type="primary"
          size="small"
          icon={<IconPlus />}
          onClick={() => setEditing("new")}
          disabled={editing === "new"}
        >
          添加目标
        </Button>
      }
    >
      {targets.length === 0 ? <Empty description="还没有投递目标。" /> : null}
      {targets.length > 0 ? (
        <ul className="st-list">
          {targets.map((target) => {
            const info = statusById.get(target.id);
            const channelLabel =
              catalog.find((c) => c.id === target.channel?.source)?.label ??
              target.channel?.source;
            return (
              <li key={target.id} className="st-item">
                <div className="st-item-main">
                  <div className="st-item-title">
                    <Switch
                      checked={target.enabled !== false}
                      label={`启用 ${target.label || target.id}`}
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
                      {channelLabel}
                    </Tag>
                    {target.enabled === false ? (
                      <Tag color="grey" type="light" size="small">
                        已停用
                      </Tag>
                    ) : null}
                  </div>
                  <Typography.Text type="tertiary" size="small" component="p">
                    {categoriesSummary(target.categories)} ·{" "}
                    {priorityLabel(target.minPriority)}
                    {target.quietHours
                      ? ` · 免打扰 ${formatQuietHours(target.quietHours)}`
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
                      上次发送 {formatTimestamp(info.lastSentAt)}
                    </Typography.Text>
                  ) : null}
                  {info?.lastError ? (
                    <Banner
                      fullMode={false}
                      bordered
                      closeIcon={null}
                      type="danger"
                      description={`上次错误：${info.lastError}${
                        info.lastFailureAt
                          ? `（${formatTimestamp(info.lastFailureAt)}）`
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
                        description={testNote.text}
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
                    {testing === target.id ? "发送中…" : "测试发送"}
                  </Button>
                  <Button
                    size="small"
                    icon={<IconEdit />}
                    onClick={() => setEditing(target.id)}
                  >
                    编辑
                  </Button>
                  <ConfirmButton
                    label="删除"
                    confirmLabel="确认删除"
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
        <Loaded loader={channels} label="渠道目录">
          {(list) => (
            <TargetForm
              key={editing}
              channels={list}
              initial={
                editingTarget ? formFromTarget(editingTarget) : undefined
              }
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
          )}
        </Loaded>
      ) : null}
    </Section>
  );
}

function LimitsSection({ settings, saveSettings, action }) {
  const [quiet, setQuiet] = useState(
    quietHoursToInput(settings.defaultQuietHours)
  );
  const [rate, setRate] = useState(String(settings.rateLimitPerHour ?? 0));

  async function save(overrides) {
    const parsed = parseQuietHoursInput(quiet);
    if (!parsed.ok) return action.fail(parsed.error);
    const limit = Number(rate);
    if (!/^\d+$/.test(rate.trim()) || !Number.isSafeInteger(limit)) {
      return action.fail("每小时限流需为非负整数");
    }
    const next = { ...settings, rateLimitPerHour: limit, ...overrides };
    delete next.defaultQuietHours;
    if (parsed.value) next.defaultQuietHours = parsed.value;
    await saveSettings(next, "已保存");
  }

  return (
    <Section
      title="免打扰与限流"
      hint="默认免打扰时段对没有单独设置的目标生效。"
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
            关闭免打扰
          </Button>
        </div>
        <div className="st-inline">
          <Switch
            checked={settings.criticalBypassesQuietHours !== false}
            label="critical 不受免打扰限制"
            disabled={action.busy}
            onChange={(value) =>
              void save({ criticalBypassesQuietHours: value })
            }
          />
          <span>critical 不受免打扰限制</span>
        </div>
        <Field label="每小时限流（每个目标，0 为不限）">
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
            保存
          </Button>
        </div>
      </form>
    </Section>
  );
}

function ConfigSection({ client }) {
  const loader = useLoader(() => client.getNotificationConfig());
  const action = useAction();
  const [edits, setEdits] = useState({});

  async function save(config) {
    const next = applyConfigEdits(config, edits);
    const result = await action.run(
      () => client.putNotificationConfig(next),
      "已保存"
    );
    if (result.ok) {
      setEdits({});
      loader.setData(result.result);
    }
  }

  return (
    <Section
      title="渠道凭据"
      hint="Telegram、SMTP 等渠道共用的主机凭据。已配置的密钥不会显示，只有修改的字段才会更新。"
    >
      <Loaded loader={loader} label="渠道凭据">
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
                <legend>{group.label}</legend>
                {group.fields.map((field) => {
                  const path = `${group.id}.${field.key}`;
                  const stored = data.config?.[group.id]?.[field.key];
                  const touched = path in edits;
                  const configured =
                    field.secret && isRedacted(stored) && !touched;
                  const value = touched
                    ? edits[path]
                    : field.secret
                      ? ""
                      : (stored ?? "");
                  const set = (next) =>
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
                            已配置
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
                            ? "已配置，留空则不修改"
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
                保存凭据
              </Button>
            </div>
            <Feedback message={action.message} error={action.error} />
          </form>
        )}
      </Loaded>
    </Section>
  );
}

function DevicesSection({ client }) {
  const quietLoader = useLoader(() => client.getQuietHours());
  const devices = useLoader(() => client.listDevices());
  const identity = useLoader(() => client.getPushIdentity());
  const health = useLoader(() => client.health());
  const action = useAction();
  const [quiet, setQuiet] = useState(null);
  const shown = quiet ?? quietHoursToInput(quietLoader.data?.quietHours);

  async function saveQuiet(value) {
    const result = await action.run(
      () => client.putQuietHours(value),
      "已保存"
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

  function submitQuiet(event) {
    event.preventDefault();
    const parsed = parseQuietHoursInput(shown);
    if (!parsed.ok) return action.fail(parsed.error);
    void saveQuiet(parsed.value);
  }

  async function remove(id) {
    const result = await action.run(() => client.deleteDevice(id), "已移除");
    if (result.ok) void devices.reload();
  }

  return (
    <Section
      title="设备推送"
      hint="共享推送策略，影响连接到此 Core 的所有设备。"
    >
      <Loaded loader={quietLoader} label="推送免打扰">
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
                保存
              </Button>
              <Button
                disabled={action.busy}
                onClick={() => void saveQuiet(null)}
              >
                关闭
              </Button>
            </div>
          </form>
        )}
      </Loaded>
      <Feedback message={action.message} error={action.error} />
      <Typography.Title heading={6} component="h4" className="st-subhead">
        已注册设备
      </Typography.Title>
      <Loaded loader={devices} label="设备列表">
        {(data) => {
          const list = data.devices ?? [];
          if (list.length === 0) {
            return <Empty description="没有已注册的设备。" />;
          }
          return (
            <ul className="st-list">
              {list.map((device) => (
                <li key={device.registrationId} className="st-item">
                  <div className="st-item-main">
                    <div className="st-item-title">
                      <strong>{device.platform}</strong>
                      <span className="st-muted st-mono">
                        {device.deviceId ?? device.registrationId}
                      </span>
                    </div>
                    <Typography.Text type="tertiary" size="small" component="p">
                      {(device.categories ?? []).length
                        ? `类别：${device.categories.join("、")}`
                        : "类别：默认"}
                      {device.updatedAt
                        ? ` · 更新于 ${formatTimestamp(device.updatedAt)}`
                        : ""}
                    </Typography.Text>
                  </div>
                  <div className="st-item-actions">
                    <ConfirmButton
                      label="移除"
                      confirmLabel="确认移除"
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
      <Loaded loader={identity} label="推送身份">
        {(data) => (
          <div className="st-inline">
            <Typography.Text type="tertiary" size="small">
              推送服务：
            </Typography.Text>
            <Tag
              color={data.available ? "green" : "grey"}
              type="light"
              size="small"
            >
              {data.available ? "可用" : "不可用"}
              {data.pairingRequired ? "（需要配对）" : ""}
            </Tag>
          </div>
        )}
      </Loaded>
      {health.status === "ready" && health.data?.push ? (
        <Collapse>
          <Collapse.Panel header="推送状态" itemKey="push-status">
            <Descriptions
              align="left"
              data={Object.entries(health.data.push).map(([key, value]) => ({
                key,
                value:
                  typeof value === "object"
                    ? JSON.stringify(value)
                    : String(value),
              }))}
            />
          </Collapse.Panel>
        </Collapse>
      ) : null}
    </Section>
  );
}

function QueueSection({ status }) {
  return (
    <Section
      title="队列状态"
      actions={
        <Button
          size="small"
          icon={<IconRefresh />}
          onClick={() => void status.reload()}
        >
          刷新
        </Button>
      }
    >
      <Loaded loader={status} label="队列状态">
        {(data) => (
          <>
            <Descriptions
              row
              size="small"
              data={[
                { key: "待发送", value: data.pending ?? 0 },
                { key: "已丢弃", value: data.dropped ?? 0 },
                { key: "结果未知", value: data.unknown ?? 0 },
              ]}
            />
            {data.lastError ? (
              <Banner
                fullMode={false}
                bordered
                closeIcon={null}
                type="danger"
                description={`最近错误：${data.lastError}${
                  data.lastFailureAt
                    ? `（${formatTimestamp(data.lastFailureAt)}）`
                    : ""
                }`}
              />
            ) : null}
          </>
        )}
      </Loaded>
    </Section>
  );
}

export function PushTab({ client }) {
  const settings = useLoader(() =>
    client.getNotificationSettings().then((r) => r.settings)
  );
  const channels = useLoader(() =>
    client.listNotificationChannels().then((r) => r.channels ?? [])
  );
  const status = useLoader(() => client.getNotificationStatus());
  const action = useAction();

  async function saveSettings(next, okMessage = "") {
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
      <Typography.Text type="tertiary" size="small">
        测试发送只表示服务方已接受请求，是否真正收到请在目标端确认。
      </Typography.Text>
      <Feedback message={action.message} error={action.error} />
      <Loaded loader={settings} label="通知设置">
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
      <ConfigSection client={client} />
      <DevicesSection client={client} />
      <QueueSection status={status} />
    </div>
  );
}

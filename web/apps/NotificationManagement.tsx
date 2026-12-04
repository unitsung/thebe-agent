import React, { useEffect, useState } from "react";
import {
  Button,
  Empty,
  Input,
  Modal,
  Space,
  Switch,
  TabPane,
  Tabs,
  Tag,
  Typography,
} from "../semi/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import {
  ConfirmButton,
  Feedback,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "../settings/ui.tsx";
import { PushQuietHours, PushTab } from "../settings/Push.tsx";
import { formatTimestamp } from "../settings/model.ts";
import {
  loadNotificationInbox,
  type InboxPermission,
  type InboxRow,
} from "../lib/notification-inbox.ts";
import type { AgentClient } from "../lib/agent-client.ts";
import type { Loader } from "../settings/ui.tsx";
import qrcode from "../vendor/qrcode-generator/qrcode.mjs";

type TagColorValue = React.ComponentProps<typeof Tag>["color"];

interface ApprovalRow {
  kind: string;
  id: string;
  result?: string;
  title?: string;
  at?: string;
  sessionId?: string;
  activityId?: string;
}

interface DeliveryRow {
  id: string;
  status?: string;
  transport?: string;
  channel?: string;
  eventId?: string;
  targetId?: string;
  reason?: string;
  at?: string;
}

interface ManagedPushDevice {
  registrationId: string;
  alias?: string;
  platform?: string;
  revocation?: string;
  registeredAt?: string;
  updatedAt?: string;
  categories: string[];
  relayDeviceId?: string;
}

interface PushIdentityInfo {
  available?: boolean;
  relayUrl?: string;
  invitationsAvailable?: boolean;
}

interface PushInvitation {
  url: string;
  expiresAt: string;
  image: string;
}

type ActivityDetail = Record<string, any>;

const TABS: Record<string, string> = {
  pending: "待处理",
  approvals: "审批记录",
  history: "投递记录",
  channels: "通知渠道",
  devices: "App 设备",
};
const ALERT_LABELS: Record<string, string> = {
  runtime: "工具审批",
  activity: "操作审批",
  attention: "工单需要人工介入",
  failed: "工单执行失败",
};
const OUTCOMES: Record<string, readonly [string, TagColorValue]> = {
  allowed: ["已允许", "green"],
  denied: ["已拒绝", "red"],
  expired: ["已过期", "grey"],
  cancelled: ["已取消", "grey"],
  queued: ["排队", "blue"],
  accepted: ["服务方已接受", "green"],
  failed: ["失败", "red"],
  unknown: ["结果未知", "amber"],
  skipped: ["跳过", "grey"],
};
const REASONS: Record<string, string> = {
  retry_pending: "等待重试",
  relay_offline: "无法连接 Relay，等待重试",
  routing_skipped: "投递条件未满足",
  relay_result_unknown: "Core 未收到确认，可能已经投递",
  provider_result_unknown: "服务方未确认结果",
  provider_rejected: "服务方拒绝或无法完成请求",
};

function Outcome({ status }: { status?: string }): React.JSX.Element {
  const { t } = useI18n();
  const [label, color] = OUTCOMES[status ?? ""] ?? [status ?? "", "grey"];
  return (
    <Tag color={color} type="light" size="small">
      {t(label)}
    </Tag>
  );
}

function useRefresh<T>(loader: Loader<T>, visible: boolean): void {
  const { reload } = loader;
  useEffect(() => {
    if (!visible) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, 5_000);
    window.addEventListener("online", reload);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", reload);
    };
  }, [reload, visible]);
}

function NotificationList<T>({
  rows,
  empty,
  render,
}: {
  rows: T[];
  empty: string;
  render: (row: T, index: number) => React.ReactNode;
}): React.JSX.Element {
  if (!rows.length) return <Empty description={empty} />;
  return <ul className="st-list">{rows.map(render)}</ul>;
}

function Pending({
  client,
  visible,
  openTicket,
  openSession,
  openActivity,
}: {
  client: AgentClient;
  visible: boolean;
  openTicket: (id: string) => void;
  openSession: (id?: string) => void;
  openActivity: (id: string) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<InboxRow[]>(() => loadNotificationInbox(client));
  const action = useAction();
  useRefresh(loader, visible);

  async function decide(row: InboxRow, response: "allow" | "deny") {
    const result = await action.run(() =>
      row.kind === "runtime"
        ? client.resolvePermission((row.item as InboxPermission).id, {
            response,
          })
        : response === "allow"
          ? client.approveActivity(row.item as Record<string, any>)
          : client.denyActivity(row.linkId!)
    );
    if (result.ok) await loader.reload();
  }

  return (
    <Section
      title={t("待审批与工单告警")}
      actions={
        <Button size="small" onClick={loader.reload}>
          {t("刷新")}
        </Button>
      }
    >
      <Feedback error={action.error} />
      <Loaded loader={loader} label={t("待办")}>
        {(rows) => (
          <NotificationList
            rows={rows}
            empty={t("暂无待办。")}
            render={(row) => {
              const approval =
                row.kind === "runtime" || row.kind === "activity";
              const open =
                row.kind === "runtime"
                  ? openSession
                  : row.kind === "activity"
                    ? openActivity
                    : openTicket;
              return (
                <li className="st-item" key={row.key}>
                  <div className="st-item-main">
                    <div className="st-item-title">
                      <Tag size="small">{t(ALERT_LABELS[row.kind] ?? "")}</Tag>
                      <strong>{row.title}</strong>
                    </div>
                    {row.description && <p>{row.description}</p>}
                    <span className="st-muted">{formatTimestamp(row.at)}</span>
                  </div>
                  <Space wrap>
                    {row.linkId && (
                      <Button
                        size="small"
                        onClick={() => open(row.linkId as string)}
                      >
                        {t("查看")}
                      </Button>
                    )}
                    {approval && (
                      <>
                        <ConfirmButton
                          label={t("允许一次")}
                          confirmLabel={t("确认允许")}
                          disabled={action.busy}
                          onConfirm={() => decide(row, "allow")}
                        />
                        <Button
                          type="danger"
                          size="small"
                          disabled={action.busy}
                          onClick={() => void decide(row, "deny")}
                        >
                          {t("拒绝")}
                        </Button>
                      </>
                    )}
                  </Space>
                </li>
              );
            }}
          />
        )}
      </Loaded>
    </Section>
  );
}

function ApprovalHistory({
  client,
  visible,
  openActivity,
  openSession,
}: {
  client: AgentClient;
  visible: boolean;
  openActivity: (id: string) => void;
  openSession: (id?: string) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<{ items: ApprovalRow[] }>(() =>
    client.getApprovalHistory()
  );
  useRefresh(loader, visible);
  return (
    <Section
      title={t("审批记录")}
      actions={
        <Button size="small" onClick={loader.reload}>
          {t("刷新")}
        </Button>
      }
    >
      <Loaded loader={loader} label={t("审批记录")}>
        {({ items }) => (
          <NotificationList
            rows={items}
            empty={t("暂无可读取的审批记录。")}
            render={(row) => (
              <li className="st-item" key={`${row.kind}:${row.id}`}>
                <div className="st-item-main">
                  <div className="st-item-title">
                    <Outcome status={row.result} />
                    <strong>
                      {row.title || t(ALERT_LABELS[row.kind] ?? "")}
                    </strong>
                  </div>
                  <span className="st-muted">{formatTimestamp(row.at)}</span>
                </div>
                {row.sessionId && (
                  <Button
                    size="small"
                    onClick={() => openSession(row.sessionId!)}
                  >
                    {t("打开会话")}
                  </Button>
                )}
                {row.activityId && (
                  <Button
                    size="small"
                    onClick={() => openActivity(row.activityId!)}
                  >
                    {t("查看回执")}
                  </Button>
                )}
              </li>
            )}
          />
        )}
      </Loaded>
    </Section>
  );
}

function DeliveryHistory({
  client,
  visible,
}: {
  client: AgentClient;
  visible: boolean;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<{ items: DeliveryRow[] }>(() =>
    client.getNotificationHistory()
  );
  useRefresh(loader, visible);
  return (
    <Section
      title={t("投递记录")}
      hint={t("服务方接受后，仍需由接收方确认是否收到。")}
      actions={
        <Button size="small" onClick={loader.reload}>
          {t("刷新")}
        </Button>
      }
    >
      <Loaded loader={loader} label={t("投递记录")}>
        {({ items }) => (
          <NotificationList
            rows={items}
            empty={t("暂无投递记录。")}
            render={(row) => (
              <li className="st-item" key={row.id}>
                <div className="st-item-main">
                  <div className="st-item-title">
                    <Outcome status={row.status} />
                    <strong>
                      {row.transport === "app"
                        ? "App"
                        : (row.channel ?? t("通知渠道"))}
                    </strong>
                  </div>
                  <span className="st-muted">
                    {row.eventId} · {row.targetId}
                  </span>
                  {row.reason && (
                    <p>{t(REASONS[row.reason] ?? row.reason ?? "")}</p>
                  )}
                </div>
                <span className="st-muted">{formatTimestamp(row.at)}</span>
              </li>
            )}
          />
        )}
      </Loaded>
    </Section>
  );
}

function DeviceRow({
  device,
  paired,
  busy,
  update,
  test,
  revoke,
}: {
  device: ManagedPushDevice;
  paired: boolean;
  busy: boolean;
  update: (values: { alias?: string; ticketAlerts?: boolean }) => void;
  test: () => void;
  revoke: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [alias, setAlias] = useState(device.alias ?? "");
  return (
    <li className="st-item">
      <div className="st-item-main">
        <div className="st-item-title">
          <strong>{device.alias || device.platform}</strong>
          <Tag size="small">{device.platform}</Tag>
          <Tag size="small">
            {device.revocation === "pending"
              ? t("撤销待同步")
              : device.revocation === "complete"
                ? t("已撤销")
                : paired
                  ? t("已配对")
                  : t("已注册")}
          </Tag>
        </div>
        <span className="st-muted">
          {t("配对于 {pairedAt} · 更新于 {updatedAt}", {
            pairedAt: formatTimestamp(device.registeredAt),
            updatedAt: formatTimestamp(device.updatedAt),
          })}
        </span>
        <span className="st-muted">{device.categories.join(" · ")}</span>
        {!device.revocation && (
          <Space spacing={8}>
            <Input
              aria-label={t("设备别名")}
              size="small"
              maxLength={80}
              value={alias}
              onChange={setAlias}
            />
            <Button
              size="small"
              disabled={busy || alias.trim() === (device.alias ?? "")}
              onClick={() => update({ alias })}
            >
              {t("保存别名")}
            </Button>
          </Space>
        )}
      </div>
      {!device.revocation && (
        <Space wrap>
          {paired && (
            <>
              <Space spacing={6}>
                <span>{t("工单异常")}</span>
                <Switch
                  size="small"
                  aria-label={t("工单异常推送")}
                  checked={device.categories.includes("thebe.ticket")}
                  disabled={busy}
                  onChange={(ticketAlerts) => update({ ticketAlerts })}
                />
              </Space>
              <Button size="small" disabled={busy} onClick={test}>
                {t("测试此设备")}
              </Button>
            </>
          )}
          <ConfirmButton
            label={t("解除配对")}
            confirmLabel={t("确认解除配对")}
            disabled={busy}
            onConfirm={revoke}
          />
        </Space>
      )}
    </li>
  );
}

function AppDevices({
  client,
  visible,
}: {
  client: AgentClient;
  visible: boolean;
}): React.JSX.Element {
  const { t } = useI18n();
  const identity = useLoader<PushIdentityInfo>(() => client.getPushIdentity());
  const devices = useLoader<{ devices?: ManagedPushDevice[] }>(() =>
    client.listManagedPushDevices()
  );
  const action = useAction();
  const [invitation, setInvitation] = useState<PushInvitation | null>(null);
  useRefresh(devices, visible);

  useEffect(() => {
    if (!invitation) return;
    const timeout = setTimeout(
      () => setInvitation(null),
      Math.max(0, Date.parse(invitation.expiresAt) - Date.now())
    );
    return () => clearTimeout(timeout);
  }, [invitation]);

  async function pair() {
    const response = await action.run(async () => {
      const invite = await client.createPushInvitation();
      const qr = qrcode(0, "M");
      qr.addData(invite.url);
      qr.make();
      return { ...invite, image: qr.createDataURL(4) };
    });
    if (response.ok) setInvitation(response.result);
  }

  async function change(operation: () => Promise<unknown>, message?: string) {
    const result = await action.run(operation, message);
    if (result.ok) await devices.reload();
  }

  return (
    <div className="st-stack">
      <Section title={t("App 设备")}>
        <Loaded loader={identity} label={t("推送配置")}>
          {(data) => (
            <Space wrap>
              <Tag color={data.available ? "green" : "grey"}>
                {data.available ? t("推送已配置") : t("推送关闭")}
              </Tag>
              {data.relayUrl && (
                <Typography.Text type="tertiary">
                  {data.relayUrl}
                </Typography.Text>
              )}
              {data.invitationsAvailable && (
                <Button
                  disabled={action.busy || location.protocol !== "https:"}
                  onClick={() => void pair()}
                >
                  {t("生成配对二维码")}
                </Button>
              )}
              {data.invitationsAvailable && location.protocol !== "https:" && (
                <Typography.Text type="tertiary">
                  {t("请通过 HTTPS 打开此页面以配对。")}
                </Typography.Text>
              )}
            </Space>
          )}
        </Loaded>
        <Feedback error={action.error} message={action.message} />
        <Loaded loader={devices} label={t("设备列表")}>
          {({ devices: rows = [] }) => (
            <NotificationList
              rows={rows}
              empty={t("暂无配对设备。")}
              render={(device) => (
                <DeviceRow
                  key={device.registrationId}
                  device={device}
                  paired={Boolean(
                    device.relayDeviceId && identity.data?.invitationsAvailable
                  )}
                  busy={action.busy}
                  update={(values) =>
                    change(
                      () =>
                        client.updatePushDevice(device.registrationId, values),
                      t("已保存")
                    )
                  }
                  test={() =>
                    change(
                      () => client.testPushDevice(device.registrationId),
                      t("测试已排队，可在投递记录查看结果。")
                    )
                  }
                  revoke={() =>
                    change(() => client.revokePushDevice(device.registrationId))
                  }
                />
              )}
            />
          )}
        </Loaded>
        <Modal
          title={t("扫描二维码配对 App")}
          visible={Boolean(invitation)}
          onCancel={() => setInvitation(null)}
          footer={null}
        >
          {invitation && (
            <>
              <img src={invitation.image} alt={t("App 配对二维码")} />
              <p>
                {t("有效至 {time}，仅可使用一次。", {
                  time: formatTimestamp(invitation.expiresAt),
                })}
              </p>
            </>
          )}
        </Modal>
      </Section>
      <PushQuietHours client={client} />
    </div>
  );
}

export function NotificationManagement({
  client,
  bodyProps,
  visible,
  requestedTab,
  openTicket,
  openSession,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
  visible: boolean;
  requestedTab?: { tab?: string; seq?: number } | null;
  openTicket: (id: string) => void;
  openSession: (id?: string) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [tab, setTab] = useState("pending");
  const [activity, setActivity] = useState<ActivityDetail | null>(null);
  const action = useAction();

  useEffect(() => {
    if (requestedTab?.tab) setTab(requestedTab.tab);
  }, [requestedTab]);

  async function openActivity(id: string) {
    const result = await action.run(() => client.getActivity(id));
    if (result.ok) setActivity(result.result);
  }

  return (
    <SemiSurface bodyProps={bodyProps} className="settings-root">
      <Feedback error={action.error} />
      <Tabs
        type="line"
        activeKey={tab}
        onChange={setTab}
        tabPaneMotion={false}
        className="st-tabs-root"
      >
        {Object.entries(TABS).map(([id, label]) => (
          <TabPane key={id} itemKey={id} tab={t(label)}>
            {tab === id && (
              <>
                {id === "pending" && (
                  <Pending
                    {...{
                      client,
                      visible,
                      openTicket,
                      openSession,
                      openActivity,
                    }}
                  />
                )}
                {id === "approvals" && (
                  <ApprovalHistory
                    {...{ client, visible, openSession, openActivity }}
                  />
                )}
                {id === "history" && (
                  <DeliveryHistory {...{ client, visible }} />
                )}
                {id === "channels" && <PushTab client={client} channelsOnly />}
                {id === "devices" && <AppDevices {...{ client, visible }} />}
              </>
            )}
          </TabPane>
        ))}
      </Tabs>
      <Modal
        title={t("操作审批详情")}
        visible={Boolean(activity)}
        onCancel={() => setActivity(null)}
        footer={null}
      >
        {activity && (
          <div className="st-stack">
            <strong>{(activity.approval ?? activity.receipt)?.summary}</strong>
            <span>
              {(activity.approval ?? activity.receipt)?.resource?.name ??
                (activity.approval ?? activity.receipt)?.resource?.id}
            </span>
            <span>{formatTimestamp(activity.updatedAt)}</span>
          </div>
        )}
      </Modal>
    </SemiSurface>
  );
}

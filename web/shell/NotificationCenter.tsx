import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Button,
  Empty,
  IconRefresh,
  IconSetting,
  Space,
  Spin,
  Tag,
  Typography,
} from "../semi/index.ts";
import { formatTimestamp } from "../settings/model.ts";
import {
  loadNotificationInbox,
  type InboxPermission,
  type InboxRow,
} from "../lib/notification-inbox.ts";
import { connectionError, type AgentClient } from "../lib/agent-client.ts";
import { formatHeaderDate, translate, useI18n } from "../i18n/index.ts";

type TagColorValue = React.ComponentProps<typeof Tag>["color"];

interface TypeMeta {
  label: string;
  color: TagColorValue;
}

interface ActivityItem {
  id: string;
  type?: string;
  updatedAt?: string;
  [key: string]: any;
}

const TYPE_META: Record<string, TypeMeta> = {
  approval: { label: "待审批", color: "amber" },
  receipt: { label: "任务回执", color: "green" },
  diagnosis: { label: "诊断建议", color: "blue" },
  goal: { label: "工单任务", color: "indigo" },
  run: { label: "执行记录", color: "cyan" },
  worker: { label: "子任务", color: "purple" },
  background_task: { label: "后台任务", color: "grey" },
};

/**
 * The drawer only surfaces notifications that arrived since it was last
 * opened. Older activity lives in the notification-management history tabs.
 */
const LAST_SEEN_KEY = "thebe.agent.notifications.lastSeen";

function readLastSeen(): string {
  try {
    return localStorage.getItem(LAST_SEEN_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeLastSeen(value: string): void {
  try {
    localStorage.setItem(LAST_SEEN_KEY, value);
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

function summarizeActivityItem(item: unknown): {
  title: string;
  detail: string;
} {
  if (!item || typeof item !== "object")
    return { title: translate("系统动态"), detail: "" };
  const record = item as Record<string, any>;
  const payload =
    record.approval ??
    record.receipt ??
    record.diagnosis ??
    record.goal ??
    record.run ??
    record.worker ??
    record.task ??
    record;
  const title =
    payload.title ||
    payload.toolName ||
    payload.action ||
    payload.summary ||
    record.type ||
    translate("系统通知");
  const detail =
    payload.reason ||
    payload.detail ||
    payload.argsSummary ||
    payload.message ||
    payload.status ||
    "";
  return {
    title: String(title),
    detail: detail && String(detail) !== String(title) ? String(detail) : "",
  };
}

export function NotificationCenter({
  client,
  open,
  triggerRef,
  onClose,
  onOpenNotificationSettings,
  onOpenTicket,
}: {
  client: AgentClient;
  open: boolean;
  triggerRef?: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onOpenNotificationSettings?: (tab?: string) => void;
  onOpenTicket?: (id: string) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const panelRef = useRef<HTMLElement | null>(null);
  const [loading, setLoading] = useState(false);
  const [permissions, setPermissions] = useState<InboxPermission[]>([]);
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [queueStatus, setQueueStatus] = useState<{
    pending?: number;
  } | null>(null);
  const [resolving, setResolving] = useState("");
  const [alerts, setAlerts] = useState<InboxRow[]>([]);
  const [error, setError] = useState("");
  const [cutoff, setCutoff] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    const [inboxRes, actRes, statusRes] = await Promise.allSettled([
      loadNotificationInbox(client),
      client.listActivity(25),
      client.getNotificationStatus(),
    ]);
    if (inboxRes.status === "fulfilled") {
      setPermissions(
        inboxRes.value
          .filter((row) => row.kind === "runtime")
          .map((row) => row.item as InboxPermission)
      );
      setAlerts(inboxRes.value.filter((row) => row.kind !== "runtime"));
    }
    if (actRes.status === "fulfilled") {
      const activity = actRes.value as { items?: ActivityItem[] } | null;
      setItems([
        ...new Map<string, ActivityItem>(
          (activity?.items ?? []).map((item) => [item.id, item])
        ).values(),
      ]);
    }
    if (statusRes.status === "fulfilled") {
      setQueueStatus(statusRes.value ?? null);
    }
    setLoading(false);
  }, [client]);

  useEffect(() => {
    if (!open) return;
    const openedAt = new Date().toISOString();
    setCutoff(readLastSeen() || openedAt);
    writeLastSeen(openedAt);
    void load();
    const timer = setInterval(load, 5_000);
    window.addEventListener("online", load);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", load);
    };
  }, [open, load]);

  const timelyItems = cutoff
    ? items.filter((item) => (item.updatedAt ?? "") > cutoff)
    : items;

  useEffect(() => {
    if (!open) return undefined;
    function handleDown(event: PointerEvent) {
      if (panelRef.current?.contains(event.target as Node)) return;
      if (triggerRef?.current?.contains(event.target as Node)) return;
      onClose();
    }
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("pointerdown", handleDown);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("pointerdown", handleDown);
      window.removeEventListener("keydown", handleKey);
    };
  }, [open, triggerRef, onClose]);

  async function resolvePermission(
    permissionId: string,
    response: "allow" | "deny"
  ) {
    setResolving(permissionId);
    setError("");
    try {
      await client.resolvePermission(permissionId, { response });
      await load();
    } catch (failure) {
      setError(connectionError(failure));
    } finally {
      setResolving("");
    }
  }

  return (
    <aside
      ref={panelRef}
      className={`notif-drawer semi-always-light${open ? " is-open" : ""}`}
      aria-label={t("通知中心")}
      aria-hidden={!open}
    >
      <header className="notif-head">
        <div className="notif-date-block">
          <strong className="notif-title">{t("通知中心")}</strong>
          <span className="notif-date">{formatHeaderDate(new Date())}</span>
        </div>
        <Space spacing={4}>
          <Button
            size="small"
            theme="borderless"
            type="tertiary"
            icon={<IconRefresh />}
            loading={loading}
            aria-label={t("刷新通知")}
            onClick={() => void load()}
          />
          <Button
            size="small"
            theme="borderless"
            type="tertiary"
            icon={<IconSetting />}
            aria-label={t("打开通知管理")}
            onClick={() => {
              onClose();
              onOpenNotificationSettings?.();
            }}
          />
        </Space>
      </header>

      <div className="notif-body">
        {error && <p role="alert">{error}</p>}
        {alerts.length > 0 && (
          <section className="notif-group">
            <div className="notif-group-title">{t("待办与工单告警")}</div>
            {alerts.map((row) => (
              <div key={row.key} className="notif-card">
                <strong>{row.title}</strong>
                <Button
                  size="small"
                  onClick={() => {
                    onClose();
                    if (row.kind === "activity") onOpenNotificationSettings?.();
                    else onOpenTicket?.(row.linkId as string);
                  }}
                >
                  {row.kind === "activity"
                    ? t("查看待审批操作")
                    : t("打开工单")}
                </Button>
              </div>
            ))}
          </section>
        )}
        {permissions.length > 0 ? (
          <section className="notif-group">
            <div className="notif-group-title">
              <span>{t("待审批请求")}</span>
              <Tag color="amber" type="light" size="small">
                {permissions.length}
              </Tag>
            </div>
            {permissions.map((perm) => (
              <div key={perm.id} className="notif-card">
                <div className="notif-card-head">
                  <strong>{perm.toolName}</strong>
                  <Tag
                    color={perm.risk === "high" ? "red" : "amber"}
                    type="light"
                    size="small"
                  >
                    {perm.risk === "high" ? t("高风险") : t("待确认")}
                  </Tag>
                </div>
                {perm.argsSummary ? (
                  <p className="notif-card-desc">{perm.argsSummary}</p>
                ) : null}
                <Space spacing={8}>
                  <Button
                    size="small"
                    theme="solid"
                    type="primary"
                    loading={resolving === perm.id}
                    onClick={() => void resolvePermission(perm.id, "allow")}
                  >
                    {t("允许一次")}
                  </Button>
                  <Button
                    size="small"
                    type="danger"
                    disabled={resolving === perm.id}
                    onClick={() => void resolvePermission(perm.id, "deny")}
                  >
                    {t("拒绝")}
                  </Button>
                </Space>
              </div>
            ))}
          </section>
        ) : null}

        <section className="notif-group">
          <div className="notif-group-title">
            <span>{t("新通知")}</span>
            <Space spacing={4} align="center">
              {queueStatus && (queueStatus.pending ?? 0) > 0 ? (
                <span className="notif-queue-pill">
                  {t("待发送 {count}", {
                    count: queueStatus.pending ?? 0,
                  })}
                </span>
              ) : null}
              <Button
                size="small"
                theme="borderless"
                type="tertiary"
                onClick={() => {
                  onClose();
                  onOpenNotificationSettings?.("history");
                }}
              >
                {t("历史通知")}
              </Button>
            </Space>
          </div>
          {loading && timelyItems.length === 0 ? (
            <div className="notif-loading">
              <Spin />
            </div>
          ) : timelyItems.length === 0 ? (
            <div className="notif-empty">
              <Empty
                description={t("暂无新通知，历史通知可在通知管理中查看。")}
              />
            </div>
          ) : (
            <div className="notif-list">
              {timelyItems.map((item) => {
                const meta = TYPE_META[item.type ?? ""] ?? {
                  label: "通知",
                  color: "grey",
                };
                const summary = summarizeActivityItem(item);
                return (
                  <div key={item.id} className="notif-card">
                    <div className="notif-card-head">
                      <Tag color={meta.color} type="light" size="small">
                        {t(meta.label)}
                      </Tag>
                      {item.updatedAt ? (
                        <Typography.Text type="tertiary" size="small">
                          {formatTimestamp(item.updatedAt)}
                        </Typography.Text>
                      ) : null}
                    </div>
                    <strong className="notif-card-title">
                      {summary.title}
                    </strong>
                    {summary.detail ? (
                      <p className="notif-card-desc">{summary.detail}</p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}

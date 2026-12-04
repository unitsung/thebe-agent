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
} from "./semi/index.js";
import { formatTimestamp } from "./settings/model.js";
import { loadNotificationInbox } from "./notification-inbox.js";
import { connectionError } from "./agent-client.js";

const TYPE_META = {
  approval: { label: "待审批", color: "amber" },
  receipt: { label: "任务回执", color: "green" },
  diagnosis: { label: "诊断建议", color: "blue" },
  goal: { label: "工单任务", color: "indigo" },
  run: { label: "执行记录", color: "cyan" },
  worker: { label: "子任务", color: "purple" },
  background_task: { label: "后台任务", color: "grey" },
};

const WEEKDAYS_FULL = [
  "星期日",
  "星期一",
  "星期二",
  "星期三",
  "星期四",
  "星期五",
  "星期六",
];

function formatHeaderDate(date) {
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS_FULL[date.getDay()]}`;
}

function summarizeActivityItem(item) {
  if (!item || typeof item !== "object")
    return { title: "系统动态", detail: "" };
  const payload =
    item.approval ??
    item.receipt ??
    item.diagnosis ??
    item.goal ??
    item.run ??
    item.worker ??
    item.task ??
    item;
  const title =
    payload.title ||
    payload.toolName ||
    payload.action ||
    payload.summary ||
    item.type ||
    "系统通知";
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
}) {
  const panelRef = useRef(null);
  const [loading, setLoading] = useState(false);
  const [permissions, setPermissions] = useState([]);
  const [items, setItems] = useState([]);
  const [queueStatus, setQueueStatus] = useState(null);
  const [resolving, setResolving] = useState("");
  const [alerts, setAlerts] = useState([]);
  const [error, setError] = useState("");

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
          .map((row) => row.item)
      );
      setAlerts(inboxRes.value.filter((row) => row.kind !== "runtime"));
    }
    if (actRes.status === "fulfilled") {
      setItems([
        ...new Map(
          (actRes.value?.items ?? []).map((item) => [item.id, item])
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
    void load();
    const timer = setInterval(load, 5_000);
    window.addEventListener("online", load);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", load);
    };
  }, [open, load]);

  useEffect(() => {
    if (!open) return undefined;
    function handleDown(event) {
      if (panelRef.current?.contains(event.target)) return;
      if (triggerRef?.current?.contains(event.target)) return;
      onClose();
    }
    function handleKey(event) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("pointerdown", handleDown);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("pointerdown", handleDown);
      window.removeEventListener("keydown", handleKey);
    };
  }, [open, triggerRef, onClose]);

  async function resolvePermission(permissionId, response) {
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
      aria-label="通知中心"
      aria-hidden={!open}
    >
      <header className="notif-head">
        <div className="notif-date-block">
          <strong className="notif-title">通知中心</strong>
          <span className="notif-date">{formatHeaderDate(new Date())}</span>
        </div>
        <Space spacing={4}>
          <Button
            size="small"
            theme="borderless"
            type="tertiary"
            icon={<IconRefresh />}
            loading={loading}
            aria-label="刷新通知"
            onClick={() => void load()}
          />
          <Button
            size="small"
            theme="borderless"
            type="tertiary"
            icon={<IconSetting />}
            aria-label="打开通知管理"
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
            <div className="notif-group-title">待办与工单告警</div>
            {alerts.map((row) => (
              <div key={row.key} className="notif-card">
                <strong>{row.title}</strong>
                <Button
                  size="small"
                  onClick={() => {
                    onClose();
                    if (row.kind === "activity") onOpenNotificationSettings();
                    else onOpenTicket(row.linkId);
                  }}
                >
                  {row.kind === "activity" ? "查看待审批操作" : "打开工单"}
                </Button>
              </div>
            ))}
          </section>
        )}
        {permissions.length > 0 ? (
          <section className="notif-group">
            <div className="notif-group-title">
              <span>待审批请求</span>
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
                    {perm.risk === "high" ? "高风险" : "待确认"}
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
                    允许一次
                  </Button>
                  <Button
                    size="small"
                    type="danger"
                    disabled={resolving === perm.id}
                    onClick={() => void resolvePermission(perm.id, "deny")}
                  >
                    拒绝
                  </Button>
                </Space>
              </div>
            ))}
          </section>
        ) : null}

        <section className="notif-group">
          <div className="notif-group-title">
            <span>最近动态</span>
            {queueStatus ? (
              <span className="notif-queue-pill">
                待发送 {queueStatus.pending ?? 0}
              </span>
            ) : null}
          </div>
          {loading && items.length === 0 ? (
            <div className="notif-loading">
              <Spin />
            </div>
          ) : items.length === 0 ? (
            <div className="notif-empty">
              <Empty description="暂无新通知" />
            </div>
          ) : (
            <div className="notif-list">
              {items.map((item) => {
                const meta = TYPE_META[item.type] ?? {
                  label: "通知",
                  color: "grey",
                };
                const summary = summarizeActivityItem(item);
                return (
                  <div key={item.id} className="notif-card">
                    <div className="notif-card-head">
                      <Tag color={meta.color} type="light" size="small">
                        {meta.label}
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

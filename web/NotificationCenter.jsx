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
}) {
  const panelRef = useRef(null);
  const [loading, setLoading] = useState(false);
  const [permissions, setPermissions] = useState([]);
  const [items, setItems] = useState([]);
  const [queueStatus, setQueueStatus] = useState(null);
  const [resolving, setResolving] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    const [permRes, actRes, statusRes] = await Promise.allSettled([
      client.listPermissions(),
      client.listActivity(25),
      client.getNotificationStatus(),
    ]);
    if (permRes.status === "fulfilled") {
      setPermissions(Array.isArray(permRes.value) ? permRes.value : []);
    }
    if (actRes.status === "fulfilled") {
      setItems(Array.isArray(actRes.value?.items) ? actRes.value.items : []);
    }
    if (statusRes.status === "fulfilled") {
      setQueueStatus(statusRes.value ?? null);
    }
    setLoading(false);
  }, [client]);

  useEffect(() => {
    if (open) void load();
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
    try {
      await client.resolvePermission(permissionId, { response });
      await load();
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
            aria-label="通知设置"
            onClick={() => {
              onClose();
              onOpenNotificationSettings?.();
            }}
          />
        </Space>
      </header>

      <div className="notif-body">
        {permissions.length > 0 ? (
          <section className="notif-group">
            <div className="notif-group-title">
              <span>待审批请求</span>
              <Tag color="amber" type="light" size="small">
                {permissions.length}
              </Tag>
            </div>
            {permissions.map((perm) => (
              <div key={perm.permissionId} className="notif-card">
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
                    loading={resolving === perm.permissionId}
                    onClick={() =>
                      void resolvePermission(perm.permissionId, "allow")
                    }
                  >
                    允许一次
                  </Button>
                  <Button
                    size="small"
                    type="danger"
                    disabled={resolving === perm.permissionId}
                    onClick={() =>
                      void resolvePermission(perm.permissionId, "deny")
                    }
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

import {
  IconRefresh,
  IconSearch,
  IconTick,
  IconClose,
  IconChevronRight,
} from "@douyinfe/semi-icons";
import { useEffect, useState, useRef } from "react";
import {
  Button,
  Card,
  Tag,
  Input,
  Select,
  SideSheet,
  Modal,
  Banner,
  Pagination,
  Empty,
  Spin,
  List,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  loadPending,
  readPending,
  pendingKey,
  type Pending,
  type Source,
} from "./pending.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import { when, type AdminApi } from "../../shared/types.ts";

import { mainId, isChat } from "../chat/sessions/core.ts";
import { canApprove, resolvePending, type Outcome } from "./pending-actions.ts";
const outcomes: Record<Outcome["state"], [string, string]> = {
  stale: [
    "请求已变化或过期，未提交。",
    "Changed or expired. Nothing was submitted.",
  ],
  unavailable: [
    "无法核对最新请求，未提交。",
    "Could not review the request. Nothing was submitted.",
  ],
  unknown: [
    "结果未知，请先核对实际状态，勿重复提交。",
    "Outcome unknown. Check actual state before retrying.",
  ],
  denied: ["已拒绝请求。", "Request denied."],
  allowed: [
    "仅本次授权已提交，请在原会话或任务查看执行结果。",
    "Approved once. Check the original chat or task for execution.",
  ],
  created: ["已关联工单。", "Ticket linked."],
  dismissed: ["已忽略建议。", "Suggestion dismissed."],
  executed: ["MCP 已执行。", "MCP write executed."],
  verified: ["执行成功，验证通过。", "Executed and verified."],
  failed: ["执行失败。", "Execution failed."],
  unverified: [
    "已执行，验证未通过或不可用。",
    "Executed without successful verification.",
  ],
};
const labels: Record<Source, string> = {
  activity: "Diagnosis",
  permissions: "Tool permission",
  "mcp-approvals": "MCP write",
  decisions: "Decision",
  tickets: "Ticket",
};

export function PendingWork({
  apiCall,
  updated,
  paused,
  openTasks,
  openChat,
}: {
  apiCall: AdminApi;
  updated?: Date;
  paused: boolean;
  openTasks: (id: string) => void;
  openChat: (id: string) => void;
}) {
  const { t, language } = useAdminLocale();
  const [view, setView] = useState<Awaited<ReturnType<typeof loadPending>>>();
  const [sequence, reload] = useState(0);
  const [detail, setDetail] = useState<Pending>();
  const [message, setMessage] = useState("");
  const zh = language === "zh-CN";
  const [query, search] = useState("");
  const [source, filter] = useState("");
  const [page, changePage] = useState(1);
  const [confirm, ask] = useState<boolean>();
  const [outcome, report] = useState<Outcome>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    ask(undefined);
    setView(undefined);
    setDetail(undefined);
    void loadPending(apiCall).then((value) => {
      if (generation.current === current) setView(value);
    });
    return () => {
      generation.current++;
    };
  }, [apiCall, sequence, updated]);
  const refresh = () => reload((n) => n + 1);
  async function open(row: Pending) {
    const current = ++generation.current;
    setDetail(undefined);
    setMessage("");
    report(undefined);
    try {
      const latest = await readPending(apiCall, row);
      if (current !== generation.current) return;
      if (!latest) {
        setMessage(t("This item is no longer pending."));
        refresh();
        return;
      }
      setDetail(latest);
    } catch {
      if (current === generation.current) setMessage(t("Unavailable"));
    }
  }
  async function submit() {
    if (!detail || paused || confirm === undefined || lock.current) return;
    lock.current = true;
    setBusy(true);
    const current = generation.current;
    try {
      report(
        await resolvePending(
          apiCall,
          detail,
          confirm,
          () => generation.current === current
        )
      );
    } catch {
      report({ state: "unavailable" });
    } finally {
      lock.current = false;
      setBusy(false);
      ask(undefined);
      setDetail(undefined);
      refresh();
    }
  }
  const rows = (view?.rows ?? []).filter(
    (r) =>
      (!source || source === r.source) &&
      [r.target, r.id, r.caller, r.sessionId, t(labels[r.source])]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase().trim())
  );
  const size = 12;
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / size)));
  const decision = detail?.source === "decisions";
  const yes = decision
    ? zh
      ? "创建工单"
      : "Create ticket"
    : detail?.source === "permissions"
      ? zh
        ? "仅允许本次"
        : "Allow once"
      : zh
        ? "批准并执行"
        : "Approve and execute";
  const no = decision ? (zh ? "忽略" : "Dismiss") : zh ? "拒绝" : "Deny";
  const resource = detail?.action?.resource;
  const target =
    detail &&
    [t(labels[detail.source]), detail.target, t(detail.risk)].join(" · ");
  const session = detail?.sessionId;
  const ticketId = outcome?.ticketId;
  const searchLabel = zh
    ? "搜索目标、来源或 ID"
    : "Search target, source or ID";
  return (
    <>
      <Card
        title={
          <div className="toolbar">
            <Input
              style={{ width: "min(235px, 100%)" }}
              prefix={<IconSearch />}
              showClear
              value={query}
              aria-label={searchLabel}
              placeholder={searchLabel}
              onChange={(v) => {
                search(v);
                changePage(1);
              }}
            />
            <Select
              aria-label={zh ? "按来源筛选" : "Filter by source"}
              style={{ minWidth: 140 }}
              value={source}
              optionList={[
                { value: "", label: zh ? "全部来源" : "All sources" },
                ...Object.entries(labels).map(([value, key]) => ({
                  value,
                  label: t(key),
                })),
              ]}
              onChange={(v) => {
                filter(String(v));
                changePage(1);
              }}
            />
          </div>
        }
        headerExtraContent={
          <Button
            icon={<IconRefresh />}
            aria-label={t("Refresh")}
            title={t("Refresh")}
            disabled={busy}
            onClick={() => {
              setMessage("");
              refresh();
            }}
          />
        }
      >
        {message && <Banner type="warning" description={message} />}
        {outcome && (
          <Banner
            type={
              [
                "unknown",
                "failed",
                "unverified",
                "stale",
                "unavailable",
              ].includes(outcome.state)
                ? "warning"
                : "success"
            }
            description={
              <>
                {outcomes[outcome.state][zh ? 0 : 1]} {outcome.receiptId}{" "}
                {ticketId && (
                  <Button onClick={() => openTasks(ticketId)}>
                    {t("Task center")}
                  </Button>
                )}
              </>
            }
            onClose={() => report(undefined)}
          />
        )}
        {view?.failed.map((s) => (
          <Banner
            key={s}
            type="warning"
            description={t(labels[s]) + " · " + t("Unavailable")}
          />
        ))}
        {view?.truncated.map((s) => (
          <Banner
            key={s}
            description={t(labels[s]) + " · " + t("Showing recent items only")}
          />
        ))}
        {!view ? (
          <Spin />
        ) : rows.length === 0 ? (
          <Empty
            description={
              query || source
                ? zh
                  ? "没有匹配的请求"
                  : "No matching requests"
                : t("No pending items in the available sources.")
            }
          />
        ) : (
          <List>
            {rows.slice((current - 1) * size, current * size).map((row) => (
              <List.Item
                key={pendingKey(row)}
                main={
                  <div style={{ overflowWrap: "anywhere" }}>
                    <div className="toolbar">
                      <Tag color={row.risk === "High risk" ? "red" : "blue"}>
                        {t(labels[row.source])}
                      </Tag>
                      <strong>{row.target}</strong>
                      <Tag>{t(row.risk)}</Tag>
                    </div>
                    <Typography.Text type="tertiary" size="small">
                      {row.id.slice(-8)} · {when(row.at, language)} ·{" "}
                      {Math.max(
                        0,
                        Math.floor((Date.now() - Date.parse(row.at)) / 60000)
                      )}{" "}
                      {t("min waiting")}
                    </Typography.Text>
                    {view.rows
                      .filter((r) => row.related.includes(pendingKey(r)))
                      .map((r) => (
                        <Button
                          size="small"
                          theme="borderless"
                          key={pendingKey(r)}
                          onClick={() => void open(r)}
                        >
                          {t("Related")} · {t(labels[r.source])}{" "}
                          {r.id.slice(-8)}
                        </Button>
                      ))}
                  </div>
                }
                extra={
                  <Button
                    icon={<IconChevronRight />}
                    aria-label={t("View latest") + " " + row.target}
                    title={t("View latest")}
                    disabled={busy}
                    onClick={() => void open(row)}
                  />
                }
              />
            ))}
          </List>
        )}
        {rows.length > size && (
          <Pagination
            total={rows.length}
            pageSize={size}
            currentPage={current}
            onPageChange={changePage}
          />
        )}
      </Card>
      <SideSheet
        closeOnEsc={!busy && confirm === undefined}
        visible={!!detail}
        title={detail && t(labels[detail.source])}
        width="min(500px,100vw)"
        onCancel={() => {
          if (!busy && confirm === undefined) setDetail(undefined);
        }}
      >
        {detail && (
          <div style={{ overflowWrap: "anywhere" }}>
            <Typography.Title heading={5}>{detail.target}</Typography.Title>
            <p>
              <Tag>{t(detail.risk)}</Tag> · {when(detail.at, language)}
            </p>
            <Typography.Text copyable>{detail.id}</Typography.Text>
            {detail.caller && (
              <p>
                {zh ? "发起人" : "Caller"} · {detail.caller}
              </p>
            )}
            {session && (
              <p>
                {t("Chat")} · {session}
              </p>
            )}
            {detail.expiresAt && (
              <p>
                {zh ? "到期时间" : "Expires"} ·{" "}
                {when(detail.expiresAt, language)}
              </p>
            )}
            {resource && (
              <p>
                {[
                  resource.provider,
                  resource.instanceId,
                  resource.environmentId,
                  resource.endpointId,
                  resource.id,
                ]
                  .filter((x) => x != null)
                  .join(" / ")}
              </p>
            )}
            {detail.summary && (
              <p style={{ whiteSpace: "pre-wrap" }}>{detail.summary}</p>
            )}
            {session && (isChat(session) || session === mainId) && (
              <Button theme="borderless" onClick={() => openChat(session)}>
                {zh ? "打开原会话" : "Open original chat"}
              </Button>
            )}
            {detail.source === "tickets" ? (
              <Button theme="solid" onClick={() => openTasks(detail.id)}>
                {t("Task center")}
              </Button>
            ) : (
              <>
                {!canApprove(detail) && (
                  <Banner
                    type="warning"
                    description={
                      zh
                        ? "请求信息不完整，无法批准。"
                        : "Incomplete request. Approval is unavailable."
                    }
                  />
                )}
                <div className="row-actions" style={{ marginTop: 24 }}>
                  <Button
                    icon={<IconClose />}
                    disabled={busy || paused}
                    onClick={() => ask(false)}
                  >
                    {no}
                  </Button>
                  <Button
                    icon={<IconTick />}
                    disabled={busy || paused || !canApprove(detail)}
                    theme="solid"
                    onClick={() => ask(true)}
                  >
                    {yes}
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </SideSheet>
      <Modal
        width="min(490px,94vw)"
        visible={confirm !== undefined && !!detail}
        title={confirm ? yes : no}
        okText={confirm ? yes : no}
        cancelText={t("Cancel")}
        confirmLoading={busy}
        okButtonProps={{ disabled: paused }}
        onCancel={() => {
          if (!busy) ask(undefined);
        }}
        onOk={() => void submit()}
      >
        <div style={{ overflowWrap: "anywhere" }}>
          {target}
          {decision && confirm && (
            <p>
              {zh
                ? "会启动后台执行，可能消耗模型额度。"
                : "This starts background work and may consume model credits."}
            </p>
          )}
          {detail?.caller && (
            <p>
              {zh ? "发起人" : "Caller"} · {detail.caller}
            </p>
          )}
          {detail?.sessionId && (
            <p>
              {t("Chat")} · {detail.sessionId}
            </p>
          )}
          <p>{detail?.id}</p>
          {resource && (
            <p>
              {resource.instanceId} / {resource.id}
            </p>
          )}
          {detail?.summary}
        </div>
      </Modal>
    </>
  );
}

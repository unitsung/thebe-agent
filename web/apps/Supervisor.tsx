import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Button,
  IconInbox,
  IconPause,
  IconPlay,
  IconRefresh,
  Input,
  Space,
  Tag,
  Typography,
} from "../semi/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import { formatTimestamp } from "../settings/model.ts";
import { Feedback, useAction, useLoader } from "../settings/ui.tsx";
import {
  isActiveStage,
  ticketStage,
  ticketSummary,
  ticketTitle,
  type TicketRecord,
} from "../lib/ticket-stage.ts";
import {
  decisionTitle,
  pendingDecisions,
  type DecisionView,
} from "../lib/decision-inbox.ts";
import type { AgentClient } from "../lib/agent-client.ts";
import { SupervisorChat } from "../chat/SupervisorChat.tsx";
import "../styles/supervisor.css";

interface SubagentRun {
  runId: string;
  status?: string;
  profileName: string;
  task: string;
  createdAt?: string;
}

interface ScheduleRow {
  id: string;
  title?: string;
  goal?: string;
  enabled?: boolean;
  nextRunAt?: string;
}

const SUBAGENT_STATUS: Record<string, string> = {
  queued: "排队中",
  running: "运行中",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
  interrupted: "已中断",
};

type ReplyPayload =
  | { permissionId: string; permissionDecision: "allow" | "deny" }
  | { placementId: string; placementDecision: "allow" | "deny" }
  | { attentionId: string; answer: string }
  | { attentionId: string; decision: "accept" | "reject"; answer?: string };

/** One Ticket row in the operations rail, with whatever needs a person. */
function TicketRow({
  item,
  busy,
  onControl,
  onReply,
  onOpenTicket,
}: {
  item: TicketRecord;
  busy: boolean;
  onControl: (id: string, verb: string) => void;
  onReply: (ticketId: string, payload: ReplyPayload) => Promise<boolean>;
  onOpenTicket: (id: string) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const ticket = item.ticket ?? {};
  const ticketId = ticket.id as string;
  const stage = ticketStage(item);
  const controls = new Set<string>(item.controls ?? []);
  const attention = item.receipt?.attention;
  const placement = item.receipt?.placementAttention;
  const pendingPerms: Array<{
    id: string;
    toolName?: string;
    argsSummary?: string;
  }> = item.execution?.pendingPermissions ?? [];
  const [answerText, setAnswerText] = useState("");

  const needsPerson =
    stage === "attention" ||
    Boolean(attention) ||
    Boolean(placement) ||
    pendingPerms.length > 0;

  return (
    <li className="sv-item">
      <div className="sv-item-head">
        <strong className="sv-item-title">{ticketTitle(item)}</strong>
        {needsPerson ? (
          <Tag size="small" type="light" color="amber">
            {t("需要你")}
          </Tag>
        ) : (
          <Tag size="small" type="light" color="blue">
            {t(
              stage === "running"
                ? "进行中"
                : stage === "queued"
                  ? "排队中"
                  : stage
            )}
          </Tag>
        )}
      </div>
      {ticketSummary(item) ? (
        <Typography.Text type="tertiary" size="small" component="p">
          {ticketSummary(item)}
        </Typography.Text>
      ) : null}

      {attention && ticketId ? (
        <div className="sv-subpanel">
          <Typography.Text size="small">
            {attention.kind === "review"
              ? t("结果待验收：{text}", {
                  text: attention.question ?? attention.summary ?? "",
                })
              : t("执行器提问：{text}", { text: attention.question ?? "" })}
          </Typography.Text>
          <div className="sv-reply-row">
            <Input
              size="small"
              value={answerText}
              placeholder={
                attention.kind === "review"
                  ? t("驳回时填写修订意见")
                  : t("输入回复内容…")
              }
              disabled={busy}
              onChange={setAnswerText}
            />
            {attention.kind === "review" ? (
              <Space>
                <Button
                  size="small"
                  theme="solid"
                  type="primary"
                  disabled={busy}
                  onClick={() =>
                    void onReply(ticketId, {
                      attentionId: attention.id,
                      decision: "accept",
                    })
                  }
                >
                  {t("通过")}
                </Button>
                <Button
                  size="small"
                  type="warning"
                  disabled={busy || !answerText.trim()}
                  onClick={async () => {
                    const ok = await onReply(ticketId, {
                      attentionId: attention.id,
                      decision: "reject",
                      answer: answerText.trim(),
                    });
                    if (ok) setAnswerText("");
                  }}
                >
                  {t("要求修改")}
                </Button>
              </Space>
            ) : (
              <Button
                size="small"
                theme="solid"
                type="primary"
                disabled={busy || !answerText.trim()}
                onClick={async () => {
                  const ok = await onReply(ticketId, {
                    attentionId: attention.id,
                    answer: answerText.trim(),
                  });
                  if (ok) setAnswerText("");
                }}
              >
                {t("发送回复")}
              </Button>
            )}
          </div>
        </div>
      ) : null}

      {placement && ticketId ? (
        <div className="sv-subpanel">
          <Typography.Text size="small">
            {t("文件放置待确认：{path}", {
              path: placement.destination ?? placement.id,
            })}
          </Typography.Text>
          <Space>
            <Button
              size="small"
              theme="solid"
              type="primary"
              disabled={busy}
              onClick={() =>
                void onReply(ticketId, {
                  placementId: placement.id,
                  placementDecision: "allow",
                })
              }
            >
              {t("允许放置")}
            </Button>
            <Button
              size="small"
              type="danger"
              disabled={busy}
              onClick={() =>
                void onReply(ticketId, {
                  placementId: placement.id,
                  placementDecision: "deny",
                })
              }
            >
              {t("拒绝")}
            </Button>
          </Space>
        </div>
      ) : null}

      {pendingPerms.map((perm) => (
        <div key={perm.id} className="sv-subpanel">
          <Typography.Text size="small">
            {t("工具权限请求：{tool}", { tool: perm.toolName ?? perm.id })}
          </Typography.Text>
          {perm.argsSummary ? (
            <Typography.Text type="tertiary" size="small" component="p">
              {perm.argsSummary}
            </Typography.Text>
          ) : null}
          <Space>
            <Button
              size="small"
              theme="solid"
              type="primary"
              disabled={busy}
              onClick={() =>
                void onReply(ticketId, {
                  permissionId: perm.id,
                  permissionDecision: "allow",
                })
              }
            >
              {t("允许")}
            </Button>
            <Button
              size="small"
              type="danger"
              disabled={busy}
              onClick={() =>
                void onReply(ticketId, {
                  permissionId: perm.id,
                  permissionDecision: "deny",
                })
              }
            >
              {t("拒绝")}
            </Button>
          </Space>
        </div>
      ))}

      <div className="sv-item-actions">
        {ticketId ? (
          <>
            {controls.has("pause") ? (
              <Button
                size="small"
                icon={<IconPause />}
                disabled={busy}
                onClick={() => onControl(ticketId, "pause")}
              >
                {t("暂停")}
              </Button>
            ) : null}
            {controls.has("resume") ? (
              <Button
                size="small"
                icon={<IconPlay />}
                disabled={busy}
                onClick={() => onControl(ticketId, "resume")}
              >
                {t("继续")}
              </Button>
            ) : null}
            {controls.has("retry") ? (
              <Button
                size="small"
                disabled={busy}
                onClick={() => onControl(ticketId, "retry")}
              >
                {t("重试")}
              </Button>
            ) : null}
            {controls.has("stop") ? (
              <Button
                size="small"
                type="danger"
                disabled={busy}
                onClick={() => onControl(ticketId, "stop")}
              >
                {t("停止")}
              </Button>
            ) : null}
            <Button size="small" onClick={() => onOpenTicket(ticketId)}>
              {t("打开工单")}
            </Button>
          </>
        ) : null}
      </div>
    </li>
  );
}

export function Supervisor({
  client,
  bodyProps,
  onOpenTicket,
  onOpenApp,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
  onOpenTicket: (id: string) => void;
  onOpenApp: (id: string) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const tickets = useLoader<{ tickets?: TicketRecord[] }>(() =>
    client.listTickets()
  );
  const subagents = useLoader<{ subagents?: SubagentRun[] }>(() =>
    client.listSubagents()
  );
  const schedules = useLoader<{ schedules?: ScheduleRow[] }>(() =>
    client.listSchedules()
  );
  const decisionsLoader = useLoader<{ decisions?: DecisionView[] }>(() =>
    client.listDecisions(30)
  );
  const action = useAction();
  const [railOpen, setRailOpen] = useState(false);
  const [isNarrow, setIsNarrow] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const update = () =>
      setIsNarrow(el.clientWidth > 0 && el.clientWidth < 880);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { working, attention } = useMemo(() => {
    const items = tickets.data?.tickets ?? [];
    const active = items.filter((item) => isActiveStage(ticketStage(item)));
    const needsPerson = active.filter(
      (item) =>
        ticketStage(item) === "attention" ||
        Boolean(item.receipt?.attention) ||
        Boolean(item.receipt?.placementAttention) ||
        (item.execution?.pendingPermissions?.length ?? 0) > 0
    );
    return {
      working: active.filter((item) => !needsPerson.includes(item)),
      attention: needsPerson,
    };
  }, [tickets.data]);

  const candidates = useMemo(
    () => pendingDecisions(decisionsLoader.data?.decisions ?? []).slice(0, 4),
    [decisionsLoader.data]
  );
  const runningSubagents = (subagents.data?.subagents ?? [])
    .filter((run) => run.status === "queued" || run.status === "running")
    .slice(0, 4);
  const upcoming = (schedules.data?.schedules ?? [])
    .filter((schedule) => schedule.enabled !== false && schedule.nextRunAt)
    .sort((a, b) => (a.nextRunAt ?? "").localeCompare(b.nextRunAt ?? ""))
    .slice(0, 3);

  const refresh = useCallback(() => {
    void tickets.reload();
    void subagents.reload();
    void schedules.reload();
    void decisionsLoader.reload();
  }, [tickets, subagents, schedules, decisionsLoader]);

  const controlTicket = useCallback(
    async (id: string, verb: string) => {
      const res = await action.run(
        () => client.controlTicket(id, verb),
        t("工单状态已更新")
      );
      if (res.ok) void tickets.reload();
    },
    [action, client, t, tickets]
  );

  const replyTicket = useCallback(
    async (ticketId: string, payload: ReplyPayload): Promise<boolean> => {
      const res = await action.run(
        () => client.replyTicket(ticketId, payload),
        t("已提交回应")
      );
      if (res.ok) void tickets.reload();
      return res.ok;
    },
    [action, client, t, tickets]
  );

  async function handleDecision(id: string, kind: "accept" | "dismiss") {
    const res = await action.run(
      () =>
        kind === "accept"
          ? client.acceptDecision(id)
          : client.dismissDecision(id),
      kind === "accept" ? t("已批准执行并生成工单") : t("已忽略建议")
    );
    if (res.ok) {
      void decisionsLoader.reload();
      if (kind === "accept") void tickets.reload();
    }
  }

  const rail = (
    <aside
      className={`sv-rail${isNarrow ? " is-overlay" : ""}`}
      aria-label={t("主管运行面板")}
    >
      <div className="sv-rail-head">
        <span className="sv-rail-title">{t("运行面板")}</span>
        <button
          type="button"
          className="sv-rail-btn"
          aria-label={t("刷新运行面板")}
          onClick={refresh}
        >
          <IconRefresh size="small" />
        </button>
        {isNarrow ? (
          <button
            type="button"
            className="sv-rail-close"
            aria-label={t("关闭运行面板")}
            onClick={() => setRailOpen(false)}
          >
            {t("关闭")}
          </button>
        ) : null}
      </div>

      <div className="sv-rail-scroll">
        <section className="sv-section">
          <div className="sv-section-head">
            <span>{t("需要你")}</span>
            <Tag
              size="small"
              type="light"
              color={attention.length ? "amber" : "grey"}
            >
              {attention.length}
            </Tag>
          </div>
          {attention.length ? (
            <ul className="sv-list">
              {attention.map((item) => (
                <TicketRow
                  key={item.ticket?.id}
                  item={item}
                  busy={action.busy}
                  onControl={(id, verb) => void controlTicket(id, verb)}
                  onReply={replyTicket}
                  onOpenTicket={onOpenTicket}
                />
              ))}
            </ul>
          ) : (
            <p className="sv-empty">{t("暂无待处理事项。")}</p>
          )}
        </section>

        <section className="sv-section">
          <div className="sv-section-head">
            <span>{t("执行中")}</span>
            <Tag size="small" type="light" color="blue">
              {working.length}
            </Tag>
          </div>
          {working.length ? (
            <ul className="sv-list">
              {working.slice(0, 4).map((item) => (
                <TicketRow
                  key={item.ticket?.id}
                  item={item}
                  busy={action.busy}
                  onControl={(id, verb) => void controlTicket(id, verb)}
                  onReply={replyTicket}
                  onOpenTicket={onOpenTicket}
                />
              ))}
            </ul>
          ) : (
            <p className="sv-empty">{t("主管当前没有执行中的任务。")}</p>
          )}
        </section>

        <section className="sv-section">
          <div className="sv-section-head">
            <span>{t("候选建议")}</span>
            <Button size="small" onClick={() => onOpenApp("inbox")}>
              <IconInbox size="small" /> {t("收件箱")}
            </Button>
          </div>
          {candidates.length ? (
            <ul className="sv-list">
              {candidates.map((decision) => (
                <li key={decision.id} className="sv-item">
                  <div className="sv-item-head">
                    <strong className="sv-item-title">
                      {decisionTitle(decision)}
                    </strong>
                    <Tag size="small" type="light" color="amber">
                      {t("候选建议")}
                    </Tag>
                  </div>
                  <Typography.Text type="tertiary" size="small">
                    {decision.reason}
                  </Typography.Text>
                  <div className="sv-item-actions">
                    <Button
                      size="small"
                      theme="solid"
                      type="primary"
                      disabled={action.busy}
                      onClick={() => void handleDecision(decision.id, "accept")}
                    >
                      {t("批准执行")}
                    </Button>
                    <Button
                      size="small"
                      disabled={action.busy}
                      onClick={() =>
                        void handleDecision(decision.id, "dismiss")
                      }
                    >
                      {t("忽略")}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="sv-empty">{t("暂无待处理的自主评估候选建议。")}</p>
          )}
        </section>

        {runningSubagents.length ? (
          <section className="sv-section">
            <div className="sv-section-head">
              <span>{t("子代理")}</span>
            </div>
            <ul className="sv-list">
              {runningSubagents.map((run) => (
                <li key={run.runId} className="sv-item">
                  <div className="sv-item-head">
                    <strong className="sv-item-title">{run.profileName}</strong>
                    <Tag size="small" type="light" color="blue">
                      {t(SUBAGENT_STATUS[run.status ?? ""] ?? run.status ?? "")}
                    </Tag>
                  </div>
                  <Typography.Text type="tertiary" size="small">
                    {run.task}
                  </Typography.Text>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {upcoming.length ? (
          <section className="sv-section">
            <div className="sv-section-head">
              <span>{t("即将运行")}</span>
            </div>
            <ul className="sv-list">
              {upcoming.map((schedule) => (
                <li key={schedule.id} className="sv-item">
                  <div className="sv-item-head">
                    <strong className="sv-item-title">
                      {schedule.title || schedule.goal || schedule.id}
                    </strong>
                    {schedule.nextRunAt ? (
                      <span className="sv-item-meta">
                        {formatTimestamp(schedule.nextRunAt)}
                      </span>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </aside>
  );

  return (
    <SemiSurface
      bodyProps={bodyProps}
      className="settings-root supervisor-root"
    >
      <div ref={rootRef} className="sv-layout">
        <div className="sv-main">
          <header className="sv-header">
            <div className="sv-header-text">
              <Typography.Title
                heading={4}
                component="h2"
                style={{ margin: 0 }}
              >
                {t("主管")}
              </Typography.Title>
              <Typography.Text type="tertiary" size="small">
                {t(
                  "常驻的自主助理：随时对话、委派工单、跟踪执行，并把需要你的决定带回这里。"
                )}
              </Typography.Text>
            </div>
            <Space wrap>
              <Tag
                size="small"
                type="light"
                color={attention.length ? "amber" : "green"}
              >
                {attention.length
                  ? t("待你处理 {count}", { count: attention.length })
                  : t("一切正常")}
              </Tag>
              {isNarrow ? (
                <Button
                  size="small"
                  icon={<IconInbox />}
                  onClick={() => setRailOpen(true)}
                >
                  {t("运行面板")}
                </Button>
              ) : null}
            </Space>
          </header>

          {action.message || action.error ? (
            <div className="sv-feedback">
              <Feedback message={action.message} error={action.error} />
            </div>
          ) : null}

          <div className="sv-chat">
            <SupervisorChat client={client} compact={false} />
          </div>
        </div>

        {isNarrow ? (
          railOpen ? (
            <div
              className="sv-rail-backdrop"
              onPointerDown={(event) => {
                if (event.target === event.currentTarget) setRailOpen(false);
              }}
            >
              {rail}
            </div>
          ) : null
        ) : (
          rail
        )}
      </div>
    </SemiSurface>
  );
}

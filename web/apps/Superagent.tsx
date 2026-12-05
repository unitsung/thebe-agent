import React, { useMemo, useRef, useState } from "react";
import {
  Button,
  Empty,
  IconBolt,
  IconRefresh,
  IconSend,
  Tag,
  TextArea,
  Typography,
} from "../semi/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import { formatTimestamp } from "../settings/model.ts";
import {
  Feedback,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "../settings/ui.tsx";
import {
  isActiveStage,
  STAGE_META,
  ticketStage,
  ticketSummary,
  ticketTitle,
  type TicketRecord,
} from "../lib/ticket-stage.ts";
import type { AgentClient } from "../lib/agent-client.ts";

interface SubagentRun {
  runId: string;
  status?: string;
  profileName: string;
  task: string;
  parentSessionId?: string;
  turns?: number;
  maxTurns?: number;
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

function ticketReport(item: TicketRecord): string {
  return (
    item?.receipt?.finalReport ||
    item?.receipt?.report?.summary ||
    item?.receipt?.report?.reason ||
    item?.receipt?.report?.blocker ||
    item?.assignment?.report?.summary ||
    ""
  );
}

function TicketRow({
  item,
  onOpenTicket,
  alert = false,
}: {
  item: TicketRecord;
  onOpenTicket: (id: string) => void;
  alert?: boolean;
}): React.JSX.Element {
  const { t } = useI18n();
  const ticket = item.ticket ?? {};
  const stage = ticketStage(item);
  const meta = STAGE_META[stage] ?? { label: stage, color: "grey" as const };
  const summary = ticketSummary(item);
  const iteration = item.execution?.iteration;
  const maxIterations = item.execution?.maxIterations;
  const updatedAt = item.execution?.updatedAt ?? ticket.createdAt;

  return (
    <li className="st-item">
      <div className="st-item-main">
        <div className="st-item-title">
          <strong>{ticketTitle(item)}</strong>
          <Tag color={meta.color} type="light" size="small">
            {t(meta.label)}
          </Tag>
          {iteration !== undefined && maxIterations ? (
            <Typography.Text type="tertiary" size="small">
              {t("{current} / {total} 轮", {
                current: iteration,
                total: maxIterations,
              })}
            </Typography.Text>
          ) : null}
        </div>
        {summary ? (
          <Typography.Text type="tertiary" size="small" component="p">
            {summary}
          </Typography.Text>
        ) : null}
        <div className={`sa-meta${alert ? " is-alert" : ""}`}>
          <span>
            {t("执行器")} ·{" "}
            {item.assignment
              ? t("已启动 {count} 次执行", {
                  count: item.assignment.agentRuns ?? 0,
                })
              : t("等待执行器")}
          </span>
          {updatedAt ? <span>{formatTimestamp(updatedAt)}</span> : null}
        </div>
      </div>
      <div className="st-item-actions">
        <Button
          size="small"
          disabled={!ticket.id}
          onClick={() => onOpenTicket(ticket.id)}
        >
          {t("打开工单")}
        </Button>
      </div>
    </li>
  );
}

export function Superagent({
  client,
  bodyProps,
  onOpenTicket,
  onOpenSession,
  onOpenApp,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
  onOpenTicket: (id: string) => void;
  onOpenSession: (id?: string) => void;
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
  const action = useAction();
  const [goal, setGoal] = useState("");
  const draft = useRef<{ task: string; idempotencyKey: string } | null>(null);

  const { working, attention, reports, reportCount } = useMemo(() => {
    const items = tickets.data?.tickets ?? [];
    const active = items.filter((item) => isActiveStage(ticketStage(item)));
    const needsPerson = active.filter(
      (item) =>
        ticketStage(item) === "attention" || Boolean(item.receipt?.attention)
    );
    const reportItems = items
      .filter((item) => !isActiveStage(ticketStage(item)) && ticketReport(item))
      .sort((a, b) =>
        (b.receipt?.updatedAt ?? b.execution?.updatedAt ?? "").localeCompare(
          a.receipt?.updatedAt ?? a.execution?.updatedAt ?? ""
        )
      );
    return {
      working: active.filter((item) => !needsPerson.includes(item)),
      attention: needsPerson,
      reports: reportItems.slice(0, 4),
      reportCount: reportItems.length,
    };
  }, [tickets.data]);

  const running = (subagents.data?.subagents ?? [])
    .filter((run) => run.status === "queued" || run.status === "running")
    .slice(0, 4);
  const upcoming = (schedules.data?.schedules ?? [])
    .filter((schedule) => schedule.enabled !== false && schedule.nextRunAt)
    .sort((a, b) => (a.nextRunAt ?? "").localeCompare(b.nextRunAt ?? ""))
    .slice(0, 3);

  async function handoff() {
    const task = goal.trim();
    if (!task) {
      action.fail(t("请填写任务内容"));
      return;
    }
    if (draft.current?.task !== task) {
      const key = crypto.getRandomValues(new Uint32Array(4)).join("-");
      draft.current = { task, idempotencyKey: `web-${key}` };
    }
    const result = await action.run(
      () => client.createTicket(draft.current!),
      t("已交给超级代理")
    );
    if (result.ok) {
      draft.current = null;
      setGoal("");
      void tickets.reload();
    }
  }

  function refresh() {
    void tickets.reload();
    void subagents.reload();
    void schedules.reload();
  }

  return (
    <SemiSurface bodyProps={bodyProps} className="panel-scroll">
      <section className="sa-hero">
        <div className="sa-hero-main">
          <span className="sa-hero-icon" aria-hidden="true">
            <IconBolt size="inherit" />
          </span>
          <div>
            <Typography.Title heading={3} component="h2" style={{ margin: 0 }}>
              {t("超级代理")}
            </Typography.Title>
            <p className="sa-lede">
              {t(
                "交给超级代理一个目标，它会规划、委派执行器，并把结果汇报回来。"
              )}
            </p>
          </div>
        </div>
        <div className="sa-stats">
          <div className="sa-stat">
            <span className="sa-stat-value">{working.length}</span>
            <span className="sa-stat-label">{t("正在执行")}</span>
          </div>
          <div className={`sa-stat${attention.length ? " is-alert" : ""}`}>
            <span className="sa-stat-value">{attention.length}</span>
            <span className="sa-stat-label">{t("需要你")}</span>
          </div>
          <div className="sa-stat">
            <span className="sa-stat-value">{reportCount}</span>
            <span className="sa-stat-label">{t("报告")}</span>
          </div>
        </div>
        <form
          className="sa-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void handoff();
          }}
        >
          <TextArea
            value={goal}
            placeholder={t("例如：调研并整理一份家庭 NAS 影音库整理方案")}
            autosize={{ minRows: 2, maxRows: 4 }}
            maxLength={4000}
            onChange={(next) => setGoal(next)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                void handoff();
              }
            }}
          />
          <Button
            htmlType="submit"
            theme="solid"
            type="primary"
            icon={<IconSend />}
            loading={action.busy}
            disabled={!goal.trim()}
          >
            {t("交给超级代理")}
          </Button>
        </form>
        <Feedback message={action.message} error={action.error} />
      </section>

      {attention.length > 0 ? (
        <Section
          title={t("需要你")}
          hint={t("执行器遇到问题或需要决定时，会在这里等你。")}
        >
          <ul className="st-list">
            {attention.map((item) => (
              <TicketRow
                key={item.ticket?.id ?? item.id}
                item={item}
                alert
                onOpenTicket={onOpenTicket}
              />
            ))}
          </ul>
        </Section>
      ) : null}

      <Section
        title={t("正在执行")}
        hint={t("目标由执行器推进，每一步和报告都会写回工单。")}
        actions={
          <Button
            icon={<IconRefresh />}
            loading={tickets.status === "loading"}
            onClick={refresh}
          >
            {t("刷新")}
          </Button>
        }
      >
        <Loaded loader={tickets} label={t("工单列表")}>
          {() =>
            working.length > 0 ? (
              <ul className="st-list">
                {working.map((item) => (
                  <TicketRow
                    key={item.ticket?.id ?? item.id}
                    item={item}
                    onOpenTicket={onOpenTicket}
                  />
                ))}
              </ul>
            ) : (
              <Empty description={t("还没有进行中的工作。")} />
            )
          }
        </Loaded>
      </Section>

      <div className="sa-columns">
        <Section
          title={t("子代理")}
          hint={t("并行处理独立任务的执行单元。")}
          actions={
            <Button size="small" onClick={() => onOpenApp("subagents")}>
              {t("查看全部")}
            </Button>
          }
        >
          <Loaded loader={subagents} label={t("运行记录")}>
            {() =>
              running.length > 0 ? (
                <ul className="st-list">
                  {running.map((run) => (
                    <li key={run.runId} className="st-item">
                      <div className="st-item-main">
                        <div className="st-item-title">
                          <strong>{run.profileName}</strong>
                          <Tag color="blue" type="light" size="small">
                            {t(
                              SUBAGENT_STATUS[run.status ?? ""] ??
                                run.status ??
                                ""
                            )}
                          </Tag>
                        </div>
                        <Typography.Text
                          type="tertiary"
                          size="small"
                          component="p"
                        >
                          {run.task}
                        </Typography.Text>
                      </div>
                      <div className="st-item-actions">
                        <Button
                          size="small"
                          disabled={!run.parentSessionId}
                          onClick={() => onOpenSession(run.parentSessionId)}
                        >
                          {t("打开会话")}
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty description={t("没有运行中的子代理。")} />
              )
            }
          </Loaded>
        </Section>

        <Section
          title={t("定时任务")}
          hint={t("按计划自动交给超级代理的工作。")}
          actions={
            <Button size="small" onClick={() => onOpenApp("schedules")}>
              {t("查看全部")}
            </Button>
          }
        >
          <Loaded loader={schedules} label={t("定时任务")}>
            {() =>
              upcoming.length > 0 ? (
                <ul className="st-list">
                  {upcoming.map((schedule) => (
                    <li key={schedule.id} className="st-item">
                      <div className="st-item-main">
                        <div className="st-item-title">
                          <strong>{schedule.title || schedule.goal}</strong>
                        </div>
                        <Typography.Text
                          type="tertiary"
                          size="small"
                          component="p"
                        >
                          {t("下次运行")}：
                          {schedule.nextRunAt
                            ? formatTimestamp(schedule.nextRunAt)
                            : "—"}
                        </Typography.Text>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <Empty description={t("没有待运行的定时任务。")} />
              )
            }
          </Loaded>
        </Section>
      </div>

      <Section
        title={t("最近报告")}
        hint={t("每次执行结束都会留下结论和证据。")}
      >
        <Loaded loader={tickets} label={t("工单列表")}>
          {() =>
            reports.length > 0 ? (
              <ul className="st-list">
                {reports.map((item) => {
                  const stage = ticketStage(item);
                  const meta = STAGE_META[stage] ?? {
                    label: stage,
                    color: "grey" as const,
                  };
                  return (
                    <li
                      key={item.ticket?.id ?? item.id}
                      className="st-item sa-report"
                    >
                      <div className="st-item-main">
                        <div className="st-item-title">
                          <strong>{ticketTitle(item)}</strong>
                          <Tag color={meta.color} type="light" size="small">
                            {t(meta.label)}
                          </Tag>
                        </div>
                        <p className="worker-text">{ticketReport(item)}</p>
                      </div>
                      <div className="st-item-actions">
                        <Button
                          size="small"
                          disabled={!item.ticket?.id}
                          onClick={() => onOpenTicket(item.ticket.id)}
                        >
                          {t("打开工单")}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <Empty description={t("还没有报告。")} />
            )
          }
        </Loaded>
      </Section>
    </SemiSurface>
  );
}

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Collapse,
  Empty,
  IconBolt,
  IconPause,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSend,
  Input,
  Modal,
  Radio,
  RadioGroup,
  Select,
  Space,
  Switch,
  Tag,
  TextArea,
  Typography,
} from "../semi/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import { formatTimestamp } from "../settings/model.ts";
import {
  Feedback,
  Field,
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
import {
  decisionTitle,
  pendingDecisions,
  type DecisionView,
  type PolicyView,
} from "../lib/decision-inbox.ts";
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

interface SubagentProfile {
  name: string;
  description?: string;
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

const NAS_GOAL_TEMPLATES: Array<{
  label: string;
  title: string;
  goal: string;
  observe?: boolean;
}> = [
  {
    label: "容器健康巡检",
    title: "NAS 容器健康巡检",
    goal: "检查当前所有容器的运行状态、重启次数与最近报错日志，定位异常容器并汇总处理建议。",
    observe: true,
  },
  {
    label: "磁盘与下载排查",
    title: "磁盘与下载队列排查",
    goal: "排查存储空间、下载队列中的停滞或错误任务以及近期失败任务，输出可执行清理与修复方案。",
    observe: true,
  },
  {
    label: "生成 NAS 巡检 PPT",
    title: "生成 NAS 状态巡检 PPT",
    goal: "汇总当前 NAS 容器状态、存储健康与近期后台运行结果，调用已安装的 office / pptx / office-documents 技能或 DSH Office Kit 生成结构清晰的 .pptx 演示文稿到输出目录。",
  },
  {
    label: "汇总 24 小时告警",
    title: "24 小时运行告警汇总",
    goal: "梳理过去 24 小时内的失败任务、待审批事件与高风险审计记录，按优先级整理汇报。",
    observe: true,
  },
];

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
  busy,
  onOpenTicket,
  onControl,
  onNote,
  onViewLog,
  onReply,
  alert = false,
}: {
  item: TicketRecord;
  busy: boolean;
  onOpenTicket: (id: string) => void;
  onControl: (id: string, verb: string) => void;
  onNote: (item: TicketRecord) => void;
  onViewLog: (item: TicketRecord) => void;
  onReply: (
    ticketId: string,
    payload:
      | { permissionId: string; permissionDecision: "allow" | "deny" }
      | { placementId: string; placementDecision: "allow" | "deny" }
      | { attentionId: string; answer: string }
      | { attentionId: string; decision: "accept" | "reject"; answer?: string }
  ) => Promise<boolean>;
  alert?: boolean;
}): React.JSX.Element {
  const { t } = useI18n();
  const ticket = item.ticket ?? {};
  const ticketId = ticket.id as string;
  const stage = ticketStage(item);
  const meta = STAGE_META[stage] ?? { label: stage, color: "grey" as const };
  const summary = ticketSummary(item);
  const iteration = item.execution?.iteration;
  const maxIterations = item.execution?.maxIterations;
  const updatedAt = item.execution?.updatedAt ?? ticket.createdAt;
  const controls = new Set<string>(item.controls ?? []);
  const attention = item.receipt?.attention;
  const placement = item.receipt?.placementAttention;
  const pendingPerms: Array<{
    id: string;
    toolName?: string;
    argsSummary?: string;
  }> = item.execution?.pendingPermissions ?? [];

  const [answerText, setAnswerText] = useState("");

  return (
    <li className="st-item">
      <div className="st-item-main">
        <div className="st-item-title">
          <strong>{ticketTitle(item)}</strong>
          <Tag color={meta.color} type="light" size="small">
            {t(meta.label)}
          </Tag>
          {ticket.mandate?.observe ? (
            <Tag color="blue" type="light" size="small">
              {t("只读观察")}
            </Tag>
          ) : null}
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

        {attention && ticketId ? (
          <div className="st-subpanel" style={{ marginTop: 8 }}>
            <Typography.Text strong size="small">
              {attention.kind === "review"
                ? t("结果待验收：{text}", {
                    text: attention.question ?? attention.summary ?? "",
                  })
                : t("执行器提问：{text}", {
                    text: attention.question ?? "",
                  })}
            </Typography.Text>
            <div className="st-row">
              <Input
                size="small"
                value={answerText}
                placeholder={
                  attention.kind === "review"
                    ? t("驳回时填写修订意见（验收可直接点通过）")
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
          <div className="st-subpanel" style={{ marginTop: 8 }}>
            <Typography.Text strong size="small">
              {t("文件放置待确认：{path}", {
                path: placement.destination ?? placement.id,
              })}
            </Typography.Text>
            <div className="st-actions">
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
            </div>
          </div>
        ) : null}

        {pendingPerms.map((perm) => (
          <div key={perm.id} className="st-subpanel" style={{ marginTop: 8 }}>
            <Typography.Text strong size="small">
              {t("工具权限请求：{tool}", { tool: perm.toolName ?? perm.id })}
            </Typography.Text>
            {perm.argsSummary ? (
              <Typography.Text type="tertiary" size="small">
                {perm.argsSummary}
              </Typography.Text>
            ) : null}
            <div className="st-actions">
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
            </div>
          </div>
        ))}
      </div>
      <div className="st-item-actions">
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
            <Button size="small" disabled={busy} onClick={() => onNote(item)}>
              {t("批注")}
            </Button>
            <Button size="small" onClick={() => onViewLog(item)}>
              {t("实时日志")}
            </Button>
          </>
        ) : null}
        <Button
          size="small"
          disabled={!ticketId}
          onClick={() => onOpenTicket(ticketId)}
        >
          {t("打开工单")}
        </Button>
      </div>
    </li>
  );
}

function TicketLogModal({
  client,
  item,
  onClose,
}: {
  client: AgentClient;
  item: TicketRecord;
  onClose: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const ticketId = item.ticket?.id as string;
  const [events, setEvents] = useState<Array<Record<string, unknown>>>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    const ac = new AbortController();
    setEvents([]);
    setError("");
    void client
      .streamTicketLog(
        ticketId,
        0,
        (event) => {
          setEvents((prev) => [...prev.slice(-199), event]);
        },
        ac.signal
      )
      .catch((err) => {
        if (!ac.signal.aborted) {
          setError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => ac.abort();
  }, [client, ticketId]);

  return (
    <Modal
      visible
      title={t("工单实时日志：{title}", { title: ticketTitle(item) })}
      footer={<Button onClick={onClose}>{t("关闭")}</Button>}
      onCancel={onClose}
      width={680}
    >
      <div className="st-stack">
        {error ? <Feedback error={error} /> : null}
        {events.length === 0 ? (
          <Typography.Text type="tertiary" size="small">
            {t("等待执行事件…")}
          </Typography.Text>
        ) : (
          <pre className="st-block" style={{ maxHeight: 360 }}>
            {events.map((ev) => JSON.stringify(ev)).join("\n")}
          </pre>
        )}
      </div>
    </Modal>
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
  const profiles = useLoader<{ profiles?: SubagentProfile[] }>(() =>
    client.listSubagentProfiles()
  );
  const schedules = useLoader<{ schedules?: ScheduleRow[] }>(() =>
    client.listSchedules()
  );
  const policyLoader = useLoader<PolicyView>(() => client.getPolicy());
  const decisionsLoader = useLoader<{ decisions?: DecisionView[] }>(() =>
    client.listDecisions(30)
  );
  const action = useAction();

  const [goal, setGoal] = useState("");
  const [title, setTitle] = useState("");
  const [criteriaText, setCriteriaText] = useState("");
  const [maxIterations, setMaxIterations] = useState("8");
  const [observeOnly, setObserveOnly] = useState(false);
  const [allowAsk, setAllowAsk] = useState(true);
  const [reviewBeforeDone, setReviewBeforeDone] = useState(false);
  const [threadTarget, setThreadTarget] = useState("");

  const [noteTarget, setNoteTarget] = useState<TicketRecord | null>(null);
  const [noteText, setNoteText] = useState("");
  const [logTarget, setLogTarget] = useState<TicketRecord | null>(null);

  const [delegateOpen, setDelegateOpen] = useState(false);
  const [delegateProfile, setDelegateProfile] = useState("");
  const [delegateTask, setDelegateTask] = useState("");

  const draft = useRef<{ task: string; idempotencyKey: string } | null>(null);

  const { working, attention, reports, reportCount } = useMemo(() => {
    const items = tickets.data?.tickets ?? [];
    const active = items.filter((item) => isActiveStage(ticketStage(item)));
    const needsPerson = active.filter(
      (item) =>
        ticketStage(item) === "attention" ||
        Boolean(item.receipt?.attention) ||
        Boolean(item.receipt?.placementAttention) ||
        (item.execution?.pendingPermissions?.length ?? 0) > 0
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

  const candidates = useMemo(
    () => pendingDecisions(decisionsLoader.data?.decisions ?? []).slice(0, 5),
    [decisionsLoader.data]
  );
  const budgetLoader = useLoader(() => client.getBackgroundBudget(), [client]);
  const sourcesLoader = useLoader(() => client.getSourcesSettings(), [client]);
  const [subagentDetail, setSubagentDetail] = useState<{
    runId: string;
    loading: boolean;
    data?: Record<string, unknown>;
    error?: string;
  } | null>(null);
  const [reportReader, setReportReader] = useState<{
    title: string;
    summary: string;
    artifactId?: string;
    artifactText?: string;
    loadingArtifact?: boolean;
    exportBusy?: boolean;
  } | null>(null);
  const [expertLibOpen, setExpertLibOpen] = useState(false);
  const [expertSource, setExpertSource] = useState<"market" | "library">(
    "market"
  );
  const [expertScene, setExpertScene] = useState("");
  const [expertQuery, setExpertQuery] = useState("");
  const [expertLoading, setExpertLoading] = useState(false);
  const [expertList, setExpertList] = useState<{
    scenes: Array<{ id: string; label: string; count: number }>;
    items: Array<{
      id: string;
      slug: string;
      source: "market" | "library";
      label: string;
      description: string;
      scene: string;
      sceneLabel: string;
      installed: boolean;
    }>;
    degraded?: boolean;
    error?: string;
  }>({ scenes: [], items: [] });
  const [expertDetail, setExpertDetail] = useState<{
    loading: boolean;
    id?: string;
    data?: {
      id: string;
      slug: string;
      source: "market" | "library";
      label: string;
      description: string;
      sceneLabel: string;
      systemPrompt: string;
      installed: boolean;
      quickStarts: Array<{
        title: string;
        description: string;
        prompt: string;
      }>;
      taskExamples: string[];
    };
    error?: string;
  } | null>(null);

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
    const criteria = criteriaText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const parsedMax = Number(maxIterations);
    const threads = threadTarget
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const result = await action.run(
      () =>
        client.createTicket({
          ...draft.current!,
          ...(title.trim() ? { title: title.trim() } : {}),
          ...(criteria.length > 0 ? { criteria } : {}),
          ...(Number.isInteger(parsedMax) && parsedMax > 0
            ? { maxIterations: parsedMax }
            : {}),
          observe: observeOnly,
          allowAsk,
          reviewBeforeDone,
          ...(threads.length > 0 ? { threads } : {}),
        }),
      t("已交给超级代理")
    );
    if (result.ok) {
      draft.current = null;
      setGoal("");
      setTitle("");
      setCriteriaText("");
      setThreadTarget("");
      void tickets.reload();
    }
  }

  async function controlTicket(id: string, verb: string) {
    const res = await action.run(
      () => client.controlTicket(id, verb),
      t("工单状态已更新")
    );
    if (res.ok) void tickets.reload();
  }

  async function replyTicket(
    ticketId: string,
    payload:
      | { permissionId: string; permissionDecision: "allow" | "deny" }
      | { placementId: string; placementDecision: "allow" | "deny" }
      | { attentionId: string; answer: string }
      | { attentionId: string; decision: "accept" | "reject"; answer?: string }
  ): Promise<boolean> {
    const res = await action.run(
      () => client.replyTicket(ticketId, payload),
      t("已提交回应")
    );
    if (res.ok) void tickets.reload();
    return res.ok;
  }

  async function saveNote() {
    if (!noteTarget?.ticket?.id || !noteText.trim()) return;
    const res = await action.run(
      () => client.noteTicket(noteTarget.ticket.id, noteText.trim()),
      t("已追加执行批注")
    );
    if (res.ok) {
      setNoteTarget(null);
      setNoteText("");
      void tickets.reload();
    }
  }

  async function changeAcceptMode(mode: string) {
    const res = await action.run(
      () => client.setPolicy({ acceptMode: mode }),
      t("自主接管模式已切换")
    );
    if (res.ok && res.result) {
      policyLoader.setData(res.result as PolicyView);
    }
  }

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

  async function launchSubagent() {
    const profileName =
      delegateProfile || profiles.data?.profiles?.[0]?.name || "";
    if (!profileName || !delegateTask.trim()) {
      action.fail(t("请选择子代理配置并填写任务。"));
      return;
    }
    const res = await action.run(
      () =>
        client.startSubagent({
          parentSessionId: "thebe-main",
          profileName,
          task: delegateTask.trim(),
        }),
      t("已启动子代理执行")
    );
    if (res.ok) {
      setDelegateTask("");
      setDelegateOpen(false);
      void subagents.reload();
    }
  }

  function refresh() {
    void tickets.reload();
    void subagents.reload();
    void schedules.reload();
    void policyLoader.reload();
    void decisionsLoader.reload();
    void budgetLoader.reload();
    void sourcesLoader.reload();
  }

  async function openSubagentDetail(runId: string) {
    setSubagentDetail({ runId, loading: true });
    try {
      const data = (await client.getSubagent(runId)) as Record<string, unknown>;
      setSubagentDetail({ runId, loading: false, data });
    } catch (err) {
      setSubagentDetail({
        runId,
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function openReportReader(item: TicketRecord) {
    const tTitle = ticketTitle(item);
    const summary = ticketReport(item) || "";
    const artifactId = item.ticket?.reportArtifactId;
    setReportReader({
      title: tTitle,
      summary,
      artifactId,
      loadingArtifact: Boolean(artifactId),
    });
    if (artifactId) {
      try {
        const res = (await client.getArtifactContent(artifactId)) as {
          content?: string;
          text?: string;
        };
        const text = res?.content ?? res?.text ?? "";
        setReportReader((prev) =>
          prev ? { ...prev, artifactText: text, loadingArtifact: false } : prev
        );
      } catch {
        setReportReader((prev) =>
          prev ? { ...prev, loadingArtifact: false } : prev
        );
      }
    }
  }

  async function loadExpertLibrary(
    nextSource = expertSource,
    nextScene = expertScene,
    nextQuery = expertQuery
  ) {
    setExpertLoading(true);
    try {
      const res = (await client.listExpertLibrary({
        source: nextSource,
        scene: nextScene || undefined,
        q: nextQuery || undefined,
      })) as typeof expertList;
      setExpertList({
        scenes: res.scenes ?? [],
        items: res.items ?? [],
        degraded: res.degraded,
        error: res.error,
      });
    } catch (err) {
      setExpertList({
        scenes: [],
        items: [],
        degraded: true,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setExpertLoading(false);
    }
  }

  async function inspectExpert(item: {
    id: string;
    source: "market" | "library";
  }) {
    setExpertDetail({ loading: true, id: item.id });
    try {
      const res = (await client.getExpertLibraryDetail({
        source: item.source,
        id: item.id,
      })) as { expert?: NonNullable<typeof expertDetail>["data"] };
      setExpertDetail({ loading: false, id: item.id, data: res.expert });
    } catch (err) {
      setExpertDetail({
        loading: false,
        id: item.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function installExpert(item: {
    id: string;
    source: "market" | "library";
  }) {
    const res = await action.run(
      () =>
        client.installExpertFromLibrary({
          source: item.source,
          id: item.id,
        }),
      t("已安装专家角色到本地专家库")
    );
    if (res.ok) {
      void profiles.reload();
      void loadExpertLibrary();
      setExpertDetail((prev) =>
        prev?.data ? { ...prev, data: { ...prev.data, installed: true } } : prev
      );
    }
  }

  async function exportReportToPpt() {
    if (!reportReader) return;
    setReportReader((prev) => (prev ? { ...prev, exportBusy: true } : prev));
    const sourceText =
      reportReader.artifactText || reportReader.summary || reportReader.title;
    const res = await action.run(
      () =>
        client.createTicket({
          title: `${t("导出 PPT")}: ${reportReader.title}`,
          task: `请使用已安装的 office / pptx / office-documents 技能（或 DSH Office Kit）将以下报告整理为结构清晰的 .pptx 演示文稿，并保存到 outputs/ 目录，完成后在输出中附上文件路径：\n\n${sourceText.slice(0, 3500)}`,
        }),
      t("已委派超级代理生成 .pptx 汇报文件")
    );
    setReportReader((prev) => (prev ? { ...prev, exportBusy: false } : prev));
    if (res.ok) {
      setReportReader(null);
      void tickets.reload();
    }
  }

  const profileOptions = (profiles.data?.profiles ?? []).map((p) => ({
    value: p.name,
    label: p.description ? `${p.name} — ${p.description}` : p.name,
  }));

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
            <Space style={{ marginTop: 6 }} wrap>
              {budgetLoader.status === "ready" && budgetLoader.data ? (
                <Tag
                  color={budgetLoader.data.paused ? "red" : "blue"}
                  type="light"
                  size="small"
                >
                  {t("后台预算")}：
                  {Math.round(budgetLoader.data.usage.percentUsed ?? 0)}%
                </Tag>
              ) : null}
              {sourcesLoader.status === "ready" && sourcesLoader.data ? (
                <Tag color="green" type="light" size="small">
                  {t("监控源")}：
                  {[
                    sourcesLoader.data.sources.containerHealth
                      ? "container-health"
                      : null,
                    sourcesLoader.data.sources.downloadCompleted
                      ? "download-completed"
                      : null,
                  ]
                    .filter(Boolean)
                    .join(", ") || t("未启用")}
                </Tag>
              ) : null}
            </Space>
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

        <Space wrap style={{ marginBottom: 8 }}>
          {NAS_GOAL_TEMPLATES.map((tpl) => (
            <Button
              key={tpl.label}
              size="small"
              onClick={() => {
                setTitle(t(tpl.title));
                setGoal(t(tpl.goal));
                setObserveOnly(Boolean(tpl.observe));
              }}
            >
              {t(tpl.label)}
            </Button>
          ))}
        </Space>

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

        <Collapse style={{ marginTop: 8 }}>
          <Collapse.Panel
            itemKey="mandate"
            header={t("高级委派选项（Mandate）")}
          >
            <div className="st-form">
              <div className="st-form-row">
                <Field label={t("工单标题（可选）")}>
                  <Input
                    value={title}
                    placeholder={t("留空则自动归纳")}
                    onChange={setTitle}
                  />
                </Field>
                <Field label={t("最大迭代轮数")}>
                  <Input
                    value={maxIterations}
                    inputMode="numeric"
                    onChange={setMaxIterations}
                  />
                </Field>
              </div>
              <Field label={t("验收标准（每行一条，可选）")}>
                <TextArea
                  autosize={{ minRows: 2, maxRows: 4 }}
                  value={criteriaText}
                  placeholder={t("例如：列出所有异常容器及原因")}
                  onChange={setCriteriaText}
                />
              </Field>
              <Field label={t("关联资源线程（逗号分隔，可选）")}>
                <Input
                  value={threadTarget}
                  placeholder="resource:container:emby"
                  onChange={setThreadTarget}
                />
              </Field>
              <Space wrap>
                <label className="st-item-title">
                  <Switch checked={observeOnly} onChange={setObserveOnly} />
                  <Typography.Text size="small">
                    {t("只读观察（不修改系统）")}
                  </Typography.Text>
                </label>
                <label className="st-item-title">
                  <Switch checked={allowAsk} onChange={setAllowAsk} />
                  <Typography.Text size="small">
                    {t("允许中途向我提问")}
                  </Typography.Text>
                </label>
                <label className="st-item-title">
                  <Switch
                    checked={reviewBeforeDone}
                    onChange={setReviewBeforeDone}
                  />
                  <Typography.Text size="small">
                    {t("完成后需人工验收")}
                  </Typography.Text>
                </label>
              </Space>
            </div>
          </Collapse.Panel>
        </Collapse>
        <Feedback message={action.message} error={action.error} />
      </section>

      <Section
        title={t("自主接管策略与候选建议")}
        hint={t("Eval 后台评估策略快速切换与待决建议处理。")}
        actions={
          <Space>
            {policyLoader.data ? (
              <RadioGroup
                type="button"
                size="small"
                value={policyLoader.data.acceptMode}
                disabled={action.busy}
                onChange={(e) => void changeAcceptMode(String(e.target.value))}
              >
                <Radio value="off">{t("关闭")}</Radio>
                <Radio value="observe">{t("仅观察")}</Radio>
                <Radio value="auto">{t("自动接管")}</Radio>
              </RadioGroup>
            ) : null}
            <Button size="small" onClick={() => onOpenApp("inbox")}>
              {t("打开收件箱")}
            </Button>
          </Space>
        }
      >
        {candidates.length > 0 ? (
          <ul className="st-list">
            {candidates.map((decision) => (
              <li key={decision.id} className="st-item">
                <div className="st-item-main">
                  <div className="st-item-title">
                    <strong>{decisionTitle(decision)}</strong>
                    <Tag color="amber" type="light" size="small">
                      {t("候选建议")}
                    </Tag>
                  </div>
                  <Typography.Text type="tertiary" size="small">
                    {decision.reason}
                  </Typography.Text>
                </div>
                <div className="st-item-actions">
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
                    onClick={() => void handleDecision(decision.id, "dismiss")}
                  >
                    {t("忽略")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Typography.Text type="tertiary" size="small">
            {t("暂无待处理的自主评估候选建议。")}
          </Typography.Text>
        )}
      </Section>

      {attention.length > 0 ? (
        <Section
          title={t("需要你")}
          hint={t("执行器遇到问题、审批或需要决定时，会在这里等你。")}
        >
          <ul className="st-list">
            {attention.map((item) => (
              <TicketRow
                key={item.ticket?.id ?? item.id}
                item={item}
                busy={action.busy}
                alert
                onOpenTicket={onOpenTicket}
                onControl={(id, verb) => void controlTicket(id, verb)}
                onNote={(it) => {
                  setNoteTarget(it);
                  setNoteText("");
                }}
                onViewLog={setLogTarget}
                onReply={replyTicket}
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
                    busy={action.busy}
                    onOpenTicket={onOpenTicket}
                    onControl={(id, verb) => void controlTicket(id, verb)}
                    onNote={(it) => {
                      setNoteTarget(it);
                      setNoteText("");
                    }}
                    onViewLog={setLogTarget}
                    onReply={replyTicket}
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
            <Space>
              <Button
                size="small"
                icon={<IconPlus />}
                onClick={() => {
                  setDelegateProfile(profiles.data?.profiles?.[0]?.name ?? "");
                  setDelegateTask("");
                  setDelegateOpen(true);
                }}
              >
                {t("委派")}
              </Button>
              <Button
                size="small"
                onClick={() => {
                  setExpertLibOpen(true);
                  void loadExpertLibrary();
                }}
              >
                {t("Octop 专家库")}
              </Button>
              <Button size="small" onClick={() => onOpenApp("subagents")}>
                {t("查看全部")}
              </Button>
            </Space>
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
                        <Space>
                          <Button
                            size="small"
                            onClick={() => void openSubagentDetail(run.runId)}
                          >
                            {t("详情")}
                          </Button>
                          <Button
                            size="small"
                            disabled={!run.parentSessionId}
                            onClick={() => onOpenSession(run.parentSessionId)}
                          >
                            {t("打开会话")}
                          </Button>
                        </Space>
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
                        <Space>
                          <Button
                            size="small"
                            onClick={() => void openReportReader(item)}
                          >
                            {t("阅读报告 / 导出 PPT")}
                          </Button>
                          <Button
                            size="small"
                            disabled={!item.ticket?.id}
                            onClick={() => onOpenTicket(item.ticket.id)}
                          >
                            {t("打开工单")}
                          </Button>
                        </Space>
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

      <Modal
        visible={Boolean(noteTarget)}
        title={t("向工单追加批注：{title}", {
          title: noteTarget ? ticketTitle(noteTarget) : "",
        })}
        okText={t("发送批注")}
        cancelText={t("取消")}
        confirmLoading={action.busy}
        onCancel={() => setNoteTarget(null)}
        onOk={() => void saveNote()}
      >
        <Field label={t("批注内容")} required>
          <TextArea
            autosize={{ minRows: 3, maxRows: 6 }}
            value={noteText}
            placeholder={t("补充说明会在下一轮检查点注入执行器…")}
            onChange={setNoteText}
          />
        </Field>
      </Modal>

      <Modal
        visible={delegateOpen}
        title={t("启动子代理")}
        okText={t("启动")}
        cancelText={t("取消")}
        confirmLoading={action.busy}
        onCancel={() => setDelegateOpen(false)}
        onOk={() => void launchSubagent()}
      >
        <div className="st-form">
          <Field label={t("子代理配置")} required>
            <Select
              style={{ width: "100%" }}
              value={delegateProfile}
              optionList={profileOptions}
              onChange={(v) => setDelegateProfile(String(v))}
            />
          </Field>
          <Field label={t("任务指令")} required>
            <TextArea
              autosize={{ minRows: 3, maxRows: 6 }}
              value={delegateTask}
              placeholder={t("描述需要子代理独立完成的任务…")}
              onChange={setDelegateTask}
            />
          </Field>
        </div>
      </Modal>

      {logTarget ? (
        <TicketLogModal
          client={client}
          item={logTarget}
          onClose={() => setLogTarget(null)}
        />
      ) : null}

      <Modal
        visible={Boolean(subagentDetail)}
        title={t("子代理运行详情")}
        footer={
          <Button onClick={() => setSubagentDetail(null)}>{t("关闭")}</Button>
        }
        onCancel={() => setSubagentDetail(null)}
      >
        {subagentDetail?.loading ? (
          <Typography.Text type="tertiary">{t("加载中…")}</Typography.Text>
        ) : subagentDetail?.error ? (
          <Typography.Text type="danger">
            {subagentDetail.error}
          </Typography.Text>
        ) : subagentDetail?.data ? (
          <div className="st-form">
            <Typography.Text strong>
              ID: {String(subagentDetail.data.runId ?? subagentDetail.runId)}
            </Typography.Text>
            <Typography.Text type="secondary">
              {t("状态")}：{String(subagentDetail.data.status ?? "—")} ·{" "}
              {t("配置")}：{String(subagentDetail.data.profileName ?? "—")}
            </Typography.Text>
            <pre
              style={{
                whiteSpace: "pre-wrap",
                fontSize: 12,
                maxHeight: 320,
                overflow: "auto",
              }}
            >
              {JSON.stringify(subagentDetail.data, null, 2)}
            </pre>
          </div>
        ) : null}
      </Modal>

      <Modal
        visible={Boolean(reportReader)}
        title={reportReader?.title ?? t("报告阅读器")}
        width={680}
        footer={
          <Space>
            <Button
              theme="solid"
              type="primary"
              loading={reportReader?.exportBusy}
              onClick={() => void exportReportToPpt()}
            >
              {t("委托助手用 Office 技能生成 PPT (.pptx)")}
            </Button>
            <Button onClick={() => setReportReader(null)}>{t("关闭")}</Button>
          </Space>
        }
        onCancel={() => setReportReader(null)}
      >
        {reportReader ? (
          <div className="st-form">
            {reportReader.loadingArtifact ? (
              <Typography.Text type="tertiary">
                {t("正在读取完整报告产物…")}
              </Typography.Text>
            ) : null}
            <pre
              style={{
                whiteSpace: "pre-wrap",
                fontSize: 13,
                lineHeight: 1.6,
                maxHeight: 400,
                overflow: "auto",
                margin: 0,
              }}
            >
              {reportReader.artifactText ||
                reportReader.summary ||
                t("暂无详细正文。")}
            </pre>
          </div>
        ) : null}
      </Modal>

      <Modal
        visible={expertLibOpen}
        title={t("Octop 专家库与市场")}
        width={820}
        footer={
          <Button onClick={() => setExpertLibOpen(false)}>{t("关闭")}</Button>
        }
        onCancel={() => setExpertLibOpen(false)}
      >
        <div className="st-form">
          <Space wrap style={{ marginBottom: 8 }}>
            <RadioGroup
              type="button"
              value={expertSource}
              onChange={(e) => {
                const next = e.target.value as "market" | "library";
                setExpertSource(next);
                setExpertScene("");
                setExpertDetail(null);
                void loadExpertLibrary(next, "", expertQuery);
              }}
            >
              <Radio value="market">{t("Octop 精选专家 (79)")}</Radio>
              <Radio value="library">{t("Octop 职能专家库 (272)")}</Radio>
            </RadioGroup>
            <Select
              style={{ width: 170 }}
              placeholder={t("全部场景")}
              value={expertScene || "__all__"}
              optionList={[
                { value: "__all__", label: t("全部场景") },
                ...expertList.scenes.map((s) => ({
                  value: s.id,
                  label: `${s.label} (${s.count})`,
                })),
              ]}
              onChange={(v) => {
                const next = v === "__all__" ? "" : String(v);
                setExpertScene(next);
                void loadExpertLibrary(expertSource, next, expertQuery);
              }}
            />
            <Input
              style={{ width: 200 }}
              placeholder={t("搜索专家名称或领域…")}
              value={expertQuery}
              onChange={setExpertQuery}
              onEnterPress={() => void loadExpertLibrary()}
            />
            <Button
              loading={expertLoading}
              onClick={() => void loadExpertLibrary()}
            >
              {t("搜索")}
            </Button>
          </Space>

          {expertList.degraded ? (
            <Typography.Text type="warning" size="small">
              {t("在线专家库暂时不可达")}：{expertList.error}
            </Typography.Text>
          ) : null}

          {expertDetail?.data ? (
            <div
              style={{
                border: "1px solid var(--semi-color-border)",
                borderRadius: 8,
                padding: 12,
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 8,
                }}
              >
                <Space>
                  <Typography.Title heading={6} style={{ margin: 0 }}>
                    {expertDetail.data.label}
                  </Typography.Title>
                  <Tag size="small" color="blue">
                    {expertDetail.data.sceneLabel}
                  </Tag>
                </Space>
                <Space>
                  <Button
                    size="small"
                    type="primary"
                    disabled={expertDetail.data.installed || action.busy}
                    onClick={() =>
                      void installExpert({
                        id: expertDetail.data!.id,
                        source: expertDetail.data!.source,
                      })
                    }
                  >
                    {expertDetail.data.installed
                      ? t("已安装")
                      : t("安装到专家库")}
                  </Button>
                  <Button size="small" onClick={() => setExpertDetail(null)}>
                    {t("返回列表")}
                  </Button>
                </Space>
              </div>
              <Typography.Text type="secondary" size="small" component="p">
                {expertDetail.data.description}
              </Typography.Text>
              {expertDetail.data.quickStarts.length > 0 ? (
                <div style={{ marginTop: 8 }}>
                  <Typography.Text strong size="small">
                    {t("快速发起场景")}：
                  </Typography.Text>
                  <Space wrap style={{ marginTop: 4 }}>
                    {expertDetail.data.quickStarts
                      .slice(0, 4)
                      .map((qs, idx) => (
                        <Button
                          key={idx}
                          size="small"
                          onClick={() => {
                            setTitle(qs.title);
                            setGoal(qs.prompt);
                            setExpertLibOpen(false);
                          }}
                        >
                          {qs.title}
                        </Button>
                      ))}
                  </Space>
                </div>
              ) : null}
              <pre
                style={{
                  whiteSpace: "pre-wrap",
                  fontSize: 12,
                  maxHeight: 240,
                  overflow: "auto",
                  marginTop: 10,
                }}
              >
                {expertDetail.data.systemPrompt}
              </pre>
            </div>
          ) : (
            <div style={{ maxHeight: 380, overflow: "auto" }}>
              {expertList.items.length === 0 ? (
                <Empty
                  description={
                    expertLoading ? t("加载中…") : t("没有匹配的专家角色。")
                  }
                />
              ) : (
                <ul className="st-list">
                  {expertList.items.slice(0, 40).map((item) => (
                    <li key={`${item.source}:${item.id}`} className="st-item">
                      <div className="st-item-main">
                        <div className="st-item-title">
                          <strong>{item.label}</strong>
                          <Tag size="small" color="blue" type="light">
                            {item.sceneLabel}
                          </Tag>
                          {item.installed ? (
                            <Tag size="small" color="green" type="light">
                              {t("已安装")}
                            </Tag>
                          ) : null}
                        </div>
                        <Typography.Text type="tertiary" size="small">
                          {item.description || item.slug}
                        </Typography.Text>
                      </div>
                      <div className="st-item-actions">
                        <Space>
                          <Button
                            size="small"
                            onClick={() =>
                              void inspectExpert({
                                id: item.id,
                                source: item.source,
                              })
                            }
                          >
                            {t("查看提示词")}
                          </Button>
                          <Button
                            size="small"
                            type={item.installed ? "tertiary" : "primary"}
                            disabled={item.installed || action.busy}
                            onClick={() =>
                              void installExpert({
                                id: item.id,
                                source: item.source,
                              })
                            }
                          >
                            {item.installed ? t("已安装") : t("安装")}
                          </Button>
                        </Space>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </Modal>
    </SemiSurface>
  );
}

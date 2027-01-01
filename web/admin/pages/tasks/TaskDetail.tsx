import { Artifact } from "./Artifact.tsx";
import { useEffect, useRef, useState } from "react";
import {
  Banner,
  Badge,
  Button,
  Modal,
  SideSheet,
  Spin,
  Tag,
  TextArea,
  Typography,
} from "@douyinfe/semi-ui-19";
import { PageAction } from "../../shell/PageActions.tsx";
import {
  IconRefresh,
  IconComment,
  IconLink,
  IconInbox,
} from "@douyinfe/semi-icons";
import { AdminApiError } from "../../shared/api.ts";
import { when } from "../../shared/types.ts";
import {
  chatId,
  linkedTicket,
  type Action,
  type Task,
  type Target,
} from "./catalog.ts";
import {
  performAction,
  readLog,
  readTask,
  StaleTask,
  type LogEntry,
} from "./actions.ts";
import { useTaskLabels, stageColor } from "./labels.ts";
import type { TaskProps } from "./Tasks.tsx";

type Props = TaskProps & {
  target: Target;
  close: () => void;
  reload: () => void;
  select: (target: Target) => void;
  tasks: Task[];
};
function errorKind(value: unknown) {
  if (value instanceof StaleTask) return "stale";
  if (value instanceof AdminApiError) {
    if (value.status === 401 || value.status === 403) return "denied";
    if (value.status === 409 || value.status === 404) return "stale";
    if (value.status === 400) return "invalid";
  }
  return "unknown";
}
export function TaskDetail({
  apiCall,
  paused,
  openChat,
  openPending,
  target,
  close,
  reload,
  select,
  tasks,
}: Props) {
  const { copy, kind, stage, action, t, language } = useTaskLabels();
  const [task, setTask] = useState<Task>();
  const [events, setEvents] = useState<LogEntry[] | null>();
  const [revision, bump] = useState(0);
  const [issue, setIssue] = useState<ReturnType<typeof errorKind>>();
  const [result, setResult] = useState<string>();
  const [confirmation, ask] = useState<Action>();
  const [text, change] = useState("");
  const [posting, setPosting] = useState(false);
  const lock = useRef(false);
  const refresh = () => bump((n) => n + 1);
  const failure = {
    stale: copy(
      "任务已更改或请求已过期。请刷新后重新核对。",
      "The task changed or expired. Refresh and review it again."
    ),
    denied: copy("没有执行此操作的权限。", "Access denied."),
    invalid: copy(
      "Core 拒绝了请求，请检查输入。",
      "Core rejected the request. Check your input."
    ),
    unknown: copy(
      "无法确认当前状态，请刷新核对。不要重复提交。",
      "Status unconfirmed. Refresh and check before submitting again."
    ),
  };
  useEffect(() => {
    if (confirmation || posting) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const current = await readTask(apiCall, target);
        if (!active) return;
        setTask(current);
        setIssue(undefined);
        const log = await readLog(apiCall, target).catch(() => null);
        if (!active) return;
        setEvents(log);
        if (
          ["running", "queued"].includes(current.stage) ||
          current.placement?.state === "dispatching"
        )
          timer = setTimeout(read, 4000);
      } catch (error) {
        if (active) setIssue(errorKind(error));
      }
    }
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [apiCall, target, revision, confirmation, posting]);
  async function submit() {
    if (!task || !confirmation || paused || issue || lock.current) return;
    lock.current = true;
    setPosting(true);
    try {
      const receipt = await performAction(apiCall, task, confirmation, text);
      setTask(receipt);
      setResult(
        action(confirmation) +
          " · " +
          copy("Core 已受理", "Accepted by Core") +
          " · " +
          stage(receipt.stage)
      );
      if (confirmation === "note" || confirmation === "answer") change("");
    } catch (error) {
      setResult(failure[errorKind(error)]);
      setIssue(errorKind(error));
    } finally {
      setPosting(false);
      lock.current = false;
      ask(undefined);
      reload();
    }
  }
  const at = (time?: string) => when(time, language);
  const linked = linkedTicket(task, tasks);
  const chat = chatId(task?.session) ?? chatId(linked?.session);
  const history = target.kind === "ticket" || target.kind === "worker";
  const inputLabel =
    task?.question?.kind === "answer"
      ? copy("答复", "Answer")
      : copy("指导内容", "Guidance");
  const placement = task?.placement;
  const detailLabels = task
    ? [
        [copy("发起方或来源", "Requester or source"), task.source],
        [copy("进度", "Progress"), task.counts],
        [copy("关联会话", "Session"), task.session],
        [copy("执行会话", "Executor session"), task.executor],
        [copy("已更新", "Updated"), at(task.at)],
        [copy("下次执行", "Next run"), task.next && at(task.next)],
        [copy("开始时间", "Started"), task.started && at(task.started)],
        [copy("结束时间", "Finished"), task.finished && at(task.finished)],
        [copy("验收条件", "Completion criteria"), task.criteria?.join("\n")],
        [copy("产物 ID", "Artifact ID"), task.artifact],
      ]
    : [];
  return (
    <SideSheet
      title={
        <div className="task-header">
          <span>{kind(target.kind) + " · " + t("Details")}</span>
          <PageAction
            icon={<IconRefresh />}
            label={t("Refresh")}
            disabled={posting}
            onClick={refresh}
          />
          {chat && (
            <PageAction
              disabled={posting}
              icon={<IconComment />}
              label={copy("打开会话", "Open chat")}
              onClick={() => openChat(chat)}
            />
          )}
          {linked && (
            <PageAction
              disabled={posting}
              icon={<IconLink />}
              label={copy("关联工单", "Related ticket")}
              onClick={() => select(linked)}
            />
          )}
          {!!task?.pending && (
            <PageAction
              disabled={posting}
              icon={
                <Badge count={task.pending}>
                  <IconInbox />
                </Badge>
              }
              label={copy("待审批", "Pending approvals") + " · " + task.pending}
              onClick={openPending}
            />
          )}
        </div>
      }
      visible
      width="min(580px,100vw)"
      closeOnEsc={!confirmation && !posting}
      maskClosable={!posting}
      onCancel={() => {
        if (!posting && !confirmation) close();
      }}
    >
      <div className="task-stack task-detail">
        {issue && (
          <Banner
            type="warning"
            description={failure[issue]}
            closeIcon={null}
          />
        )}
        {result && (
          <Banner
            type="info"
            description={result}
            onClose={() => setResult(undefined)}
          />
        )}
        {!task ? (
          !issue && <Spin />
        ) : (
          <>
            <div className="task-stack">
              <Typography.Title heading={5}>{task.title}</Typography.Title>
              <div className="row-actions">
                <Tag color={stageColor(task.stage)}>{stage(task.stage)}</Tag>
                <Typography.Text copyable>{task.id}</Typography.Text>
              </div>
              {task.summary && <div>{task.summary}</div>}
              {task.error && (
                <Typography.Text type="danger">{task.error}</Typography.Text>
              )}
            </div>
            <dl>
              {detailLabels
                .filter(([, value]) => value)
                .map(([key, value]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
            </dl>
            {task.artifact && (
              <Artifact
                apiCall={apiCall}
                id={task.artifact}
                key={task.artifact}
              />
            )}
            {task.report || task.evidence ? (
              <section>
                <strong>{copy("执行回执", "Execution receipt")}</strong>
                {task.report && <p>{task.report}</p>}
                {task.evidence && <p>{task.evidence}</p>}
              </section>
            ) : null}
            {placement && (
              <section>
                <strong>
                  {copy("文件放置", "File placement")} ·{" "}
                  {stage(placement.state)}
                </strong>
                <p>
                  {placement.source} → {placement.destination}
                </p>
              </section>
            )}
            {task.question && task.question.options.length > 0 && (
              <div className="row-actions">
                {task.question.options.map((value) => (
                  <Button
                    key={value}
                    disabled={posting}
                    onClick={() => change(value)}
                  >
                    {value}
                  </Button>
                ))}
              </div>
            )}
            {(task.actions.includes("answer") ||
              task.actions.includes("note")) && (
              <TextArea
                aria-label={inputLabel}
                placeholder={inputLabel}
                value={text}
                maxLength={4000}
                disabled={posting}
                onChange={change}
              />
            )}
            <div className="row-actions">
              {task.actions.map((verb) => (
                <Button
                  key={verb}
                  data-task-action={verb}
                  type={
                    ["stop", "cancel", "reject", "denyPlacement"].includes(verb)
                      ? "danger"
                      : "primary"
                  }
                  disabled={
                    paused ||
                    !!issue ||
                    posting ||
                    (["answer", "note"].includes(verb) && !text.trim())
                  }
                  onClick={() => ask(verb)}
                >
                  {action(verb)}
                </Button>
              ))}
            </div>
            {!!task.attempts?.length && (
              <section>
                <strong>{copy("执行记录", "Assignment history")}</strong>
                {task.attempts.map((attempt) => (
                  <div key={attempt.id} className="task-event">
                    <time>{at(attempt.at)}</time> · {stage(attempt.stage)}
                    {attempt.summary && <div>{attempt.summary}</div>}
                    {attempt.evidence && <div>{attempt.evidence}</div>}
                    {attempt.artifact && (
                      <Artifact
                        apiCall={apiCall}
                        id={attempt.artifact}
                        key={attempt.artifact}
                      />
                    )}
                  </div>
                ))}
              </section>
            )}
            {history && (
              <section>
                <strong>{copy("执行日志", "Execution log")}</strong>
                {events === undefined ? (
                  <Spin />
                ) : events === null ? (
                  <p>
                    {copy(
                      "日志暂不可用，请刷新重试。",
                      "Log unavailable. Refresh to retry."
                    )}
                  </p>
                ) : !events.length ? (
                  <p>{copy("暂无日志", "No log entries")}</p>
                ) : (
                  events.map((entry, index) => (
                    <div className="task-event" key={index}>
                      <time>{at(entry.at)}</time> · {stage(entry.type)}
                      {entry.detail && <div>{entry.detail}</div>}
                    </div>
                  ))
                )}
              </section>
            )}
          </>
        )}
      </div>
      {confirmation && task && (
        <Modal
          title={action(confirmation)}
          visible
          maskClosable={false}
          closeOnEsc={!posting}
          okText={action(confirmation)}
          okButtonProps={{ disabled: paused || !!issue }}
          cancelButtonProps={{ disabled: posting }}
          confirmLoading={posting}
          onOk={() => void submit()}
          onCancel={() => {
            if (!posting) ask(undefined);
          }}
        >
          <div className="task-stack task-detail">
            <strong>{task.title}</strong>
            <Typography.Text type="secondary">{task.id}</Typography.Text>
            {(confirmation === "note" || confirmation === "answer") && (
              <div>{text}</div>
            )}
            {task.question && <div>{task.question.text}</div>}
            {(confirmation === "accept" || confirmation === "reject") && (
              <div>{task.report || task.evidence}</div>
            )}
            {placement && (
              <div>
                {placement.source} → {placement.destination}
              </div>
            )}
            {(confirmation === "run" || confirmation === "retry") && (
              <div>
                {copy(
                  "将重新执行，可能产生费用或触发外部操作。",
                  "This can incur charges or trigger external actions."
                )}
              </div>
            )}
            {confirmation === "pause" &&
              ["schedule", "inspection"].includes(task.kind) && (
                <div>
                  {copy(
                    "暂停后续计划，正在执行的任务会继续运行。",
                    "Future runs pause. Work already in progress continues."
                  )}
                </div>
              )}
            {(confirmation === "cancel" || confirmation === "stop") && (
              <div>
                {copy(
                  "停止执行不会撤销已完成的操作。",
                  "Stopping does not undo completed actions."
                )}
              </div>
            )}
          </div>
        </Modal>
      )}
    </SideSheet>
  );
}

import { useEffect, useRef, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Empty,
  Input,
  Modal,
  Pagination,
  Select,
  Spin,
  Tag,
  TextArea,
  Typography,
} from "@douyinfe/semi-ui-19";
import { IconPlus, IconRefresh, IconSearch } from "@douyinfe/semi-icons";
import { when, type AdminApi } from "../../shared/types.ts";
import {
  feeds,
  loadTasks,
  type Kind,
  type Target,
  taskKey,
} from "./catalog.ts";
import { createTicket, ticketRequest } from "./actions.ts";
import { group, stageColor, useTaskLabels } from "./labels.ts";
import { TaskDetail } from "./TaskDetail.tsx";
import "./tasks.css";

export type TaskProps = {
  apiCall: AdminApi;
  paused: boolean;
  openPending: () => void;
  openChat: (id: string) => void;
  ticketId?: string;
};
const pageSize = 15;
const navigation = new WeakMap<
  AdminApi,
  {
    query: string;
    source: string;
    filter: string;
    page: number;
    draft: string;
    request?: ReturnType<typeof ticketRequest>;
  }
>();
export function Tasks(props: TaskProps) {
  const { apiCall, paused, ticketId } = props;
  const { copy, kind, stage, t, language } = useTaskLabels();
  const saved = navigation.get(apiCall);
  const [query, search] = useState(saved?.query ?? "");
  const [source, filterSource] = useState(saved?.source ?? "all");
  const [filter, setFilter] = useState(saved?.filter ?? "all");
  const [page, paginate] = useState(saved?.page ?? 1);
  const [result, setResult] = useState<Awaited<ReturnType<typeof loadTasks>>>();
  const [target, select] = useState<Target>();
  const [loading, setLoading] = useState(true);
  const [revision, refresh] = useState(0);
  const reload = () => refresh((n) => n + 1);
  const [creating, showCreate] = useState(false);
  const [draft, edit] = useState(saved?.draft ?? "");
  const [creatingError, setCreatingError] = useState(false);
  const [saving, setSaving] = useState(false);
  const request = useRef<ReturnType<typeof ticketRequest>>(saved?.request);
  const submitting = useRef(false);
  useEffect(() => {
    navigation.set(apiCall, {
      query,
      source,
      filter,
      page,
      draft,
      request: request.current,
    });
  }, [apiCall, query, source, filter, page, draft, saving]);
  useEffect(() => {
    if (ticketId) select({ kind: "ticket", id: ticketId });
  }, [ticketId]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    void loadTasks(apiCall).then((data) => {
      if (active) {
        setResult(data);
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [apiCall, revision]);
  async function create() {
    if (!draft.trim() || paused || submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setCreatingError(false);
    request.current = ticketRequest(draft, request.current);
    try {
      const task = await createTicket(apiCall, request.current);
      request.current = undefined;
      edit("");
      showCreate(false);
      select(task);
      reload();
    } catch {
      setCreatingError(true);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }
  const rows = (result?.tasks ?? []).filter(
    (task) =>
      (source === "all" || task.kind === source) &&
      [
        task.title,
        task.id,
        task.summary,
        task.source,
        task.session,
        task.executor,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase())
  );
  const filtered = rows.filter(
    (task) => filter === "all" || group(task.stage) === filter
  );
  const current = Math.min(
    page,
    Math.max(1, Math.ceil(filtered.length / pageSize))
  );
  const title = copy("任务中心", "Task center");
  const newTicket = copy("新建工单", "New ticket");
  const placeholder = copy(
    "搜索标题、来源或任务 ID",
    "Search by title, source or task ID"
  );
  return (
    <Card className="tasks-page">
      <div className="task-stack">
        <div className="tasks-filters">
          <Input
            prefix={<IconSearch />}
            showClear
            aria-label={placeholder}
            placeholder={placeholder}
            value={query}
            onChange={(value) => {
              search(value);
              paginate(1);
            }}
          />
          <Select
            aria-label={copy("任务类型", "Task type")}
            value={source}
            optionList={[
              { value: "all", label: copy("全部类型", "All types") },
              ...(Object.keys(feeds) as Kind[]).map((value) => ({
                value,
                label: kind(value),
              })),
            ]}
            onChange={(value) => {
              filterSource(String(value));
              paginate(1);
            }}
          />
          <div className="row-actions">
            <Button
              icon={<IconRefresh />}
              title={t("Refresh")}
              aria-label={t("Refresh")}
              loading={loading}
              onClick={reload}
            />
            <Button
              icon={<IconPlus />}
              theme="solid"
              disabled={paused}
              onClick={() => showCreate(true)}
            >
              {newTicket}
            </Button>
          </div>
        </div>
        <div className="row-actions">
          {Object.entries({
            all: copy("全部", "All"),
            active: copy("进行中", "Active"),
            attention: copy("需关注", "Needs attention"),
            done: copy("已结束", "Finished"),
          }).map(([key, label]) => (
            <Button
              key={key}
              theme={key === filter ? "light" : "borderless"}
              type={key === filter ? "primary" : "tertiary"}
              aria-pressed={key === filter}
              onClick={() => {
                setFilter(key);
                paginate(1);
              }}
            >
              {label} ·{" "}
              {key === "all"
                ? rows.length
                : rows.filter((row) => group(row.stage) === key).length}
            </Button>
          ))}
        </div>
        {result?.problems.map((problem) => (
          <Banner
            key={problem.kind}
            closeIcon={null}
            type="warning"
            description={
              kind(problem.kind) +
              " · " +
              (problem.reason === "denied"
                ? copy("没有访问权限", "Access denied")
                : problem.reason === "partial"
                  ? copy("仅显示部分记录", "Only some records are shown")
                  : copy(
                      "加载失败，请刷新重试",
                      "Unavailable. Refresh to retry."
                    ))
            }
          />
        ))}
        {!result ? (
          <Spin />
        ) : !filtered.length ? (
          <Empty
            description={
              result.problems.length
                ? copy(
                    "已加载的数据中没有匹配的任务",
                    "No matches in the loaded records"
                  )
                : copy("没有匹配的任务", "No matching tasks")
            }
          />
        ) : (
          <div className="tasks-list" aria-label={title} role="list">
            {filtered
              .slice((current - 1) * pageSize, current * pageSize)
              .map((task) => (
                <div role="listitem" key={taskKey(task)}>
                  <Button
                    data-task-key={taskKey(task)}
                    className="task-row"
                    theme="borderless"
                    type="tertiary"
                    aria-label={
                      t("Details") +
                      " · " +
                      kind(task.kind) +
                      " · " +
                      task.title
                    }
                    onClick={() => select(task)}
                  >
                    <span className="task-copy">
                      <Typography.Text type="tertiary" size="small">
                        {kind(task.kind)}
                        {task.kind !== "worker" &&
                          task.source &&
                          " · " + task.source}
                      </Typography.Text>
                      <strong>{task.title}</strong>
                      {(task.error || task.summary) && (
                        <span>{task.error || task.summary}</span>
                      )}
                    </span>
                    <span className="task-meta">
                      <Tag color={stageColor(task.stage)}>
                        {stage(task.stage)}
                      </Tag>
                      {task.counts && <span>{task.counts}</span>}
                      <time>{when(task.at, language)}</time>
                    </span>
                  </Button>
                </div>
              ))}
          </div>
        )}
        {filtered.length > pageSize && (
          <Pagination
            currentPage={current}
            pageSize={pageSize}
            total={filtered.length}
            onPageChange={paginate}
          />
        )}
      </div>
      {target && (
        <TaskDetail
          {...props}
          key={taskKey(target)}
          target={target}
          close={() => select(undefined)}
          reload={reload}
          select={select}
          tasks={result?.tasks ?? []}
        />
      )}
      <Modal
        visible={creating}
        title={newTicket}
        confirmLoading={saving}
        maskClosable={false}
        closeOnEsc={!saving}
        onCancel={() => {
          if (!saving) showCreate(false);
        }}
        okText={copy("确认创建并执行", "Create and run")}
        onOk={() => void create()}
        okButtonProps={{ disabled: paused || !draft.trim() }}
        cancelButtonProps={{ disabled: saving }}
      >
        <div className="task-stack">
          <Typography.Text>
            {copy(
              "Core 会启动后台执行，可能消耗模型额度。关闭页面不会停止任务。",
              "Core will start background work that may use model credits. Closing this page does not stop the task."
            )}
          </Typography.Text>
          <TextArea
            value={draft}
            maxLength={16000}
            disabled={saving}
            aria-label={copy("任务内容", "Task instructions")}
            onChange={edit}
          />
          {creatingError && (
            <Banner
              closeIcon={null}
              type="warning"
              description={copy(
                "创建结果未确认。请刷新列表核对，原内容重试会复用请求 ID。",
                "Creation unconfirmed. Check the list first. Retrying unchanged instructions reuses the request ID."
              )}
            />
          )}
        </div>
      </Modal>
    </Card>
  );
}

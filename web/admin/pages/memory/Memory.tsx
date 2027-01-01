import { useEffect, useRef, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Empty,
  Input,
  Modal,
  Progress,
  Radio,
  RadioGroup,
  Select,
  Spin,
  Tag,
  TextArea,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  IconDelete,
  IconEdit,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconUser,
  IconBookOpenStroked,
} from "@douyinfe/semi-icons";
import {
  METHOD_TOPICS,
  MEMORY_TARGETS,
  type MemoryView,
  type MemoryTarget,
} from "../../../../src/agent/conversation/memory/entries.ts";
import { AdminApiError } from "../../shared/api.ts";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminApi } from "../../shared/types.ts";
import {
  categories,
  loadMemory,
  memoryItems,
  prepareEdit,
  saveMemory,
  type Edit,
  type Category,
} from "./memory-model.ts";
import { TemporaryContext } from "./TemporaryContext.tsx";
import "./memory.css";

const topics: Record<string, [string, string]> = {
  intake: ["媒体入库", "Import"],
  review: ["巡检", "Checkup"],
  playback: ["播放", "Playback"],
  downloads: ["下载", "Downloads"],
  containers: ["容器", "Containers"],
  storage: ["存储", "Storage"],
  network: ["网络", "Network"],
  library: ["媒体库", "Library"],
  files: ["文件", "Files"],
};
function useCopy() {
  const { t, language } = useAdminLocale();
  const zh = language === "zh-CN";
  return {
    zh,
    t,
    category: {
      preference: zh ? "个人偏好" : "Preferences",
      environment: zh ? "环境知识" : "Environment",
      habit: zh ? "操作习惯" : "Habits",
      method: zh ? "方法" : "Methods",
    },
    source: {
      owner: zh ? "所有者编辑" : "Owner edit",
      tool: zh ? "记忆工具" : "Memory tool",
      unknown: zh ? "来源未知" : "Unknown source",
    },
    topic: (id: string) => topics[id]?.[zh ? 0 : 1] ?? id,
    add: zh ? "添加记忆" : "Add memory",
    edit: zh ? "编辑记忆" : "Edit memory",
    remove: zh ? "删除记忆" : "Delete memory",
    bytes: zh ? "字节" : "bytes",
    categoryLabel: zh ? "记忆分类" : "Category",
  };
}

export function Memory({
  apiCall,
  paused,
}: {
  apiCall: AdminApi;
  paused: boolean;
}) {
  const {
    zh,
    t,
    category,
    source,
    topic,
    add,
    edit,
    remove,
    bytes,
    categoryLabel,
  } = useCopy();
  const [memory, setMemory] = useState<MemoryView | null>();
  const [error, setError] = useState(false);
  const [attempt, reload] = useState(0);
  const [temporary, setTemporary] = useState(false);
  const [query, search] = useState("");
  const [kind, filter] = useState("");
  const [origin, filterSource] = useState("");
  const [dialog, open] = useState<Edit>();
  const [receipt, confirm] = useState("");
  useEffect(() => {
    let mounted = true;
    setError(false);
    setMemory(undefined);
    void loadMemory(apiCall)
      .then((next) => {
        if (mounted) setMemory(next);
      })
      .catch(() => {
        if (mounted) setError(true);
      });
    return () => {
      mounted = false;
    };
  }, [apiCall, attempt]);
  const rows = memory ? memoryItems(memory, query, kind, origin) : [];
  const searching = !!query.trim() || !!kind || !!origin;
  const ready = memory && MEMORY_TARGETS.every((key) => !!memory[key].revision);
  const searchLabel = zh ? "搜索长期记忆" : "Search memory";
  const defaultCategory =
    categories.find((item) => item === kind) ?? "preference";
  function refresh() {
    confirm("");
    reload((v) => v + 1);
  }
  return (
    <section className="memory-page">
      <div className="memory-toolbar">
        <RadioGroup
          type="button"
          aria-label={zh ? "记忆范围" : "Memory scope"}
          value={temporary ? "context" : "saved"}
          onChange={({ target }) => setTemporary(target.value === "context")}
        >
          <Radio value="saved">{zh ? "长期记忆" : "Saved memory"}</Radio>
          <Radio value="context">
            {zh ? "临时上下文" : "Temporary context"}
          </Radio>
        </RadioGroup>
        <div className="row-actions">
          <Button
            icon={<IconRefresh />}
            aria-label={t("Refresh")}
            title={t("Refresh")}
            onClick={refresh}
          />
          {!temporary && (
            <Button
              theme="solid"
              icon={<IconPlus />}
              disabled={paused || !ready}
              onClick={() => open({ category: defaultCategory, text: "" })}
            >
              {add}
            </Button>
          )}
        </div>
      </div>
      {temporary ? (
        <TemporaryContext apiCall={apiCall} key={attempt} />
      ) : error ? (
        <Banner
          type="danger"
          closeIcon={null}
          description={
            zh
              ? "无法读取长期记忆，请刷新重试。"
              : "Memory unavailable. Refresh to retry."
          }
        />
      ) : memory === undefined ? (
        <Spin />
      ) : !memory ? (
        <Banner
          type="info"
          closeIcon={null}
          description={
            zh ? "此 Core 未启用长期记忆。" : "Memory is disabled on this Core."
          }
        />
      ) : (
        <>
          <Typography.Text type="tertiary">
            {zh
              ? "助手在下一轮对话读取最新记忆，普通工作会话在启动时读取。模型提出的记忆修改需要审批，子代理无法读取。"
              : "Assistant chats refresh memory on the next turn. Work sessions load it when opened. Model edits need approval. Subagents have no access."}
          </Typography.Text>
          {!ready && (
            <Banner
              type="warning"
              closeIcon={null}
              description={
                zh
                  ? "升级 Core 后可安全编辑记忆。"
                  : "Upgrade Core to edit memory with conflict checks."
              }
            />
          )}
          {receipt && (
            <Banner
              type="success"
              description={receipt}
              onClose={() => confirm("")}
            />
          )}
          <div className="memory-filters">
            <Input
              showClear
              value={query}
              prefix={<IconSearch />}
              aria-label={searchLabel}
              placeholder={searchLabel}
              onChange={search}
            />
            <Select
              aria-label={categoryLabel}
              value={kind}
              onChange={(v) => filter(String(v))}
              optionList={[
                { value: "", label: zh ? "全部分类" : "All categories" },
                ...categories.map((value) => ({
                  value,
                  label: category[value],
                })),
              ]}
            />
            <Select
              aria-label={zh ? "来源" : "Source"}
              value={origin}
              onChange={(v) => filterSource(String(v))}
              optionList={[
                { value: "", label: zh ? "全部来源" : "All sources" },
                ...Object.entries(source).map(([value, label]) => ({
                  value,
                  label,
                })),
              ]}
            />
          </div>
          <div className="memory-stores">
            {MEMORY_TARGETS.map((target) => {
              const data = memory[target];
              const items = rows.filter((row) => row.target === target);
              const user = target === "user";
              return (
                <Card
                  key={target}
                  title={
                    <div className="memory-title">
                      {user ? <IconUser /> : <IconBookOpenStroked />}
                      {user
                        ? zh
                          ? "关于我"
                          : "About me"
                        : zh
                          ? "笔记"
                          : "Notes"}
                      <Tag>{items.length}</Tag>
                    </div>
                  }
                >
                  <div className="memory-capacity">
                    <Progress
                      percent={Math.round(
                        (data.usedBytes * 100) / data.limitBytes
                      )}
                      showInfo={false}
                    />
                    <small>
                      {data.usedBytes} / {data.limitBytes} {bytes}
                    </small>
                  </div>
                  {!items.length ? (
                    <Empty
                      description={
                        searching
                          ? zh
                            ? "没有匹配的记忆"
                            : "No matches"
                          : zh
                            ? "暂无记忆"
                            : "No saved entries"
                      }
                    />
                  ) : (
                    <ul className="memory-list">
                      {items.map((row, i) => (
                        <li key={i}>
                          <div className="memory-item">
                            <div className="memory-labels">
                              <Tag color={user ? "blue" : "violet"}>
                                {category[row.category]}
                                {row.topic && " · " + topic(row.topic)}
                              </Tag>
                              <small>{source[row.source]}</small>
                            </div>
                            <div className="row-actions">
                              {!row.hidden && (
                                <Button
                                  theme="borderless"
                                  type="tertiary"
                                  icon={<IconEdit />}
                                  title={edit}
                                  aria-label={
                                    edit +
                                    " · " +
                                    category[row.category] +
                                    " " +
                                    (i + 1)
                                  }
                                  disabled={paused || !ready}
                                  onClick={() =>
                                    open({ ...row, previous: row })
                                  }
                                />
                              )}
                              <Button
                                theme="borderless"
                                type="danger"
                                icon={<IconDelete />}
                                title={remove}
                                aria-label={
                                  remove +
                                  " · " +
                                  category[row.category] +
                                  " " +
                                  (i + 1)
                                }
                                disabled={paused || !ready}
                                onClick={() =>
                                  open({
                                    ...row,
                                    previous: row,
                                    deleting: true,
                                  })
                                }
                              />
                            </div>
                          </div>
                          <p>
                            {row.hidden
                              ? zh
                                ? "已隐藏可能含敏感信息的内容。"
                                : "Potentially sensitive text hidden."
                              : row.text}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              );
            })}
          </div>
          {dialog && (
            <MemoryDialog
              initial={dialog}
              memory={memory}
              api={apiCall}
              paused={paused}
              close={() => open(undefined)}
              update={setMemory}
              saved={(next) => {
                setMemory(next);
                open(undefined);
                search("");
                filter("");
                filterSource("");
                confirm(
                  dialog.deleting
                    ? zh
                      ? "已删除记忆"
                      : "Memory deleted"
                    : zh
                      ? "已保存记忆"
                      : "Memory saved"
                );
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

function MemoryDialog({
  initial,
  memory,
  api,
  paused,
  close,
  update,
  saved,
}: {
  initial: Edit;
  memory: MemoryView;
  api: AdminApi;
  paused: boolean;
  close: () => void;
  update: (next: MemoryView) => void;
  saved: (next: MemoryView) => void;
}) {
  const { zh, t, topic, add, edit, remove, category, bytes, categoryLabel } =
    useCopy();
  const [draft, setDraft] = useState(initial);
  const [failure, setFailure] = useState<"conflict" | "unknown" | "refused">();
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const target: MemoryTarget =
    draft.category === "preference" ? "user" : "notes";
  const plan = prepareEdit(memory, draft);
  const issues = {
    changed: zh
      ? "原记忆已改变，请保留编辑内容并重新选择条目。"
      : "The original entry changed. Keep a copy of your edits and reopen the entry.",
    duplicate: zh ? "已存在相同的记忆。" : "Already saved.",
    full: zh
      ? "容量不足，请缩短内容或删除其他记忆。"
      : "Not enough space. Shorten the entry or remove other entries.",
    blocked: zh
      ? "不能保存密钥、隐藏字符或不安全指令。"
      : "Remove credentials, hidden characters or unsafe instructions.",
    tag: zh ? "请选择对应的记忆分类。" : "Choose the corresponding category.",
    empty: "",
    unchanged: "",
    topic: zh ? "请选择方法主题。" : "Choose a method topic.",
  };
  async function apply(refresh = false) {
    if (active.current || (!refresh && (paused || plan.error || failure)))
      return;
    active.current = true;
    setBusy(true);
    try {
      if (refresh) {
        const next = await loadMemory(api);
        if (!next) throw new Error("Unavailable");
        update(next);
        setFailure(undefined);
      } else saved(await saveMemory(api, memory, draft));
    } catch (e) {
      setFailure(
        e instanceof AdminApiError && e.status === 409
          ? "conflict"
          : e instanceof AdminApiError && e.status === 400
            ? "refused"
            : "unknown"
      );
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  const label = zh ? "记忆内容" : "Memory content";
  return (
    <Modal
      visible
      title={draft.deleting ? remove : draft.previous ? edit : add}
      width="min(480px, 94vw)"
      maskClosable={false}
      confirmLoading={busy}
      okText={t(draft.deleting ? "Delete" : "Save")}
      cancelText={t("Cancel")}
      okButtonProps={{
        type: draft.deleting ? "danger" : "primary",
        disabled: paused || !!plan.error || !!failure,
      }}
      cancelButtonProps={{ disabled: busy }}
      onOk={() => void apply()}
      onCancel={() => {
        if (!busy) close();
      }}
    >
      <div className="memory-dialog">
        {draft.deleting ? (
          <>
            <strong>
              {draft.previous?.hidden
                ? zh
                  ? "敏感内容已隐藏"
                  : "Sensitive content hidden"
                : draft.text}
            </strong>
            {zh
              ? "删除后不再注入新记忆，既有消息和已打开的工作会话不会改变。"
              : "Delete this entry? Past messages and open work sessions will keep their existing context."}
          </>
        ) : (
          <>
            <Select
              aria-label={categoryLabel}
              value={draft.category}
              disabled={busy || draft.previous?.target === "user"}
              optionList={categories
                .filter(
                  (value) =>
                    !draft.previous ||
                    draft.previous.target === "user" ||
                    value !== "preference"
                )
                .map((value) => ({ value, label: category[value] }))}
              onChange={(value) =>
                setDraft({ ...draft, category: value as Category })
              }
            />
            {draft.category === "method" && (
              <>
                <Select
                  aria-label={zh ? "方法主题" : "Method topic"}
                  value={draft.topic}
                  placeholder={zh ? "选择主题" : "Choose topic"}
                  disabled={busy}
                  optionList={METHOD_TOPICS.map((value) => ({
                    value,
                    label: topic(value),
                  }))}
                  onChange={(value) =>
                    setDraft({ ...draft, topic: String(value) })
                  }
                />
                <small>
                  {zh
                    ? "按问题匹配最近保存的方法，每轮最多两个主题。"
                    : "Only the latest method per matching topic is recalled, up to two topics per turn."}
                </small>
              </>
            )}
            <TextArea
              autoFocus
              value={draft.text}
              aria-label={label}
              placeholder={label}
              disabled={busy}
              rows={4}
              onChange={(text) => setDraft({ ...draft, text })}
              onKeyDown={(e) => {
                if (
                  (e.ctrlKey || e.metaKey) &&
                  e.key === "Enter" &&
                  !e.nativeEvent.isComposing &&
                  e.keyCode !== 229
                ) {
                  e.preventDefault();
                  void apply();
                }
              }}
            />
            <small>
              {zh
                ? "内容会发送给模型服务商，请勿保存密码或令牌。"
                : "The model provider may receive this information. Never save passwords or tokens."}
            </small>
            {plan.projected !== undefined && (
              <small>
                {zh ? "保存后" : "After saving"} · {plan.projected} /{" "}
                {memory[target].limitBytes} {bytes}
              </small>
            )}
          </>
        )}
        {plan.error && issues[plan.error] && (
          <Typography.Text type="danger" role="alert">
            {issues[plan.error]}
          </Typography.Text>
        )}
        {failure && (
          <>
            <Banner
              type="warning"
              closeIcon={null}
              description={
                failure === "conflict"
                  ? zh
                    ? "其他来源已修改此记忆库。请刷新并核对后再提交。"
                    : "Memory changed elsewhere. Refresh and review before saving."
                  : failure === "refused"
                    ? zh
                      ? "Core 拒绝保存，请刷新并检查内容。"
                      : "Core refused this edit. Refresh and review the content."
                    : zh
                      ? "无法确认结果，请刷新核对。"
                      : "Result unknown. Refresh to verify."
              }
            />
            <Button
              disabled={busy}
              icon={<IconRefresh />}
              onClick={() => void apply(true)}
            >
              {t("Refresh")}
            </Button>
          </>
        )}
      </div>
    </Modal>
  );
}

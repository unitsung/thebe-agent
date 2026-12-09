import React, { useState } from "react";
import { connectionError, type AgentClient } from "../lib/agent-client.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import {
  Banner,
  Button,
  Card,
  Empty,
  IconDelete,
  IconEdit,
  IconPlus,
  IconRefresh,
  IconUser,
  Popconfirm,
  Progress,
  Space,
  Tag,
  TextArea,
  Typography,
} from "../semi/index.ts";
import { Feedback, Loaded, useAction, useLoader } from "../settings/ui.tsx";

interface MemoryStore {
  entries?: string[];
  usedBytes?: number;
  limitBytes?: number;
}

interface MemoryView {
  user?: MemoryStore;
  notes?: MemoryStore;
}

interface MemoryTarget {
  key: "user" | "notes";
  label: string;
  hint: string;
}

const TARGETS: MemoryTarget[] = [
  {
    key: "user",
    label: "关于我",
    hint: "长期偏好的事实，例如语言、时区、称呼方式。",
  },
  {
    key: "notes",
    label: "笔记",
    hint: "环境与项目事实，例如 NAS 名称、服务地址。",
  },
];

function MemoryStoreCard({
  client,
  target,
  data,
  onChanged,
}: {
  client: AgentClient;
  target: MemoryTarget;
  data?: MemoryStore;
  onChanged: (memory: MemoryView) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const action = useAction();
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const entries = data?.entries ?? [];
  const used = data?.usedBytes ?? 0;
  const limit = data?.limitBytes ?? 1;
  const percent = Math.min(100, Math.round((used / Math.max(1, limit)) * 100));

  async function edit(
    operations: Array<Record<string, string>>,
    okMessage: string
  ) {
    const result = await action.run(
      () => client.editMemory(target.key, operations),
      okMessage
    );
    if (result.ok && result.result?.memory) {
      onChanged(result.result.memory);
    }
    return result;
  }

  async function add() {
    const content = draft.trim();
    if (!content) return;
    const result = await edit([{ action: "add", content }], t("已添加记忆"));
    if (result.ok) setDraft("");
  }

  async function saveEdit(entry: string) {
    const content = editDraft.trim();
    if (!content || content === entry) {
      setEditing(null);
      return;
    }
    const result = await edit(
      [{ action: "patch", oldText: entry, content }],
      t("已更新记忆")
    );
    if (result.ok) {
      setEditing(null);
      setEditDraft("");
    }
  }

  async function remove(entry: string) {
    await edit([{ action: "remove", oldText: entry }], t("已删除记忆"));
  }

  return (
    <Card
      title={
        <div className="st-item-title" style={{ margin: 0 }}>
          <Typography.Text strong>{t(target.label)}</Typography.Text>
          <Tag type="light" size="small">
            {t("{count} 条", { count: entries.length })}
          </Tag>
        </div>
      }
      headerExtraContent={
        <Typography.Text type="tertiary" size="small">
          {t("{used} / {limit} 字节", { used, limit })}
        </Typography.Text>
      }
      bodyStyle={{ padding: "14px 16px" }}
    >
      <div className="st-stack" style={{ gap: 12 }}>
        <Typography.Text type="tertiary" size="small">
          {t(target.hint)}
        </Typography.Text>
        <Progress
          percent={percent}
          showInfo={false}
          stroke={percent > 90 ? "var(--semi-color-warning)" : undefined}
        />
        <Feedback message={action.message} error={action.error} />
        {entries.length === 0 ? (
          <Empty description={t("暂未保存任何条目。")} />
        ) : (
          <ul className="st-list">
            {entries.map((entry) => (
              <li key={entry} className="st-item">
                <div className="st-item-main">
                  {editing === entry ? (
                    <TextArea
                      value={editDraft}
                      autoFocus
                      maxLength={Math.max(80, limit)}
                      autosize={{ minRows: 1, maxRows: 6 }}
                      onChange={(next) => setEditDraft(next)}
                      onKeyDown={(event) => {
                        if (
                          event.key === "Enter" &&
                          (event.metaKey || event.ctrlKey)
                        ) {
                          event.preventDefault();
                          void saveEdit(entry);
                        }
                      }}
                    />
                  ) : (
                    <Typography.Text component="p">{entry}</Typography.Text>
                  )}
                </div>
                <div className="st-item-actions">
                  {editing === entry ? (
                    <>
                      <Button
                        size="small"
                        theme="solid"
                        type="primary"
                        loading={action.busy}
                        onClick={() => void saveEdit(entry)}
                      >
                        {t("保存")}
                      </Button>
                      <Button size="small" onClick={() => setEditing(null)}>
                        {t("取消")}
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        size="small"
                        icon={<IconEdit />}
                        disabled={action.busy}
                        onClick={() => {
                          setEditing(entry);
                          setEditDraft(entry);
                        }}
                      >
                        {t("编辑")}
                      </Button>
                      <Popconfirm
                        title={t("删除这条记忆？")}
                        content={t("删除后模型下次会话起不再使用。")}
                        onConfirm={() => void remove(entry)}
                      >
                        <Button
                          size="small"
                          type="danger"
                          theme="borderless"
                          icon={<IconDelete />}
                          disabled={action.busy}
                        >
                          {t("删除")}
                        </Button>
                      </Popconfirm>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="st-inline" style={{ alignItems: "flex-end" }}>
          <TextArea
            style={{ flex: 1, minWidth: 0 }}
            value={draft}
            placeholder={t("添加一条事实…")}
            maxLength={Math.max(80, limit)}
            autosize={{ minRows: 1, maxRows: 6 }}
            onChange={(next) => setDraft(next)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void add();
              }
            }}
          />
          <Button
            icon={<IconPlus />}
            loading={action.busy}
            disabled={!draft.trim()}
            onClick={() => void add()}
          >
            {t("添加")}
          </Button>
        </div>
      </div>
    </Card>
  );
}

export function Memory({
  client,
  bodyProps,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<{ memory?: MemoryView; enabled?: boolean }>(() =>
    client.getMemory()
  );
  const [memory, setMemory] = useState<MemoryView | null>(null);
  const view = memory ?? loader.data?.memory ?? null;

  return (
    <SemiSurface bodyProps={bodyProps} className="settings-root web-page">
      <div className="st-stack">
        <div className="panel-heading">
          <Typography.Text type="tertiary" size="small">
            {t(
              "长期记忆会在每次会话开始时写入系统提示。修改从下一次会话起生效。"
            )}
          </Typography.Text>
          <Space>
            <Button
              size="small"
              icon={<IconRefresh />}
              loading={loader.status === "loading"}
              onClick={() => {
                setMemory(null);
                void loader.reload();
              }}
            >
              {t("刷新")}
            </Button>
          </Space>
        </div>
        {loader.status === "ready" && loader.data?.enabled === false ? (
          <Banner
            fullMode={false}
            bordered
            closeIcon={null}
            type="info"
            description={t("此 Core 未启用长期记忆。")}
          />
        ) : null}
        <Loaded loader={loader} label={t("长期记忆")}>
          {() =>
            view ? (
              <div className="st-stack">
                {TARGETS.map((target) => (
                  <MemoryStoreCard
                    key={target.key}
                    client={client}
                    target={target}
                    data={view[target.key]}
                    onChanged={(next) => setMemory(next)}
                  />
                ))}
              </div>
            ) : (
              <Empty
                image={<IconUser size="extra-large" />}
                description={t("没有可显示的记忆内容。")}
              />
            )
          }
        </Loaded>
        {loader.status === "error" && loader.error ? (
          <Banner
            fullMode={false}
            bordered
            closeIcon={null}
            type="danger"
            description={connectionError(loader.error)}
          />
        ) : null}
      </div>
    </SemiSurface>
  );
}

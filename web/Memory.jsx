import React, { useState } from "react";
import { connectionError } from "./agent-client.js";
import { SemiSurface } from "./semi/SemiSurface.jsx";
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
  Input,
  Popconfirm,
  Progress,
  Space,
  Tag,
  Typography,
} from "./semi/index.js";
import {
  Feedback,
  Loaded,
  useAction,
  useLoader,
} from "./settings/ui.jsx";

const TARGETS = [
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

function MemoryStoreCard({ client, target, data, onChanged }) {
  const action = useAction();
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(null);
  const [editDraft, setEditDraft] = useState("");
  const entries = data?.entries ?? [];
  const used = data?.usedBytes ?? 0;
  const limit = data?.limitBytes ?? 1;
  const percent = Math.min(100, Math.round((used / Math.max(1, limit)) * 100));

  async function edit(operations, okMessage) {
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
    const result = await edit([{ action: "add", content }], "已添加记忆");
    if (result.ok) setDraft("");
  }

  async function saveEdit(entry) {
    const content = editDraft.trim();
    if (!content || content === entry) {
      setEditing(null);
      return;
    }
    const result = await edit(
      [{ action: "patch", oldText: entry, content }],
      "已更新记忆"
    );
    if (result.ok) {
      setEditing(null);
      setEditDraft("");
    }
  }

  async function remove(entry) {
    await edit([{ action: "remove", oldText: entry }], "已删除记忆");
  }

  return (
    <Card
      title={
        <div className="st-item-title" style={{ margin: 0 }}>
          <Typography.Text strong>{target.label}</Typography.Text>
          <Tag type="light" size="small">
            {entries.length} 条
          </Tag>
        </div>
      }
      headerExtraContent={
        <Typography.Text type="tertiary" size="small">
          {used} / {limit} 字节
        </Typography.Text>
      }
      bodyStyle={{ padding: "14px 16px" }}
    >
      <div className="st-stack" style={{ gap: 12 }}>
        <Typography.Text type="tertiary" size="small">
          {target.hint}
        </Typography.Text>
        <Progress
          percent={percent}
          showInfo={false}
          stroke={percent > 90 ? "var(--semi-color-warning)" : undefined}
        />
        <Feedback message={action.message} error={action.error} />
        {entries.length === 0 ? (
          <Empty description="暂未保存任何条目。" />
        ) : (
          <ul className="st-list">
            {entries.map((entry) => (
              <li key={entry} className="st-item">
                <div className="st-item-main">
                  {editing === entry ? (
                    <Input
                      value={editDraft}
                      autoFocus
                      maxLength={Math.max(80, limit)}
                      onChange={(next) => setEditDraft(next)}
                      onEnterPress={() => void saveEdit(entry)}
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
                        保存
                      </Button>
                      <Button size="small" onClick={() => setEditing(null)}>
                        取消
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
                        编辑
                      </Button>
                      <Popconfirm
                        title="删除这条记忆？"
                        content="删除后模型下次会话起不再使用。"
                        onConfirm={() => void remove(entry)}
                      >
                        <Button
                          size="small"
                          type="danger"
                          theme="borderless"
                          icon={<IconDelete />}
                          disabled={action.busy}
                        >
                          删除
                        </Button>
                      </Popconfirm>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="st-inline" style={{ alignItems: "stretch" }}>
          <Input
            value={draft}
            placeholder="添加一条事实…"
            maxLength={Math.max(80, limit)}
            onChange={(next) => setDraft(next)}
            onEnterPress={() => void add()}
          />
          <Button
            icon={<IconPlus />}
            loading={action.busy}
            disabled={!draft.trim()}
            onClick={() => void add()}
          >
            添加
          </Button>
        </div>
      </div>
    </Card>
  );
}

export function Memory({ client, bodyProps }) {
  const loader = useLoader(() => client.getMemory());
  const [memory, setMemory] = useState(null);
  const view = memory ?? loader.data?.memory ?? null;

  return (
    <SemiSurface bodyProps={bodyProps} className="settings-root web-page">
      <div className="st-stack">
        <div className="panel-heading">
          <Typography.Text type="tertiary" size="small">
            长期记忆会在每次会话开始时写入系统提示。修改从下一次会话起生效。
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
              刷新
            </Button>
          </Space>
        </div>
        {loader.status === "ready" && loader.data?.enabled === false ? (
          <Banner
            fullMode={false}
            bordered
            closeIcon={null}
            type="info"
            description="此 Core 未启用长期记忆。"
          />
        ) : null}
        <Loaded loader={loader} label="长期记忆">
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
                description="没有可显示的记忆内容。"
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

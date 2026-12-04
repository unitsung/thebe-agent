import React, { useState } from "react";
import { connectionError } from "./agent-client.js";
import {
  Banner,
  Button,
  Card,
  Empty,
  IconEdit,
  IconPlus,
  IconRefresh,
  Input,
  Modal,
  Select,
  Space,
  TabPane,
  Tabs,
  Tag,
  TextArea,
  Typography,
} from "./semi/index.js";
import { SemiSurface } from "./semi/SemiSurface.jsx";
import {
  ConfirmButton,
  Feedback,
  Field,
  Loaded,
  Switch,
  useAction,
  useLoader,
} from "./settings/ui.jsx";

const SCOPE_LABEL = {
  builtin: "内置",
  global: "全局",
  workspace: "工作区",
  user: "用户导入",
};

const SERVER_STATUS_META = {
  connected: { label: "已连接", color: "green" },
  ready: { label: "就绪", color: "green" },
  disabled: { label: "已停用", color: "grey" },
  error: { label: "异常", color: "red" },
};

function SkillsList({ client }) {
  const loader = useLoader(() => client.listSkills());
  const action = useAction();
  const [importOpen, setImportOpen] = useState(false);
  const [contentDraft, setContentDraft] = useState("");
  const [viewing, setViewing] = useState(null);
  const [editing, setEditing] = useState(null);
  const [editDraft, setEditDraft] = useState("");
  const [editError, setEditError] = useState("");

  async function toggleSkill(skill, enabled) {
    const result = await action.run(
      () => client.setSkillEnabled(skill.name, enabled),
      enabled ? `已启用「${skill.name}」` : `已停用「${skill.name}」`
    );
    if (result.ok) void loader.reload();
  }

  async function submitImport() {
    if (!contentDraft.trim()) {
      action.fail("请粘贴技能定义内容（SKILL.md）");
      return;
    }
    const result = await action.run(
      () => client.importSkill(contentDraft.trim()),
      "技能已导入"
    );
    if (result.ok) {
      setContentDraft("");
      setImportOpen(false);
      void loader.reload();
    }
  }

  async function openContent(skill) {
    const result = await action.run(() => client.getSkillContent(skill.name));
    if (result.ok) {
      setViewing(result.result);
    }
  }

  async function openEdit(skill) {
    setEditError("");
    const result = await action.run(() => client.getSkillContent(skill.name));
    if (result.ok) {
      setEditing(result.result);
      setEditDraft(result.result.content ?? "");
    }
  }

  async function submitEdit() {
    if (!editing) return;
    if (!editDraft.trim()) {
      setEditError("技能内容不能为空");
      return;
    }
    const result = await action.run(
      () => client.updateSkillContent(editing.name, editDraft),
      `已保存「${editing.name}」`
    );
    if (result.ok) {
      setEditing(null);
      setEditDraft("");
      void loader.reload();
    } else {
      setEditError(connectionError(result.error));
    }
  }

  return (
    <div className="st-stack">
      <div className="panel-heading">
        <Typography.Text type="tertiary" size="small">
          管理助手可调用的技能说明书，开关即时生效。
        </Typography.Text>
        <Space>
          <Button
            size="small"
            icon={<IconRefresh />}
            loading={loader.status === "loading"}
            onClick={() => void loader.reload()}
          >
            刷新
          </Button>
          <Button
            size="small"
            theme="solid"
            type="primary"
            icon={<IconPlus />}
            onClick={() => setImportOpen(true)}
          >
            导入技能
          </Button>
        </Space>
      </div>
      <Feedback message={action.message} error={action.error} />
      <Loaded loader={loader} label="技能列表">
        {(data) => {
          const list = data.skills ?? [];
          if (list.length === 0) {
            return <Empty description="暂无已安装的技能。" />;
          }
          return (
            <div className="st-stack">
              {list.map((skill) => (
                <Card key={skill.name} bodyStyle={{ padding: "12px 16px" }}>
                  <div className="st-item" style={{ padding: 0, borderTop: 0 }}>
                    <div className="st-item-main">
                      <div className="st-item-title">
                        <Switch
                          checked={skill.enabled !== false}
                          label={`启用技能 ${skill.name}`}
                          disabled={action.busy}
                          onChange={(next) => void toggleSkill(skill, next)}
                        />
                        <Typography.Text strong>{skill.name}</Typography.Text>
                        <Tag color="blue" type="light" size="small">
                          {SCOPE_LABEL[skill.scope] ?? skill.scope ?? "技能"}
                        </Tag>
                      </div>
                      {skill.description ? (
                        <Typography.Text type="secondary" size="small">
                          {skill.description}
                        </Typography.Text>
                      ) : null}
                    </div>
                    <div className="st-item-actions">
                      <Button
                        size="small"
                        onClick={() => void openContent(skill)}
                      >
                        查看内容
                      </Button>
                      {skill.editable ? (
                        <Button
                          size="small"
                          icon={<IconEdit />}
                          onClick={() => void openEdit(skill)}
                        >
                          编辑
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          );
        }}
      </Loaded>

      <Modal
        title="导入技能（SKILL.md）"
        visible={importOpen}
        onOk={() => void submitImport()}
        onCancel={() => setImportOpen(false)}
        okText="导入"
        cancelText="取消"
        confirmLoading={action.busy}
      >
        <Field label="技能 Markdown 内容" required>
          <TextArea
            autosize={{ minRows: 6, maxRows: 14 }}
            value={contentDraft}
            placeholder={
              "---\nname: my-skill\ndescription: 技能用途\n---\n\n具体指令…"
            }
            onChange={(next) => setContentDraft(next)}
          />
        </Field>
      </Modal>

      <Modal
        title={viewing?.name ?? "技能详情"}
        visible={Boolean(viewing)}
        footer={null}
        onCancel={() => setViewing(null)}
        width={600}
      >
        <pre className="st-mono st-block" style={{ maxHeight: 360 }}>
          {viewing?.content ?? ""}
        </pre>
      </Modal>

      <Modal
        title={`编辑技能「${editing?.name ?? ""}」`}
        visible={Boolean(editing)}
        onOk={() => void submitEdit()}
        onCancel={() => {
          setEditing(null);
          setEditDraft("");
          setEditError("");
        }}
        okText="保存"
        cancelText="取消"
        confirmLoading={action.busy}
        width={680}
      >
        <div className="st-form">
          <Typography.Text type="tertiary" size="small">
            直接编辑 SKILL.md。frontmatter 中的 name 必须保持不变，保存后立即生效。
          </Typography.Text>
          <TextArea
            autosize={{ minRows: 12, maxRows: 24 }}
            value={editDraft}
            spellCheck={false}
            onChange={(next) => {
              setEditDraft(next);
              setEditError("");
            }}
          />
          {editError ? (
            <Banner
              fullMode={false}
              bordered
              closeIcon={null}
              type="danger"
              description={editError}
            />
          ) : null}
        </div>
      </Modal>
    </div>
  );
}

function McpList({ client }) {
  const servers = useLoader(() => client.listMcpServers());
  const tools = useLoader(() => client.listMcpTools());
  const action = useAction();
  const [addOpen, setAddOpen] = useState(false);
  const [mode, setMode] = useState("stdio");
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [url, setUrl] = useState("");

  async function submitAdd() {
    if (!name.trim()) {
      action.fail("请填写服务名称");
      return;
    }
    const payload =
      mode === "http"
        ? { name: name.trim(), url: url.trim() }
        : {
            name: name.trim(),
            command: command.trim(),
            args: argsText.trim() ? argsText.trim().split(/\s+/) : [],
          };
    const result = await action.run(
      () => client.addMcpServer(payload),
      "已添加 MCP 服务"
    );
    if (result.ok) {
      setName("");
      setCommand("");
      setArgsText("");
      setUrl("");
      setAddOpen(false);
      void servers.reload();
      void tools.reload();
    }
  }

  async function toggleServer(server, enabled) {
    const result = await action.run(
      () => client.setMcpServerEnabled(server.name, enabled),
      enabled ? `已启用「${server.name}」` : `已停用「${server.name}」`
    );
    if (result.ok) {
      void servers.reload();
      void tools.reload();
    }
  }

  async function removeServer(serverName) {
    const result = await action.run(
      () => client.removeMcpServer(serverName),
      `已移除「${serverName}」`
    );
    if (result.ok) {
      void servers.reload();
      void tools.reload();
    }
  }

  return (
    <div className="st-stack">
      <div className="panel-heading">
        <Typography.Text type="tertiary" size="small">
          连接外部 MCP 工具服务，扩展助手的读写能力。
        </Typography.Text>
        <Space>
          <Button
            size="small"
            icon={<IconRefresh />}
            onClick={() => {
              void servers.reload();
              void tools.reload();
            }}
          >
            刷新
          </Button>
          <Button
            size="small"
            theme="solid"
            type="primary"
            icon={<IconPlus />}
            onClick={() => setAddOpen(true)}
          >
            添加服务
          </Button>
        </Space>
      </div>
      <Feedback message={action.message} error={action.error} />
      <Loaded loader={servers} label="MCP 服务">
        {(data) => {
          const list = data.servers ?? [];
          if (list.length === 0) {
            return <Empty description="尚未添加外部 MCP 服务。" />;
          }
          return (
            <div className="st-stack">
              {list.map((server) => {
                const status =
                  SERVER_STATUS_META[server.status] ??
                  (server.disabled
                    ? SERVER_STATUS_META.disabled
                    : { label: server.status || "已配置", color: "blue" });
                return (
                  <Card key={server.name} bodyStyle={{ padding: "12px 16px" }}>
                    <div
                      className="st-item"
                      style={{ padding: 0, borderTop: 0 }}
                    >
                      <div className="st-item-main">
                        <div className="st-item-title">
                          <Switch
                            checked={!server.disabled}
                            label={`启用 MCP 服务 ${server.name}`}
                            disabled={action.busy}
                            onChange={(next) => void toggleServer(server, next)}
                          />
                          <Typography.Text strong>
                            {server.name}
                          </Typography.Text>
                          <Tag color={status.color} type="light" size="small">
                            {status.label}
                          </Tag>
                        </div>
                        <Typography.Text
                          type="tertiary"
                          size="small"
                          className="st-mono"
                        >
                          {server.url || server.command || "本地服务"}
                        </Typography.Text>
                      </div>
                      <div className="st-item-actions">
                        <ConfirmButton
                          label="移除"
                          confirmLabel="确认移除"
                          disabled={action.busy}
                          onConfirm={() => void removeServer(server.name)}
                        />
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          );
        }}
      </Loaded>

      <Loaded loader={tools} label="已发现工具">
        {(data) => {
          const list = data.tools ?? [];
          if (list.length === 0) return null;
          return (
            <Card
              title={`已接入工具（${list.length}）`}
              headerStyle={{ padding: "10px 16px" }}
              bodyStyle={{ padding: "12px 16px" }}
            >
              <Space wrap>
                {list.map((tool) => (
                  <Tag key={tool.name} type="light" color="cyan">
                    {tool.name}
                  </Tag>
                ))}
              </Space>
            </Card>
          );
        }}
      </Loaded>

      <Modal
        title="添加 MCP 扩展服务"
        visible={addOpen}
        onOk={() => void submitAdd()}
        onCancel={() => setAddOpen(false)}
        okText="添加"
        cancelText="取消"
        confirmLoading={action.busy}
      >
        <div className="st-form">
          <Field label="服务名称" required>
            <Input
              value={name}
              placeholder="例如：github"
              onChange={(next) => setName(next)}
            />
          </Field>
          <Field label="连接方式">
            <Select
              style={{ width: "100%" }}
              value={mode}
              optionList={[
                { value: "stdio", label: "本地命令行（Stdio）" },
                { value: "http", label: "远程地址（Streamable HTTP）" },
              ]}
              onChange={(next) => setMode(String(next))}
            />
          </Field>
          {mode === "http" ? (
            <Field label="服务地址" required>
              <Input
                value={url}
                placeholder="https://example.com/mcp"
                onChange={(next) => setUrl(next)}
              />
            </Field>
          ) : (
            <>
              <Field label="启动命令" required>
                <Input
                  value={command}
                  placeholder="例如：npx"
                  onChange={(next) => setCommand(next)}
                />
              </Field>
              <Field label="命令参数（空格分隔）">
                <Input
                  value={argsText}
                  placeholder="例如：-y @modelcontextprotocol/server-memory"
                  onChange={(next) => setArgsText(next)}
                />
              </Field>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}

export function Skills({ client, bodyProps }) {
  const [tab, setTab] = useState("skills");
  return (
    <SemiSurface bodyProps={bodyProps} className="settings-root">
      <Tabs
        type="line"
        activeKey={tab}
        onChange={(key) => setTab(key)}
        className="st-tabs-root"
      >
        <TabPane tab="技能" itemKey="skills">
          <SkillsList client={client} />
        </TabPane>
        <TabPane tab="MCP 扩展" itemKey="mcp">
          <McpList client={client} />
        </TabPane>
      </Tabs>
    </SemiSurface>
  );
}

import React, { useState } from "react";
import { connectionError, type AgentClient } from "../lib/agent-client.ts";
import {
  Banner,
  Button,
  Empty,
  IconCopy,
  IconDownload,
  IconEdit,
  IconExternalLink,
  IconGlobe,
  IconPackage,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconServer,
  IconSparkles,
  IconWrench,
  Input,
  Modal,
  Select,
  Space,
  TabPane,
  Tabs,
  Tag,
  TextArea,
  Typography,
} from "../semi/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import {
  ConfirmButton,
  Feedback,
  Field,
  Loaded,
  Switch,
  useAction,
  useLoader,
} from "../settings/ui.tsx";
import "../styles/skills.css";

interface Skill {
  name: string;
  scope?: string;
  description?: string;
  enabled?: boolean;
  editable?: boolean;
}

interface SkillContent {
  name: string;
  content?: string;
}

interface McpServer {
  name: string;
  status?: string;
  disabled?: boolean;
  url?: string;
  command?: string;
}

interface McpTool {
  name: string;
}

type TagColorValue = React.ComponentProps<typeof Tag>["color"];

interface ServerStatusMeta {
  label: string;
  color: TagColorValue;
}

const SCOPE_LABEL: Record<string, string> = {
  builtin: "内置",
  global: "全局",
  workspace: "工作区",
  user: "用户导入",
};

const SCOPE_TILE: Record<string, string> = {
  builtin: "skills-tile-violet",
  global: "skills-tile-blue",
  workspace: "skills-tile-green",
  user: "skills-tile-amber",
};

const SERVER_STATUS_META: Record<string, ServerStatusMeta> = {
  connected: { label: "已连接", color: "green" },
  ready: { label: "就绪", color: "green" },
  disabled: { label: "已停用", color: "grey" },
  error: { label: "异常", color: "red" },
};

function SkillsList({
  client,
  refreshKey,
}: {
  client: AgentClient;
  refreshKey: number;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<{ skills?: Skill[] }>(() => client.listSkills());

  React.useEffect(() => {
    if (refreshKey > 0) void loader.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);
  const action = useAction();
  const [importOpen, setImportOpen] = useState(false);
  const [contentDraft, setContentDraft] = useState("");
  const [viewing, setViewing] = useState<SkillContent | null>(null);
  const [editing, setEditing] = useState<SkillContent | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editError, setEditError] = useState("");

  async function toggleSkill(skill: Skill, enabled: boolean) {
    const result = await action.run(
      () => client.setSkillEnabled(skill.name, enabled),
      enabled
        ? t("已启用「{name}」", { name: skill.name })
        : t("已停用「{name}」", { name: skill.name })
    );
    if (result.ok) void loader.reload();
  }

  async function submitImport() {
    if (!contentDraft.trim()) {
      action.fail(t("请粘贴技能定义内容（SKILL.md）"));
      return;
    }
    const result = await action.run(
      () => client.importSkill(contentDraft.trim()),
      t("技能已导入")
    );
    if (result.ok) {
      setContentDraft("");
      setImportOpen(false);
      void loader.reload();
    }
  }

  async function openContent(skill: Skill) {
    const result = await action.run(() => client.getSkillContent(skill.name));
    if (result.ok) {
      setViewing(result.result);
    }
  }

  async function openEdit(skill: Skill) {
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
      setEditError(t("技能内容不能为空"));
      return;
    }
    const result = await action.run(
      () => client.updateSkillContent(editing.name, editDraft),
      t("已保存「{name}」", { name: editing.name })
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
    <div className="skills-stack">
      <div className="skills-toolbar">
        <div className="skills-toolbar-main">
          <span className="skills-icon-tile skills-tile-violet">
            <IconSparkles size="large" />
          </span>
          <div className="skills-toolbar-copy">
            <Typography.Text strong className="skills-toolbar-title">
              {t("技能")}
            </Typography.Text>
            <Typography.Text type="tertiary" size="small">
              {t("管理助手可调用的技能说明书，开关即时生效。")}
            </Typography.Text>
          </div>
        </div>
        <Space wrap>
          <Button
            size="small"
            icon={<IconRefresh />}
            loading={loader.status === "loading"}
            onClick={() => void loader.reload()}
          >
            {t("刷新")}
          </Button>
          <Button
            size="small"
            theme="solid"
            type="primary"
            icon={<IconPlus />}
            onClick={() => setImportOpen(true)}
          >
            {t("导入技能")}
          </Button>
        </Space>
      </div>
      <Feedback message={action.message} error={action.error} />
      <Loaded loader={loader} label={t("技能列表")}>
        {(data) => {
          const list = data.skills ?? [];
          if (list.length === 0) {
            return (
              <div className="skills-empty-panel">
                <Empty
                  image={
                    <span className="skills-icon-tile is-lg skills-tile-violet">
                      <IconSparkles size="extra-large" />
                    </span>
                  }
                  description={t("暂无已安装的技能。")}
                />
              </div>
            );
          }
          return (
            <div className="skills-list">
              {list.map((skill) => (
                <div key={skill.name} className="skills-row">
                  <span
                    className={`skills-icon-tile ${
                      SCOPE_TILE[skill.scope ?? ""] ?? "skills-tile-slate"
                    }`}
                  >
                    <IconSparkles size="large" />
                  </span>
                  <div className="skills-row-main">
                    <div className="skills-row-title">
                      <Typography.Text strong>{skill.name}</Typography.Text>
                      <Tag color="blue" type="light" size="small">
                        {t(
                          SCOPE_LABEL[skill.scope ?? ""] ??
                            skill.scope ??
                            "技能"
                        )}
                      </Tag>
                    </div>
                    {skill.description ? (
                      <Typography.Text
                        type="secondary"
                        size="small"
                        className="skills-row-desc"
                      >
                        {skill.description}
                      </Typography.Text>
                    ) : null}
                  </div>
                  <div className="skills-row-actions">
                    <Button
                      size="small"
                      onClick={() => void openContent(skill)}
                    >
                      {t("查看内容")}
                    </Button>
                    {skill.editable ? (
                      <Button
                        size="small"
                        icon={<IconEdit />}
                        onClick={() => void openEdit(skill)}
                      >
                        {t("编辑")}
                      </Button>
                    ) : null}
                    <span className="skills-row-divider" aria-hidden="true" />
                    <Switch
                      checked={skill.enabled !== false}
                      label={t("启用技能 {name}", { name: skill.name })}
                      disabled={action.busy}
                      onChange={(next) => void toggleSkill(skill, next)}
                    />
                  </div>
                </div>
              ))}
            </div>
          );
        }}
      </Loaded>

      <Modal
        title={t("导入技能（SKILL.md）")}
        visible={importOpen}
        onOk={() => void submitImport()}
        onCancel={() => setImportOpen(false)}
        okText={t("导入")}
        cancelText={t("取消")}
        confirmLoading={action.busy}
      >
        <Field label={t("技能 Markdown 内容")} required>
          <TextArea
            autosize={{ minRows: 6, maxRows: 14 }}
            value={contentDraft}
            placeholder={t(
              "---\nname: my-skill\ndescription: 技能用途\n---\n\n具体指令…"
            )}
            onChange={(next) => setContentDraft(next)}
          />
        </Field>
      </Modal>

      <Modal
        title={viewing?.name ?? t("技能详情")}
        visible={Boolean(viewing)}
        onCancel={() => setViewing(null)}
        width={680}
        footer={
          <Space>
            <Button
              size="small"
              icon={<IconCopy />}
              onClick={() => {
                void navigator.clipboard?.writeText(viewing?.content ?? "");
              }}
            >
              {t("复制内容")}
            </Button>
            <Button
              size="small"
              type="primary"
              theme="solid"
              onClick={() => setViewing(null)}
            >
              {t("关闭")}
            </Button>
          </Space>
        }
      >
        <pre className="st-mono st-code-preview">{viewing?.content ?? ""}</pre>
      </Modal>

      <Modal
        title={t("编辑技能「{name}」", { name: editing?.name ?? "" })}
        visible={Boolean(editing)}
        onOk={() => void submitEdit()}
        onCancel={() => {
          setEditing(null);
          setEditDraft("");
          setEditError("");
        }}
        okText={t("保存")}
        cancelText={t("取消")}
        confirmLoading={action.busy}
        width={680}
      >
        <div className="st-form">
          <Typography.Text type="tertiary" size="small">
            {t(
              "直接编辑 SKILL.md。frontmatter 中的 name 必须保持不变，保存后立即生效。"
            )}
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

function McpList({ client }: { client: AgentClient }): React.JSX.Element {
  const { t } = useI18n();
  const servers = useLoader<{ servers?: McpServer[] }>(() =>
    client.listMcpServers()
  );
  const tools = useLoader<{ tools?: McpTool[] }>(() => client.listMcpTools());
  const action = useAction();
  const [addOpen, setAddOpen] = useState(false);
  const [mode, setMode] = useState("stdio");
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [url, setUrl] = useState("");

  async function submitAdd() {
    if (!name.trim()) {
      action.fail(t("请填写服务名称"));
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
      t("已添加 MCP 服务")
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

  async function toggleServer(server: McpServer, enabled: boolean) {
    const result = await action.run(
      () => client.setMcpServerEnabled(server.name, enabled),
      enabled
        ? t("已启用「{name}」", { name: server.name })
        : t("已停用「{name}」", { name: server.name })
    );
    if (result.ok) {
      void servers.reload();
      void tools.reload();
    }
  }

  async function removeServer(serverName: string) {
    const result = await action.run(
      () => client.removeMcpServer(serverName),
      t("已移除「{name}」", { name: serverName })
    );
    if (result.ok) {
      void servers.reload();
      void tools.reload();
    }
  }

  return (
    <div className="skills-stack">
      <div className="skills-toolbar">
        <div className="skills-toolbar-main">
          <span className="skills-icon-tile skills-tile-teal">
            <IconServer size="large" />
          </span>
          <div className="skills-toolbar-copy">
            <Typography.Text strong className="skills-toolbar-title">
              {t("MCP 扩展")}
            </Typography.Text>
            <Typography.Text type="tertiary" size="small">
              {t("连接外部 MCP 工具服务，扩展助手的读写能力。")}
            </Typography.Text>
          </div>
        </div>
        <Space wrap>
          <Button
            size="small"
            icon={<IconRefresh />}
            onClick={() => {
              void servers.reload();
              void tools.reload();
            }}
          >
            {t("刷新")}
          </Button>
          <Button
            size="small"
            theme="solid"
            type="primary"
            icon={<IconPlus />}
            onClick={() => setAddOpen(true)}
          >
            {t("添加服务")}
          </Button>
        </Space>
      </div>
      <Feedback message={action.message} error={action.error} />
      <Loaded loader={servers} label={t("MCP 服务")}>
        {(data) => {
          const list = data.servers ?? [];
          if (list.length === 0) {
            return (
              <div className="skills-empty-panel">
                <Empty
                  image={
                    <span className="skills-icon-tile is-lg skills-tile-teal">
                      <IconServer size="extra-large" />
                    </span>
                  }
                  description={t("尚未添加外部 MCP 服务。")}
                />
              </div>
            );
          }
          return (
            <div className="skills-list">
              {list.map((server) => {
                const status: ServerStatusMeta =
                  SERVER_STATUS_META[server.status ?? ""] ??
                  (server.disabled
                    ? SERVER_STATUS_META.disabled!
                    : { label: server.status || "已配置", color: "blue" });
                return (
                  <div key={server.name} className="skills-row">
                    <span
                      className={`skills-icon-tile ${
                        server.disabled
                          ? "skills-tile-muted"
                          : "skills-tile-teal"
                      }`}
                    >
                      <IconServer size="large" />
                    </span>
                    <div className="skills-row-main">
                      <div className="skills-row-title">
                        <Typography.Text strong>{server.name}</Typography.Text>
                        <Tag color={status.color} type="light" size="small">
                          {t(status.label)}
                        </Tag>
                      </div>
                      <Typography.Text
                        type="tertiary"
                        size="small"
                        className="st-mono skills-row-meta"
                      >
                        {server.url || server.command || t("本地服务")}
                      </Typography.Text>
                    </div>
                    <div className="skills-row-actions">
                      <Switch
                        checked={!server.disabled}
                        label={t("启用 MCP 服务 {name}", {
                          name: server.name,
                        })}
                        disabled={action.busy}
                        onChange={(next) => void toggleServer(server, next)}
                      />
                      <span className="skills-row-divider" aria-hidden="true" />
                      <ConfirmButton
                        label={t("移除")}
                        confirmLabel={t("确认移除")}
                        disabled={action.busy}
                        onConfirm={() => void removeServer(server.name)}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          );
        }}
      </Loaded>

      <Loaded loader={tools} label={t("已发现工具")}>
        {(data) => {
          const list = data.tools ?? [];
          if (list.length === 0) return null;
          return (
            <div className="skills-tools-card">
              <div className="skills-tools-head">
                <IconWrench size="small" />
                <Typography.Text strong>
                  {t("已接入工具（{count}）", { count: list.length })}
                </Typography.Text>
              </div>
              <div className="skills-tool-chips">
                {list.map((tool) => (
                  <Tag key={tool.name} type="light" color="cyan" size="small">
                    {tool.name}
                  </Tag>
                ))}
              </div>
            </div>
          );
        }}
      </Loaded>

      <Modal
        title={t("添加 MCP 扩展服务")}
        visible={addOpen}
        onOk={() => void submitAdd()}
        onCancel={() => setAddOpen(false)}
        okText={t("添加")}
        cancelText={t("取消")}
        confirmLoading={action.busy}
      >
        <div className="st-form">
          <Field label={t("服务名称")} required>
            <Input
              value={name}
              placeholder={t("例如：github")}
              onChange={(next) => setName(next)}
            />
          </Field>
          <Field label={t("连接方式")}>
            <Select
              style={{ width: "100%" }}
              value={mode}
              optionList={[
                { value: "stdio", label: t("本地命令行（Stdio）") },
                { value: "http", label: t("远程地址（Streamable HTTP）") },
              ]}
              onChange={(next) => setMode(String(next))}
            />
          </Field>
          {mode === "http" ? (
            <Field label={t("服务地址")} required>
              <Input
                value={url}
                placeholder="https://example.com/mcp"
                onChange={(next) => setUrl(next)}
              />
            </Field>
          ) : (
            <>
              <Field label={t("启动命令")} required>
                <Input
                  value={command}
                  placeholder={t("例如：npx")}
                  onChange={(next) => setCommand(next)}
                />
              </Field>
              <Field
                label={t("命令参数")}
                hint={t("每行一个参数，也可以直接用空格分隔。")}
              >
                <TextArea
                  autosize={{ minRows: 2, maxRows: 8 }}
                  value={argsText}
                  placeholder={t(
                    "例如：\n-y\n@modelcontextprotocol/server-memory"
                  )}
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

interface RemoteSkillHit {
  id: string;
  name: string;
  skillId: string;
  description?: string;
  source: string;
  path?: string;
  installs?: number;
  url?: string;
}

const STORE_HOT_TOPICS = [
  "docker",
  "react",
  "ffmpeg",
  "python",
  "git",
  "typescript",
];

const STORE_ACCENT_COUNT = 6;

/** Stable accent class for a store source, so cards keep their color. */
function storeAccentClass(source: string): string {
  let hash = 0;
  for (let index = 0; index < source.length; index += 1) {
    hash = (hash * 31 + source.charCodeAt(index)) >>> 0;
  }
  return `skills-accent-${hash % STORE_ACCENT_COUNT}`;
}

function RemoteSkillDirectory({
  client,
  onInstalled,
}: {
  client: AgentClient;
  onInstalled: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const action = useAction();
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<RemoteSkillHit[]>([]);
  const [searched, setSearched] = useState(false);
  const [searching, setSearching] = useState(false);
  const [installingId, setInstallingId] = useState("");

  async function search(event?: React.FormEvent, overrideQuery?: string) {
    event?.preventDefault();
    const trimmed = (overrideQuery ?? query).trim();
    if (trimmed.length < 2) {
      action.fail(t("请至少输入 2 个字符进行搜索。"));
      return;
    }
    setSearching(true);
    action.fail("");
    try {
      const data = (await client.searchSkillDirectory(trimmed, 20)) as {
        hits?: RemoteSkillHit[];
      };
      setHits(Array.isArray(data?.hits) ? data.hits : []);
      setSearched(true);
    } catch (error) {
      action.fail(connectionError(error));
    } finally {
      setSearching(false);
    }
  }

  async function install(hit: RemoteSkillHit) {
    setInstallingId(hit.id);
    try {
      const result = await action.run(
        () =>
          client.installRemoteSkill({
            source: hit.source,
            path: hit.path,
            name: hit.skillId,
          }),
        t("已安装技能「{name}」", { name: hit.name })
      );
      if (result.ok) {
        onInstalled();
      }
    } finally {
      setInstallingId("");
    }
  }

  return (
    <div className="skills-stack">
      <Feedback message={action.message} error={action.error} />

      <div className="skills-store-hero">
        <div className="skills-store-intro">
          <span className="skills-icon-tile skills-tile-blue">
            <IconGlobe size="large" />
          </span>
          <div className="skills-toolbar-copy">
            <Typography.Text strong className="skills-toolbar-title">
              {t("远程技能商店")}
            </Typography.Text>
            <Typography.Text type="tertiary" size="small">
              {t(
                "从 skills.sh 与 GitHub 仓库发现社区技能并一键导入到当前 Core 工作区。"
              )}
            </Typography.Text>
          </div>
        </div>
        <form className="skills-store-search" onSubmit={(e) => void search(e)}>
          <Input
            prefix={<IconSearch />}
            showClear
            value={query}
            placeholder={t("搜索 skills.sh（例如：docker、react、ffmpeg）")}
            disabled={searching}
            onChange={setQuery}
          />
          <Button
            htmlType="submit"
            theme="solid"
            type="primary"
            loading={searching}
            disabled={!query.trim()}
          >
            {t("搜索")}
          </Button>
        </form>
        <div className="skills-store-topics">
          <Typography.Text type="tertiary" size="small">
            {t("热门搜索")}
          </Typography.Text>
          {STORE_HOT_TOPICS.map((topic) => {
            const active = query.trim().toLowerCase() === topic;
            return (
              <button
                key={topic}
                type="button"
                className={`skills-topic-pill${active ? " is-active" : ""}`}
                disabled={searching}
                aria-pressed={active}
                onClick={() => {
                  setQuery(topic);
                  void search(undefined, topic);
                }}
              >
                {topic}
              </button>
            );
          })}
        </div>
      </div>

      {hits.length > 0 ? (
        <div className="skills-store-grid">
          {hits.map((hit) => (
            <div key={hit.id} className="skills-store-card">
              <div className="skills-store-card-head">
                <span
                  className={`skills-icon-tile ${storeAccentClass(hit.source)}`}
                >
                  <IconPackage size="large" />
                </span>
                <div className="skills-store-card-title">
                  <Typography.Text strong className="skills-store-name">
                    {hit.name}
                  </Typography.Text>
                  <Tag size="small" type="ghost" className="skills-source-chip">
                    <span className="skills-source-chip-inner">
                      <IconGlobe size="extra-small" />
                      <span className="skills-source-chip-text">
                        {hit.source}
                      </span>
                    </span>
                  </Tag>
                </div>
              </div>
              {hit.description ? (
                <Typography.Text
                  type="secondary"
                  size="small"
                  className="skills-store-desc"
                >
                  {hit.description}
                </Typography.Text>
              ) : null}
              <div className="skills-store-footer">
                {typeof hit.installs === "number" ? (
                  <span className="skills-store-meta">
                    <IconDownload size="small" />
                    {t("{count} 次安装", { count: hit.installs })}
                  </span>
                ) : null}
                <div className="skills-store-actions">
                  {hit.url ? (
                    <Button
                      size="small"
                      icon={<IconExternalLink />}
                      onClick={() => window.open(hit.url, "_blank", "noopener")}
                    >
                      {t("详情")}
                    </Button>
                  ) : null}
                  <Button
                    size="small"
                    theme="solid"
                    type="primary"
                    loading={installingId === hit.id}
                    disabled={Boolean(installingId) || action.busy}
                    onClick={() => void install(hit)}
                  >
                    {t("安装")}
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : searched && !searching ? (
        <div className="skills-empty-panel">
          <Empty description={t("未找到匹配的远程技能。")} />
        </div>
      ) : !searching ? (
        <div className="skills-empty-panel">
          <Empty
            image={
              <span className="skills-icon-tile is-lg skills-tile-blue">
                <IconSearch size="extra-large" />
              </span>
            }
            description={t("输入关键词或点击上方热门标签搜索社区技能")}
          />
        </div>
      ) : null}
    </div>
  );
}

export function Skills({
  client,
  bodyProps,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
}): React.JSX.Element {
  const { t } = useI18n();
  const [tab, setTab] = useState("skills");
  const [refreshKey, setRefreshKey] = useState(0);
  return (
    <SemiSurface bodyProps={bodyProps} className="settings-root skills-app">
      <Tabs
        type="line"
        activeKey={tab}
        onChange={(key) => setTab(key)}
        className="st-tabs-root"
      >
        <TabPane tab={t("技能")} itemKey="skills">
          <SkillsList client={client} refreshKey={refreshKey} />
        </TabPane>
        <TabPane tab={t("远程技能商店")} itemKey="directory">
          <RemoteSkillDirectory
            client={client}
            onInstalled={() => setRefreshKey((k) => k + 1)}
          />
        </TabPane>
        <TabPane tab={t("MCP 扩展")} itemKey="mcp">
          <McpList client={client} />
        </TabPane>
      </Tabs>
    </SemiSurface>
  );
}

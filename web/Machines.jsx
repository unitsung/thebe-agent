import React, { useState } from "react";
import {
  Button,
  Empty,
  IconRefresh,
  Input,
  Modal,
  Select,
  Space,
  Tag,
  TextArea,
  Typography,
} from "./semi/index.js";
import { SemiSurface } from "./semi/SemiSurface.jsx";
import { formatTimestamp } from "./settings/model.js";
import {
  Feedback,
  Field,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "./settings/ui.jsx";
import "./machine-services.css";

const SOURCES = { env: "环境变量", config: "Core 配置", unknown: "来源未知" };
const KINDS = {
  containers: "容器",
  mcp: "MCP",
  openapi: "OpenAPI",
  storage: "存储",
};
const CONNECTIONS = {
  arcane: "Arcane",
  docker_proxy: "Docker 代理",
  stdio: "本机进程",
  http: "HTTP",
  openapi: "OpenAPI",
  local: "本机目录",
  openlist: "OpenList",
  webdav: "WebDAV",
};
const STATUSES = {
  unchecked: ["未检查", "grey"],
  disabled: ["已停用", "grey"],
  online: ["可用", "green"],
  unauthorized: ["凭据被拒绝", "red"],
  offline: ["服务离线", "orange"],
  error: ["检查失败", "red"],
  no_schema: ["未找到 API 文档", "amber"],
};

export function Machines({ client, bodyProps, onOpenMcp }) {
  const loader = useLoader(() => client.listMachineServices());
  const action = useAction();
  const [assigning, setAssigning] = useState(null);
  const [checking, setChecking] = useState("");
  const [storageId, setStorageId] = useState(null);
  const groups = new Map();
  for (const service of loader.data?.services ?? []) {
    const group = groups.get(service.machine) ?? [];
    group.push(service);
    groups.set(service.machine, group);
  }
  const groupNames = [...groups.keys()].sort((left, right) =>
    left === null ? 1 : right === null ? -1 : left.localeCompare(right)
  );

  async function check(service) {
    setChecking(service.id);
    try {
      const result = await action.run(() =>
        client.checkMachineService(service.id)
      );
      if (result.ok) await loader.reload();
    } finally {
      setChecking("");
    }
  }

  async function assign() {
    const result = await action.run(
      () => client.assignMachineService(assigning.id, assigning.name),
      "已保存机器名称"
    );
    if (result.ok) {
      setAssigning(null);
      await loader.reload();
    }
  }

  async function toggleMcp(service) {
    const result = await action.run(
      () => client.setMcpServerEnabled(service.integrationId, service.disabled),
      service.disabled ? "已启用 MCP" : "已停用 MCP"
    );
    if (result.ok) await loader.reload();
  }

  return (
    <SemiSurface
      bodyProps={bodyProps}
      className="panel-scroll machine-services"
    >
      <div className="panel-heading">
        <Typography.Title heading={4} component="h2" style={{ margin: 0 }}>
          机器与服务
        </Typography.Title>
        <Space wrap>
          <Button onClick={() => setStorageId("")}>添加存储</Button>
          {onOpenMcp ? <Button onClick={onOpenMcp}>管理 MCP</Button> : null}
          <Button
            icon={<IconRefresh />}
            loading={loader.status === "loading"}
            onClick={() => void loader.reload()}
          >
            刷新列表
          </Button>
        </Space>
      </div>
      <Feedback error={action.error} message={action.message} />
      <Loaded loader={loader} label="机器与服务">
        {() =>
          groupNames.length ? (
            groupNames.map((name) => (
              <Section
                key={name === null ? "unassigned" : `machine:${name}`}
                title={name ?? "未分组的服务"}
              >
                {groups.get(name).map((service) => (
                  <ServiceRow
                    key={service.id}
                    service={service}
                    busy={action.busy}
                    checking={checking === service.id}
                    onCheck={() => void check(service)}
                    onAssign={() =>
                      setAssigning({
                        id: service.id,
                        name: service.machine ?? "",
                      })
                    }
                    onToggleMcp={() => void toggleMcp(service)}
                    onEditStorage={() => setStorageId(service.integrationId)}
                  />
                ))}
              </Section>
            ))
          ) : (
            <Empty description="Core 还没有配置容器、MCP、OpenAPI 或存储连接。" />
          )
        }
      </Loaded>
      {assigning ? (
        <Modal
          visible
          title="设置机器名称"
          okText="保存"
          cancelText="取消"
          confirmLoading={action.busy}
          onOk={() => void assign()}
          onCancel={() => setAssigning(null)}
        >
          <Field
            label="机器名称"
            hint="同一台机器上的服务可使用相同名称。留空取消分组。"
          >
            <Input
              maxLength={80}
              value={assigning.name}
              onChange={(name) => setAssigning({ ...assigning, name })}
            />
          </Field>
          <Feedback error={action.error} />
        </Modal>
      ) : null}
      {storageId !== null ? (
        <StorageEditor
          client={client}
          id={storageId}
          onClose={() => setStorageId(null)}
          onSaved={async () => {
            setStorageId(null);
            await loader.reload();
          }}
        />
      ) : null}
    </SemiSurface>
  );
}

function ServiceRow({
  service,
  busy,
  checking,
  onCheck,
  onAssign,
  onToggleMcp,
  onEditStorage,
}) {
  const { kind, check } = service;
  const status = service.disabled ? "disabled" : (check?.status ?? "unchecked");
  const [label, color] = STATUSES[status] ?? STATUSES.unchecked;
  const title =
    kind === "containers" ? CONNECTIONS[service.via] : service.integrationId;
  return (
    <article className="machine-service">
      <div className="machine-service-top">
        <Space wrap>
          <Typography.Text strong>{title}</Typography.Text>
          <Tag type="light">{KINDS[kind]}</Tag>
          <Tag type="light" color={color}>
            {kind === "openapi" && status === "online" ? "API 文档可读" : label}
          </Tag>
        </Space>
        <Space wrap>
          <Button size="small" onClick={onAssign} disabled={busy}>
            设置机器
          </Button>
          {kind === "mcp" ? (
            <Button size="small" onClick={onToggleMcp} disabled={busy}>
              {service.disabled ? "启用" : "停用"}
            </Button>
          ) : null}
          {kind === "storage" && service.source === "config" ? (
            <Button size="small" onClick={onEditStorage} disabled={busy}>
              编辑
            </Button>
          ) : null}
          {service.canCheck ? (
            <Button
              size="small"
              onClick={onCheck}
              loading={checking}
              disabled={busy}
            >
              检查
            </Button>
          ) : null}
        </Space>
      </div>
      <dl className="machine-service-meta">
        <div>
          <dt>连接</dt>
          <dd>{CONNECTIONS[service.via] ?? service.via}</dd>
        </div>
        <div>
          <dt>配置来源</dt>
          <dd>
            {SOURCES[service.source]}
            {service.restartRequired ? "（修改后重启 Core）" : ""}
          </dd>
        </div>
        <div>
          <dt>最近检查</dt>
          <dd>{check ? formatTimestamp(check.checkedAt) : "—"}</dd>
        </div>
      </dl>
      {Array.isArray(check?.containers) ? (
        <details>
          <summary>容器（{check.containers.length}）</summary>
          <ul>
            {check.containers.map((container) => (
              <li key={container.id}>
                {container.name} · {container.state}
                {container.health ? ` · ${container.health}` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {typeof check?.entryCount === "number" ? (
        <Typography.Text type="tertiary" size="small">
          根目录 {check.entryCount} 个条目
        </Typography.Text>
      ) : null}
      {check?.capabilities?.length ? (
        <details>
          <summary>
            {kind === "openapi" ? "已发现操作" : "可用能力"}（
            {check.operationCount ?? check.capabilities.length}）
          </summary>
          <ul>
            {check.capabilities.map((capability) => (
              <li key={capability}>
                <code>{capability}</code>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </article>
  );
}

function StorageEditor({ client, id, onClose, onSaved }) {
  const loader = useLoader(() => client.getStorageSettings());
  const action = useAction();
  const [draft, setDraft] = useState(null);
  const original = loader.data?.backends.find((backend) => backend.id === id);
  const form = {
    id: original?.id ?? "",
    type: original?.type ?? "local",
    address: original?.baseUrl ?? original?.url ?? "",
    roots: original?.roots?.join("\n") ?? "",
    username: original?.username ?? "",
    password: "",
    token: "",
    ...draft,
  };
  const canSave =
    loader.status === "ready" &&
    loader.data.source !== "env" &&
    !loader.data.issues?.length &&
    (!id || original);
  const edit = (field, value) =>
    setDraft((prior) => ({ ...prior, [field]: value }));

  async function save() {
    const backend = { id: form.id.trim(), type: form.type };
    if (form.type === "local") {
      backend.roots = form.roots
        .split("\n")
        .map((root) => root.trim())
        .filter(Boolean);
    } else {
      backend[form.type === "openlist" ? "baseUrl" : "url"] =
        form.address.trim();
      if (form.token) backend.token = form.token;
      if (form.type === "webdav") {
        if (form.username) backend.username = form.username;
        if (form.password) backend.password = form.password;
      }
    }
    const current = loader.data;
    if (!id && current.backends.some((item) => item.id === backend.id)) {
      action.fail("该存储标识已存在。");
      return;
    }
    const backends = id
      ? current.backends.map((item) =>
          item.id === backend.id ? backend : item
        )
      : [...current.backends, backend];
    const result = await action.run(() =>
      client.putStorageSettings({ backends, revision: current.revision })
    );
    if (result.ok) await onSaved();
  }

  return (
    <Modal
      visible
      title={id ? "编辑存储" : "添加存储"}
      okText="保存"
      cancelText="取消"
      confirmLoading={action.busy}
      okButtonProps={{ disabled: !canSave }}
      onCancel={onClose}
      onOk={() => void save()}
    >
      <Loaded loader={loader} label="存储配置">
        {(data) => {
          if (data.source === "env")
            return (
              <p>
                此 Core 使用环境变量提供存储。请在部署配置中修改后重启 Core。
              </p>
            );
          if (data.issues?.length)
            return <p>Core 存储配置含有无效项目。请先修复 Core 配置再保存。</p>;
          if (id && !original) return <p>此存储连接已移除。</p>;
          return (
            <div className="st-form">
              <Field label="标识" required>
                <Input
                  value={form.id}
                  disabled={Boolean(id)}
                  onChange={(value) => edit("id", value)}
                />
              </Field>
              <Field label="类型">
                <Select
                  value={form.type}
                  disabled={Boolean(id)}
                  onChange={(value) => edit("type", value)}
                  optionList={["local", "openlist", "webdav"].map((value) => ({
                    value,
                    label: CONNECTIONS[value],
                  }))}
                />
              </Field>
              {form.type === "local" ? (
                <Field label="Core 上的绝对目录，每行一个" required>
                  <TextArea
                    rows={3}
                    value={form.roots}
                    onChange={(value) => edit("roots", value)}
                  />
                </Field>
              ) : (
                <>
                  <Field label="服务 URL" required>
                    <Input
                      value={form.address}
                      onChange={(value) => edit("address", value)}
                    />
                  </Field>
                  {form.type === "webdav" ? (
                    <>
                      <Field label="用户名">
                        <Input
                          value={form.username}
                          onChange={(value) => edit("username", value)}
                        />
                      </Field>
                      <Field
                        label="密码"
                        hint={
                          original?.hasPassword
                            ? "留空保留已保存密码。"
                            : undefined
                        }
                      >
                        <Input
                          mode="password"
                          value={form.password}
                          onChange={(value) => edit("password", value)}
                        />
                      </Field>
                    </>
                  ) : null}
                  <Field
                    label="令牌"
                    hint={
                      original?.hasToken ? "留空保留已保存令牌。" : undefined
                    }
                  >
                    <Input
                      mode="password"
                      value={form.token}
                      onChange={(value) => edit("token", value)}
                    />
                  </Field>
                </>
              )}
              <Feedback error={action.error} />
            </div>
          );
        }}
      </Loaded>
    </Modal>
  );
}

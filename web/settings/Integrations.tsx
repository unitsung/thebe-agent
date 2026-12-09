import React, { useState } from "react";
import {
  Banner,
  Button,
  Collapse,
  IconClapperboard,
  IconDownload,
  IconMusic,
  IconPlus,
  IconSearch,
  IconServer,
  Input,
  Space,
  Tag,
  TextArea,
  Typography,
} from "../semi/index.ts";
import { useI18n } from "../i18n/index.ts";
import type { AgentClient } from "../lib/agent-client.ts";
import { ServiceIcon } from "./service-icons.tsx";
import {
  ConfirmButton,
  DialogForm,
  Feedback,
  Field,
  Loaded,
  RestartCoreButton,
  Section,
  useAction,
  useLoader,
} from "./ui.tsx";

interface ServiceApiView {
  id: string;
  baseURL: string;
  openapiPath?: string;
  openapiURL?: string;
  headerNames?: string[];
  headersEnv?: Record<string, string>;
  resourceKinds?: string[];
  readOperations?: string[];
  readMethods?: string[];
}

interface IntegrationsData {
  path?: string;
  source?: "config" | "env" | "none";
  revision: string;
  issues?: string[];
  serviceSources: Record<string, "config" | "env" | "none">;
  services: {
    qbittorrent?: { baseUrl: string; username?: string; hasPassword: boolean };
    aria2?: { baseUrl: string; hasSecret: boolean };
    prowlarr?: { baseUrl: string; hasApiKey: boolean };
    cloudsaver?: {
      baseUrl: string;
      username?: string;
      hasPassword: boolean;
      hasToken: boolean;
    };
    webSearch?: { endpoint: string };
    sqmusic?: { baseUrl: string; username?: string; hasPassword: boolean };
    netease?: { baseUrl: string };
    autobangumi?: {
      baseUrl: string;
      username?: string;
      hasPassword: boolean;
      hasToken: boolean;
    };
    qmediasync?: {
      baseUrl: string;
      username?: string;
      hasPassword: boolean;
      hasToken: boolean;
    };
    quarkAutoSave?: { baseUrl: string; hasToken: boolean };
    radarr?: { baseUrl: string; hasApiKey: boolean };
    sonarr?: { baseUrl: string; hasApiKey: boolean };
    seerr?: { baseUrl: string; hasApiKey: boolean };
    proxmox?: { baseUrl: string; tokenId?: string; hasApiKey: boolean };
    portainer?: { baseUrl: string; hasApiKey: boolean };
    beszel?: { baseUrl: string; hasApiKey: boolean };
    unifi?: { baseUrl: string; hasApiKey: boolean };
    pihole?: { baseUrl: string; hasApiKey: boolean };
    adguard?: { baseUrl: string; username?: string; hasPassword: boolean };
    serviceApis: ServiceApiView[];
  };
}

type FieldKind = "url" | "text" | "password";

interface ServiceFieldSpec {
  key: string;
  label: string;
  kind: FieldKind;
  placeholder?: string;
  hasKey?: string;
  required?: boolean;
}

interface ServiceCardSpec {
  id: keyof IntegrationsData["services"];
  title: string;
  hint: string;
  fields: ServiceFieldSpec[];
}

const SERVICE_GROUPS: Array<{
  key: string;
  title: string;
  icon: typeof IconDownload;
  rgb: string;
  items: ServiceCardSpec[];
}> = [
  {
    key: "downloaders",
    title: "下载引擎",
    icon: IconDownload,
    rgb: "37 99 235",
    items: [
      {
        id: "qbittorrent",
        title: "qBittorrent",
        hint: "管理磁力链与种子下载任务，支持 Web API v4/v5。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:8080",
            required: true,
          },
          { key: "username", label: "用户名", kind: "text" },
          {
            key: "password",
            label: "密码",
            kind: "password",
            hasKey: "hasPassword",
          },
        ],
      },
      {
        id: "aria2",
        title: "aria2 (JSON-RPC)",
        hint: "处理 HTTP(S)/FTP/SFTP 直链下载。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:6800",
            required: true,
          },
          {
            key: "secret",
            label: "RPC 密钥",
            kind: "password",
            hasKey: "hasSecret",
          },
        ],
      },
    ],
  },
  {
    key: "search-cloud",
    title: "资源搜索与网盘",
    icon: IconSearch,
    rgb: "2 132 199",
    items: [
      {
        id: "prowlarr",
        title: "Prowlarr",
        hint: "聚合索引站资源搜索（电影、剧集、音乐、动漫等）。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:9696",
            required: true,
          },
          {
            key: "apiKey",
            label: "API Key",
            kind: "password",
            hasKey: "hasApiKey",
          },
        ],
      },
      {
        id: "cloudsaver",
        title: "CloudSaver",
        hint: "网盘资源搜索、豆瓣热门与 115 / 夸克分享转存。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:8008",
            required: true,
          },
          { key: "username", label: "用户名（可选）", kind: "text" },
          {
            key: "password",
            label: "密码（可选）",
            kind: "password",
            hasKey: "hasPassword",
          },
          {
            key: "token",
            label: "访问令牌（可选）",
            kind: "password",
            hasKey: "hasToken",
          },
        ],
      },
      {
        id: "webSearch",
        title: "SearXNG 网页搜索",
        hint: "为对话与研究提供隐私友好的网页搜索（需启用 JSON 输出）。",
        fields: [
          {
            key: "endpoint",
            label: "SearXNG URL",
            kind: "url",
            placeholder: "http://127.0.0.1:8080",
            required: true,
          },
        ],
      },
    ],
  },
  {
    key: "music",
    title: "音乐服务",
    icon: IconMusic,
    rgb: "219 39 119",
    items: [
      {
        id: "sqmusic",
        title: "SQMusic",
        hint: "无损音乐多平台搜索与下载队列。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:8081",
            required: true,
          },
          { key: "username", label: "用户名", kind: "text" },
          {
            key: "password",
            label: "密码",
            kind: "password",
            hasKey: "hasPassword",
          },
        ],
      },
      {
        id: "netease",
        title: "网易云音乐 API",
        hint: "只读曲库检索、歌词、评论与歌单查看（NeteaseCloudMusicApi）。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:3000",
            required: true,
          },
        ],
      },
    ],
  },
  {
    key: "personal",
    title: "媒体订阅服务",
    icon: IconClapperboard,
    rgb: "147 51 234",
    items: [
      {
        id: "autobangumi",
        title: "AutoBangumi",
        hint: "番剧 RSS 自动追番与订阅管理。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:7892",
            required: true,
          },
          { key: "username", label: "用户名", kind: "text" },
          {
            key: "password",
            label: "密码",
            kind: "password",
            hasKey: "hasPassword",
          },
          {
            key: "token",
            label: "访问令牌（可选）",
            kind: "password",
            hasKey: "hasToken",
          },
        ],
      },
      {
        id: "qmediasync",
        title: "QMediaSync",
        hint: "115 / 网盘媒体库 STRM 目录同步触发。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:12333",
            required: true,
          },
          { key: "username", label: "用户名", kind: "text" },
          {
            key: "password",
            label: "密码",
            kind: "password",
            hasKey: "hasPassword",
          },
          {
            key: "token",
            label: "访问令牌（可选）",
            kind: "password",
            hasKey: "hasToken",
          },
        ],
      },
      {
        id: "quarkAutoSave",
        title: "Quark Auto Save",
        hint: "夸克网盘定时自动转存任务管理。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:5005",
            required: true,
          },
          {
            key: "token",
            label: "访问令牌",
            kind: "password",
            hasKey: "hasToken",
          },
        ],
      },
      {
        id: "radarr",
        title: "Radarr",
        hint: "电影检索与入库下载请求。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:7878",
            required: true,
          },
          {
            key: "apiKey",
            label: "API Key",
            kind: "password",
            hasKey: "hasApiKey",
          },
        ],
      },
      {
        id: "sonarr",
        title: "Sonarr",
        hint: "剧集检索与追剧入库请求。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:8989",
            required: true,
          },
          {
            key: "apiKey",
            label: "API Key",
            kind: "password",
            hasKey: "hasApiKey",
          },
        ],
      },
      {
        id: "seerr",
        title: "Jellyseerr / Overseerr",
        hint: "统一的电影与剧集点播请求入口。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:5055",
            required: true,
          },
          {
            key: "apiKey",
            label: "API Key",
            kind: "password",
            hasKey: "hasApiKey",
          },
        ],
      },
    ],
  },
  {
    key: "homelab",
    title: "基础设施与网络运维",
    icon: IconServer,
    rgb: "13 148 136",
    items: [
      {
        id: "proxmox",
        title: "Proxmox VE",
        hint: "集群节点、QEMU 虚拟机与 LXC 容器状态总览。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "https://192.168.1.10:8006",
            required: true,
          },
          {
            key: "tokenId",
            label: "Token ID",
            kind: "text",
            placeholder: "root@pam!thebe",
          },
          {
            key: "apiKey",
            label: "Token Secret",
            kind: "password",
            hasKey: "hasApiKey",
          },
        ],
      },
      {
        id: "portainer",
        title: "Portainer",
        hint: "容器环境、Compose Stacks 启停与镜像状态。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:9000",
            required: true,
          },
          {
            key: "apiKey",
            label: "API Key",
            kind: "password",
            hasKey: "hasApiKey",
          },
        ],
      },
      {
        id: "beszel",
        title: "Beszel",
        hint: "轻量服务器 CPU、内存、磁盘、网络与温度监控。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:8090",
            required: true,
          },
          {
            key: "apiKey",
            label: "Token (可选)",
            kind: "password",
            hasKey: "hasApiKey",
          },
        ],
      },
      {
        id: "unifi",
        title: "UniFi Network",
        hint: "路由/AP 在线状态、WAN 健康与客户端统计。",
        fields: [
          {
            key: "baseUrl",
            label: "控制器 URL",
            kind: "url",
            placeholder: "https://192.168.1.1",
            required: true,
          },
          {
            key: "apiKey",
            label: "API Key",
            kind: "password",
            hasKey: "hasApiKey",
          },
        ],
      },
      {
        id: "pihole",
        title: "Pi-hole",
        hint: "DNS 拦截状态查询与临时暂停过滤。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:80",
            required: true,
          },
          {
            key: "apiKey",
            label: "API Key / SID",
            kind: "password",
            hasKey: "hasApiKey",
          },
        ],
      },
      {
        id: "adguard",
        title: "AdGuard Home",
        hint: "AdGuard Home 保护状态查询与限时暂停。",
        fields: [
          {
            key: "baseUrl",
            label: "服务 URL",
            kind: "url",
            placeholder: "http://127.0.0.1:3000",
            required: true,
          },
          { key: "username", label: "用户名", kind: "text" },
          {
            key: "password",
            label: "密码",
            kind: "password",
            hasKey: "hasPassword",
          },
        ],
      },
    ],
  },
];

const SOURCE_TAG: Record<
  "config" | "env" | "none",
  { label: string; color: "green" | "blue" | "grey" }
> = {
  config: { label: "已配置", color: "green" },
  env: { label: "环境变量", color: "blue" },
  none: { label: "未配置", color: "grey" },
};

function ServiceConfigCard({
  spec,
  data,
  client,
  onSaved,
}: {
  spec: ServiceCardSpec;
  data: IntegrationsData;
  client: AgentClient;
  onSaved: (next: IntegrationsData) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const action = useAction();
  const current = (data.services[spec.id] ?? {}) as Record<string, unknown>;
  const source = data.serviceSources[spec.id] ?? "none";
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [probeResult, setProbeResult] = useState<{
    ok: boolean;
    detail: string;
  } | null>(null);

  function fieldValue(field: ServiceFieldSpec): string {
    if (Object.hasOwn(draft, field.key)) return draft[field.key] ?? "";
    if (field.kind === "password") return "";
    const existing = current[field.key];
    return typeof existing === "string" ? existing : "";
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const payload: Record<string, string> = {};
    for (const field of spec.fields) {
      const val = fieldValue(field).trim();
      if (field.required && !val) {
        action.fail(t("请填写 {label}", { label: t(field.label) }));
        return;
      }
      if (val) {
        payload[field.key] = val;
      }
    }
    const result = await action.run(
      () =>
        client.putIntegrationsSettings({
          revision: data.revision,
          services: { [spec.id]: payload },
        }),
      t("已保存 {name} 配置", { name: t(spec.title) })
    );
    if (result.ok && result.result) {
      setDraft({});
      setProbeResult(null);
      onSaved(result.result as IntegrationsData);
    }
  }

  async function clear() {
    const result = await action.run(
      () =>
        client.putIntegrationsSettings({
          revision: data.revision,
          services: { [spec.id]: null },
        }),
      t("已清除 {name} 的配置文件项", { name: t(spec.title) })
    );
    if (result.ok && result.result) {
      setDraft({});
      setProbeResult(null);
      onSaved(result.result as IntegrationsData);
    }
  }

  async function test() {
    setProbeResult(null);
    const result = await action.run(() =>
      client.testIntegration(String(spec.id))
    );
    if (result.ok && result.result) {
      const res = result.result as {
        ok: boolean;
        detail?: string;
        status?: string;
      };
      setProbeResult({
        ok: Boolean(res.ok),
        detail: res.detail ?? res.status ?? "",
      });
    }
  }

  const tagMeta = SOURCE_TAG[source];

  return (
    <div className="st-subpanel st-service-card">
      <div
        className="st-item-title"
        style={{ justifyContent: "space-between" }}
      >
        <Space wrap align="center">
          <ServiceIcon id={String(spec.id)} size={36} />
          <Typography.Text strong>{t(spec.title)}</Typography.Text>
          <Tag color={tagMeta.color} type="light">
            {t(tagMeta.label)}
          </Tag>
        </Space>
        <Space wrap>
          {source !== "none" ? (
            <Button
              size="small"
              loading={action.busy}
              onClick={() => void test()}
            >
              {t("测试连接")}
            </Button>
          ) : null}
          {source === "config" ? (
            <ConfirmButton
              label="清除配置"
              onConfirm={clear}
              disabled={action.busy}
            />
          ) : null}
        </Space>
      </div>
      <Typography.Text type="tertiary" size="small">
        {t(spec.hint)}
      </Typography.Text>
      <Feedback message={action.message} error={action.error} />
      {probeResult ? (
        <Banner
          fullMode={false}
          bordered
          closeIcon={null}
          type={probeResult.ok ? "success" : "warning"}
          description={
            probeResult.ok
              ? t("连接可用：{detail}", { detail: probeResult.detail })
              : t("连接检测未通过：{detail}", { detail: probeResult.detail })
          }
        />
      ) : null}
      <form className="st-form" onSubmit={save}>
        <div className="st-form-row">
          {spec.fields.map((field) => {
            const hasSaved = Boolean(field.hasKey && current[field.hasKey]);
            return (
              <Field
                key={field.key}
                label={t(field.label)}
                required={field.required}
                hint={hasSaved ? t("留空保留已保存凭据。") : undefined}
              >
                <Input
                  mode={field.kind === "password" ? "password" : undefined}
                  value={fieldValue(field)}
                  placeholder={field.placeholder}
                  disabled={action.busy}
                  onChange={(val) =>
                    setDraft((prev) => ({ ...prev, [field.key]: val }))
                  }
                />
              </Field>
            );
          })}
        </div>
        <div className="st-actions">
          <Button
            htmlType="submit"
            size="small"
            theme="solid"
            type="primary"
            loading={action.busy}
          >
            {t("保存")}
          </Button>
        </div>
      </form>
    </div>
  );
}

function OpenApiServicesSection({
  data,
  client,
  onSaved,
}: {
  data: IntegrationsData;
  client: AgentClient;
  onSaved: (next: IntegrationsData) => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const action = useAction();
  const [modalOpen, setModalOpen] = useState(false);
  const [id, setId] = useState("");
  const [baseURL, setBaseURL] = useState("");
  const [openapiPath, setOpenapiPath] = useState("/openapi.json");
  const [resourceKinds, setResourceKinds] = useState("");
  const [headersText, setHeadersText] = useState("");

  function openNew() {
    setId("");
    setBaseURL("");
    setOpenapiPath("/openapi.json");
    setResourceKinds("");
    setHeadersText("");
    setModalOpen(true);
  }

  async function saveNew() {
    const trimmedId = id.trim();
    const trimmedUrl = baseURL.trim();
    if (!trimmedId || !trimmedUrl) {
      action.fail(t("请填写服务标识和服务 URL。"));
      return;
    }
    const headers: Record<string, string> = {};
    for (const line of headersText.split("\n")) {
      const colon = line.indexOf(":");
      if (colon > 0) {
        const k = line.slice(0, colon).trim();
        const v = line.slice(colon + 1).trim();
        if (k && v) headers[k] = v;
      }
    }
    const nextItem = {
      id: trimmedId,
      baseURL: trimmedUrl,
      ...(openapiPath.trim() ? { openapiPath: openapiPath.trim() } : {}),
      ...(resourceKinds.trim()
        ? {
            resourceKinds: resourceKinds
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
          }
        : {}),
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
    };
    const nextList = [
      ...(data.services.serviceApis ?? []).filter(
        (item) => item.id !== trimmedId
      ),
      nextItem,
    ];
    const result = await action.run(
      () =>
        client.putIntegrationsSettings({
          revision: data.revision,
          services: { serviceApis: nextList },
        }),
      t("已添加 OpenAPI 服务")
    );
    if (result.ok && result.result) {
      setModalOpen(false);
      onSaved(result.result as IntegrationsData);
    }
  }

  async function remove(serviceId: string) {
    const nextList = (data.services.serviceApis ?? []).filter(
      (item) => item.id !== serviceId
    );
    const result = await action.run(
      () =>
        client.putIntegrationsSettings({
          revision: data.revision,
          services: { serviceApis: nextList },
        }),
      t("已移除 OpenAPI 服务")
    );
    if (result.ok && result.result) {
      onSaved(result.result as IntegrationsData);
    }
  }

  return (
    <Section
      title={t("通用 OpenAPI 服务")}
      hint={t(
        "通过 OpenAPI 文档接入自定义内部服务，为 Agent 提供只读发现与写入能力。"
      )}
      actions={
        <Button size="small" icon={<IconPlus />} onClick={openNew}>
          {t("添加服务")}
        </Button>
      }
    >
      <Feedback message={action.message} error={action.error} />
      {(data.services.serviceApis ?? []).length === 0 ? (
        <button
          type="button"
          className="st-service-empty"
          onClick={openNew}
          disabled={action.busy}
        >
          <span className="st-service-empty-icon" aria-hidden="true">
            <IconServer size="large" />
          </span>
          <span className="st-service-empty-title">
            {t("尚未配置通用 OpenAPI 服务。")}
          </span>
          <span className="st-service-empty-hint">
            {t("点此添加第一个内部服务，保存后会在这里显示专属图标。")}
          </span>
        </button>
      ) : (
        <ul className="st-list">
          {data.services.serviceApis.map((entry) => (
            <li key={entry.id} className="st-item">
              <div className="st-item-main">
                <div className="st-item-title">
                  <ServiceIcon id={`custom:${entry.id}`} size={34} />
                  <Typography.Text strong>{entry.id}</Typography.Text>
                  <Tag type="light">{entry.baseURL}</Tag>
                  {entry.openapiPath ? (
                    <Tag type="light">{entry.openapiPath}</Tag>
                  ) : null}
                </div>
                {entry.headerNames?.length ? (
                  <Typography.Text type="tertiary" size="small">
                    {t("请求头：{headers}", {
                      headers: entry.headerNames.join(", "),
                    })}
                  </Typography.Text>
                ) : null}
              </div>
              <div className="st-item-actions">
                <ConfirmButton
                  label="删除"
                  onConfirm={() => remove(entry.id)}
                  disabled={action.busy}
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      <DialogForm
        visible={modalOpen}
        title={t("添加 OpenAPI 服务")}
        onSubmit={() => void saveNew()}
        onCancel={() => setModalOpen(false)}
        footer={
          <>
            <Button
              htmlType="submit"
              theme="solid"
              type="primary"
              disabled={action.busy}
            >
              {t("保存")}
            </Button>
            <Button htmlType="button" onClick={() => setModalOpen(false)}>
              {t("取消")}
            </Button>
          </>
        }
      >
        <Feedback message={action.message} error={action.error} />
        <Field label={t("服务标识")} required>
          <Input value={id} placeholder="my-service" onChange={setId} />
        </Field>
        <Field label={t("服务 URL")} required>
          <Input
            value={baseURL}
            placeholder="http://192.168.1.10:8080"
            onChange={setBaseURL}
          />
        </Field>
        <Field label={t("OpenAPI 路径")}>
          <Input
            value={openapiPath}
            placeholder="/openapi.json"
            onChange={setOpenapiPath}
          />
        </Field>
        <Field label={t("关联资源类型（逗号分隔，可选）")}>
          <Input
            value={resourceKinds}
            placeholder="media-server, container"
            onChange={setResourceKinds}
          />
        </Field>
        <Field
          label={t("认证请求头（每行 Header: Value，可选）")}
          hint={t("凭据仅保存在 Core 配置文件，不会发送给模型。")}
        >
          <TextArea
            rows={3}
            value={headersText}
            placeholder={"X-API-Key: secret-value"}
            onChange={setHeadersText}
          />
        </Field>
      </DialogForm>
    </Section>
  );
}

export function IntegrationsTab({
  client,
}: {
  client: AgentClient;
}): React.JSX.Element {
  const { t } = useI18n();
  const loader = useLoader<IntegrationsData>(() =>
    client.getIntegrationsSettings()
  );
  const [restartMsg, setRestartMsg] = useState<{
    text: string;
    err?: boolean;
  } | null>(null);

  return (
    <div className="st-stack">
      <div className="panel-heading">
        <Typography.Text type="tertiary" size="small">
          {t(
            "在这里配置的连接信息会安全保存在 Core 配置文件中，所有凭据均在界面脱敏显示。部分 Agent 工具链在保存后需要重启或切换运行时才会重新装载。"
          )}
        </Typography.Text>
        <RestartCoreButton
          client={client}
          size="small"
          onRestarted={() => void loader.reload()}
          onStatus={(text, err) => setRestartMsg({ text, err })}
        />
      </div>
      {restartMsg ? (
        <Feedback
          message={restartMsg.err ? undefined : restartMsg.text}
          error={restartMsg.err ? restartMsg.text : undefined}
        />
      ) : null}
      <Loaded loader={loader} label={t("服务集成")}>
        {(data) => (
          <>
            {data.issues?.length ? (
              <Banner
                fullMode={false}
                bordered
                closeIcon={null}
                type="warning"
                description={data.issues.join("; ")}
              />
            ) : null}
            <Collapse
              defaultActiveKey={["downloaders", "search-cloud", "personal"]}
            >
              {SERVICE_GROUPS.map((group) => {
                const GroupIcon = group.icon;
                return (
                  <Collapse.Panel
                    key={group.key}
                    itemKey={group.key}
                    header={
                      <span className="st-service-group-head">
                        <span
                          className="st-service-group-icon"
                          style={
                            {
                              "--group-rgb": group.rgb,
                            } as React.CSSProperties
                          }
                          aria-hidden="true"
                        >
                          <GroupIcon size="small" />
                        </span>
                        <span>{t(group.title)}</span>
                      </span>
                    }
                  >
                    <div className="st-stack">
                      {group.items.map((spec) => (
                        <ServiceConfigCard
                          key={String(spec.id)}
                          spec={spec}
                          data={data}
                          client={client}
                          onSaved={(next) => loader.setData(next)}
                        />
                      ))}
                    </div>
                  </Collapse.Panel>
                );
              })}
            </Collapse>
            <OpenApiServicesSection
              data={data}
              client={client}
              onSaved={(next) => loader.setData(next)}
            />
          </>
        )}
      </Loaded>
    </div>
  );
}

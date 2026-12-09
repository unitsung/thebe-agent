import React, { useCallback, useEffect, useState } from "react";
import {
  Button,
  Empty,
  IconCopy,
  IconDelete,
  IconPlay,
  IconPlus,
  IconRefresh,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from "../semi/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import { connectionError, type AgentClient } from "../lib/agent-client.ts";
import { Feedback, Field, useAction } from "../settings/ui.tsx";

interface BackendItem {
  id: string;
  label: string;
  kind: "local" | "storage";
  canReadText: boolean;
  canWrite: boolean;
  canRemove: boolean;
}

interface FileEntryItem {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  modifiedAt?: string;
  previewKind?: "html" | "markdown" | "text";
}

interface FilePreviewData {
  backend: string;
  path: string;
  name: string;
  mimeType: string;
  previewKind: "html" | "markdown" | "text";
  size: number;
  truncated: boolean;
  content: string;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function Files({
  client,
  bodyProps,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
}): React.JSX.Element {
  const { t } = useI18n();
  const [backends, setBackends] = useState<BackendItem[]>([]);
  const [backend, setBackend] = useState("outputs");
  const [cwd, setCwd] = useState("/");
  const [entries, setEntries] = useState<FileEntryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [preview, setPreview] = useState<FilePreviewData | null>(null);
  const action = useAction();

  const loadDirectory = useCallback(
    async (targetBackend: string, targetPath: string, refresh = false) => {
      setLoading(true);
      setLoadError(null);
      try {
        const res = (await client.listFiles({
          backend: targetBackend,
          path: targetPath,
          refresh,
        })) as {
          backend: string;
          path: string;
          entries: FileEntryItem[];
        };
        setCwd(res.path || "/");
        setEntries(res.entries ?? []);
      } catch (error) {
        setLoadError(connectionError(error));
      } finally {
        setLoading(false);
      }
    },
    [client]
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const info = (await client.listFileBackends()) as {
          backends: BackendItem[];
        };
        if (!active) return;
        const list = info.backends ?? [];
        setBackends(list);
        const first = list[0]?.id ?? "outputs";
        setBackend(first);
        await loadDirectory(first, "/");
      } catch (error) {
        if (!active) return;
        setLoadError(connectionError(error));
        setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [client, loadDirectory]);

  const activeBackendInfo = backends.find((b) => b.id === backend);

  async function openPreview(entry: FileEntryItem) {
    await action.run(async () => {
      const data = (await client.readFileText(
        entry.path,
        backend
      )) as FilePreviewData;
      setPreview(data);
    });
  }

  async function createFolder() {
    const clean = newFolderName.trim().replace(/^\/+|\/+$/g, "");
    if (!clean) return;
    const nextPath = cwd === "/" ? `/${clean}` : `${cwd}/${clean}`;
    await action.run(async () => {
      await client.mkdirFiles(nextPath, backend);
      setMkdirOpen(false);
      setNewFolderName("");
      await loadDirectory(backend, cwd, true);
      return `${t("已新建目录")}: ${nextPath}`;
    });
  }

  async function removeEntry(entry: FileEntryItem) {
    await action.run(async () => {
      await client.removeFiles(cwd, [entry.name], backend, true);
      await loadDirectory(backend, cwd, true);
      return `${t("已删除")}: ${entry.name}`;
    });
  }

  const segments = cwd.split("/").filter(Boolean);

  return (
    <SemiSurface bodyProps={bodyProps} className="settings-root">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 12,
        }}
      >
        <div>
          <Typography.Title heading={5} style={{ margin: 0 }}>
            {t("文件与产物")}
          </Typography.Title>
          <Typography.Text type="tertiary" size="small">
            {t(
              "浏览 Core 输出目录 (outputs / PPT 幻灯片) 及已接入的 NAS 存储后端"
            )}
          </Typography.Text>
        </div>

        <Space wrap>
          <Select
            style={{ minWidth: 190 }}
            value={backend}
            optionList={backends.map((b) => ({ value: b.id, label: b.label }))}
            onChange={(v) => {
              const nextBackend = String(v);
              setBackend(nextBackend);
              void loadDirectory(nextBackend, "/");
            }}
          />
          <Button
            size="small"
            icon={<IconPlus />}
            onClick={() => setMkdirOpen(true)}
          >
            {t("新建目录")}
          </Button>
          <Button
            size="small"
            icon={<IconRefresh />}
            onClick={() => void loadDirectory(backend, cwd, true)}
          >
            {t("刷新")}
          </Button>
        </Space>
      </div>

      <Feedback error={action.error || loadError} status={action.status} />

      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 6,
          padding: "8px 10px",
          borderRadius: 8,
          background: "var(--semi-color-fill-0)",
          marginBottom: 12,
        }}
      >
        <Button
          size="small"
          type={cwd === "/" ? "primary" : "tertiary"}
          onClick={() => void loadDirectory(backend, "/")}
        >
          / ({backend})
        </Button>
        {segments.map((seg, i) => {
          const path = `/${segments.slice(0, i + 1).join("/")}`;
          const isLast = i === segments.length - 1;
          return (
            <React.Fragment key={path}>
              <Typography.Text type="tertiary">/</Typography.Text>
              <Button
                size="small"
                type={isLast ? "primary" : "tertiary"}
                onClick={() => void loadDirectory(backend, path)}
              >
                {seg}
              </Button>
            </React.Fragment>
          );
        })}
      </div>

      {loading ? (
        <div style={{ padding: 36, textAlign: "center" }}>
          <Spin />
        </div>
      ) : entries.length === 0 ? (
        <Empty
          title={t("当前目录为空")}
          description={t(
            "可以在插件中心生成一个示例 PPT，或让助手导出报告至此。"
          )}
        />
      ) : (
        <div style={{ display: "grid", gap: 6 }}>
          {entries.map((entry) => (
            <div
              key={entry.path}
              style={{
                padding: "9px 12px",
                borderRadius: 8,
                border: "1px solid var(--semi-color-border)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <Space wrap>
                  <Button
                    size="small"
                    type="tertiary"
                    onClick={() => {
                      if (entry.isDirectory) {
                        void loadDirectory(backend, entry.path);
                      } else if (
                        activeBackendInfo?.canReadText &&
                        entry.previewKind
                      ) {
                        void openPreview(entry);
                      }
                    }}
                  >
                    {entry.isDirectory
                      ? `📁 ${entry.name}`
                      : `📄 ${entry.name}`}
                  </Button>
                  {entry.previewKind === "html" ? (
                    <Tag size="small" color="cyan">
                      HTML / PPT
                    </Tag>
                  ) : entry.previewKind ? (
                    <Tag size="small">{entry.previewKind}</Tag>
                  ) : null}
                </Space>
                <div style={{ marginTop: 2, paddingLeft: 8 }}>
                  <Typography.Text size="small" type="tertiary">
                    {entry.isDirectory ? t("文件夹") : formatBytes(entry.size)}
                    {entry.modifiedAt
                      ? ` · ${new Date(entry.modifiedAt).toLocaleString()}`
                      : ""}
                  </Typography.Text>
                </div>
              </div>

              <Space>
                {!entry.isDirectory && activeBackendInfo?.canReadText ? (
                  <>
                    {entry.previewKind ? (
                      <Button
                        size="small"
                        icon={<IconPlay />}
                        onClick={() => void openPreview(entry)}
                      >
                        {entry.previewKind === "html"
                          ? t("幻灯片预览")
                          : t("查看内容")}
                      </Button>
                    ) : null}
                    <Button
                      size="small"
                      onClick={() => {
                        void action.run(() =>
                          client.downloadFile(entry.path, backend)
                        );
                      }}
                    >
                      {t("下载")}
                    </Button>
                  </>
                ) : null}
                {activeBackendInfo?.canRemove ? (
                  <Popconfirm
                    title={t("确认删除该项目？")}
                    content={entry.name}
                    onConfirm={() => void removeEntry(entry)}
                  >
                    <Button size="small" type="danger" icon={<IconDelete />} />
                  </Popconfirm>
                ) : null}
              </Space>
            </div>
          ))}
        </div>
      )}

      <Modal
        title={t("新建目录")}
        visible={mkdirOpen}
        onCancel={() => setMkdirOpen(false)}
        onOk={() => void createFolder()}
        confirmLoading={action.busy}
      >
        <div className="st-form">
          <Field label={t("目录名称")}>
            <Input
              value={newFolderName}
              onChange={setNewFolderName}
              placeholder="reports"
            />
          </Field>
        </div>
      </Modal>

      <Modal
        title={preview ? `${preview.name} (${formatBytes(preview.size)})` : ""}
        visible={preview !== null}
        onCancel={() => setPreview(null)}
        footer={
          preview ? (
            <Space>
              {preview.truncated ? (
                <Tag color="amber">{t("已截断前 512KB")}</Tag>
              ) : null}
              <Button
                icon={<IconCopy />}
                onClick={() => {
                  void navigator.clipboard?.writeText(preview.content);
                }}
              >
                {t("复制内容")}
              </Button>
              <Button type="primary" onClick={() => setPreview(null)}>
                {t("关闭")}
              </Button>
            </Space>
          ) : null
        }
        width={920}
      >
        {preview ? (
          preview.previewKind === "html" ? (
            <iframe
              title={preview.name}
              sandbox="allow-scripts allow-modals"
              srcDoc={preview.content}
              style={{
                width: "100%",
                height: "65vh",
                border: "1px solid var(--semi-color-border)",
                borderRadius: 8,
                background: "#0f172a",
              }}
            />
          ) : (
            <pre
              style={{
                maxHeight: "65vh",
                overflow: "auto",
                padding: 12,
                borderRadius: 8,
                background: "var(--semi-color-fill-0)",
                fontSize: 12,
                lineHeight: 1.5,
                margin: 0,
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
              }}
            >
              {preview.content}
            </pre>
          )
        ) : null}
      </Modal>
    </SemiSurface>
  );
}

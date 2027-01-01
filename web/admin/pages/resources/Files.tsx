import { useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Banner,
  Card,
  Checkbox,
  Empty,
  Input,
  List,
  Modal,
  Pagination,
  Select,
  SideSheet,
  Space,
  Spin,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  IconArrowLeft,
  IconDelete,
  IconDownload,
  IconFile,
  IconFolder,
  IconPlus,
  IconRefresh,
  IconSearch,
} from "@douyinfe/semi-icons";
import { PageAction, PageActions } from "../../shell/PageActions.tsx";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminApi } from "../../shared/types.ts";
import {
  fileClient,
  folderPath,
  formatBytes,
  type BackendItem,
  type FileEntryItem,
  type FilePreviewData,
} from "./files-client.ts";
import "./files.css";

export function Files({
  apiCall,
  token,
  paused,
}: {
  apiCall: AdminApi;
  token: string;
  paused: boolean;
}) {
  const { language, t } = useAdminLocale(),
    zh = language === "zh-CN";
  const client = useMemo(() => fileClient(apiCall, token), [apiCall, token]);
  const [backends, setBackends] = useState<BackendItem[]>([]);
  const [backend, setBackend] = useState("outputs"),
    [cwd, setCwd] = useState("/");
  const info = backends.find((b) => b.id === backend);
  const [entries, setEntries] = useState<FileEntryItem[]>([]);
  const [total, setTotal] = useState(0),
    [page, setPage] = useState(1),
    [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [attempt, reload] = useState(0),
    [picked, pick] = useState<FileEntryItem[]>([]);
  const [preview, setPreview] = useState<FilePreviewData>(),
    [deleting, remove] = useState<FileEntryItem[]>(),
    [folder, setFolder] = useState<string>();
  const active = useRef(false);
  const perPage = 12,
    local = backend === "outputs";
  const failed = zh
    ? "无法完成操作。请刷新并检查文件版本、权限和服务连接。"
    : "Check file versions, permissions and service availability, then refresh.";
  useEffect(() => {
    let valid = true;
    setLoading(true);
    setError("");
    setEntries([]);
    pick([]);
    setTotal(0);
    void (async () => {
      const list = await client.listFileBackends();
      if (!valid) return;
      setBackends(list);
      if (!list.some((b) => b.id === backend)) {
        if (list[0]) {
          setBackend(list[0].id);
          setCwd("/");
          setPage(1);
        }
        return;
      }
      const data = await client.listFiles(
        backend,
        cwd,
        local ? 1 : page,
        perPage,
        !!attempt
      );
      if (!valid) return;
      setEntries(data.entries);
      setTotal(data.total);
      if (
        page > 1 &&
        (!data.entries.length || (local && data.total <= (page - 1) * perPage))
      )
        setPage(1);
    })()
      .catch(() => {
        if (valid) setError(failed);
      })
      .finally(() => {
        if (valid) setLoading(false);
      });
    return () => {
      valid = false;
    };
  }, [client, backend, cwd, local, local ? 1 : page, attempt, failed]);
  function go(path: string) {
    setCwd(path);
    setPage(1);
    setQuery("");
    pick([]);
  }
  async function run(action: () => Promise<void>, write = false) {
    if (active.current || loading || (write && paused)) return;
    active.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
      if (write) {
        setPage(1);
        reload((n) => n + 1);
      }
    } catch {
      setError(failed);
    } finally {
      active.current = false;
      setBusy(false);
      if (write) {
        remove(undefined);
        setFolder(undefined);
      }
    }
  }
  const filtered = entries.filter((e) =>
    e.name.toLowerCase().includes(query.trim().toLowerCase())
  );
  const rows = local
    ? filtered.slice((page - 1) * perPage, page * perPage)
    : filtered;
  const canRemove = local && info?.canRemove && info.guardedRemove;
  const path = folder === undefined ? undefined : folderPath(cwd, folder);
  const disabled = busy || loading;
  const searchLabel = local
    ? zh
      ? "搜索当前目录"
      : "Search this folder"
    : zh
      ? "搜索本页"
      : "Search this page";
  return (
    <Card className="resource-files">
      <PageActions>
        <PageAction
          label={t("Refresh")}
          icon={<IconRefresh />}
          disabled={disabled}
          onClick={() => reload((n) => n + 1)}
        />
        {info?.canWrite && (
          <PageAction
            label={zh ? "新建目录" : "New folder"}
            icon={<IconPlus />}
            disabled={disabled || paused}
            onClick={() => setFolder("")}
          />
        )}
        {picked.length > 0 && canRemove && (
          <PageAction
            label={zh ? "清理所选文件" : "Delete selected files"}
            icon={<IconDelete />}
            disabled={disabled || paused}
            onClick={() => remove(picked)}
          />
        )}
      </PageActions>
      <div className="file-controls">
        <Select
          aria-label={zh ? "文件来源" : "File source"}
          value={info?.id}
          disabled={disabled}
          optionList={backends.map((b) => ({
            value: b.id,
            label:
              b.id === "outputs"
                ? zh
                  ? "生成文件"
                  : "Generated files"
                : b.label,
          }))}
          onChange={(id) => {
            setBackend(String(id));
            go("/");
          }}
        />
        <Input
          showClear
          prefix={<IconSearch />}
          aria-label={searchLabel}
          placeholder={searchLabel}
          value={query}
          onChange={(v) => {
            setQuery(v);
            pick([]);
            if (local) setPage(1);
          }}
        />
      </div>
      <Space>
        <PageAction
          label={zh ? "上级目录" : "Parent folder"}
          disabled={disabled || cwd === "/"}
          icon={<IconArrowLeft />}
          onClick={() => go(cwd.slice(0, cwd.lastIndexOf("/")) || "/")}
        />
        <Typography.Text strong>{cwd}</Typography.Text>
        <Typography.Text type="secondary">
          {local ? filtered.length : total}
          {picked.length
            ? " · " + (zh ? "已选 " : "Selected ") + picked.length
            : ""}
        </Typography.Text>
      </Space>
      {error && (
        <Banner
          type="warning"
          description={error}
          onClose={() => setError("")}
        />
      )}
      {loading ? (
        <Spin />
      ) : !error && !rows.length ? (
        <Empty
          description={
            !backends.length
              ? zh
                ? "未连接文件服务"
                : "No file service"
              : t("No results")
          }
        />
      ) : (
        <List
          dataSource={rows}
          renderItem={(e) => {
            const readable =
              e.isDirectory || !!(info?.canReadText && e.previewKind);
            return (
              <List.Item key={e.path}>
                <div className="file-row">
                  {canRemove && e.revision && (
                    <Checkbox
                      aria-label={e.name}
                      checked={picked.includes(e)}
                      disabled={disabled || paused}
                      onChange={() =>
                        pick((old) =>
                          old.includes(e)
                            ? old.filter((v) => v !== e)
                            : [...old, e]
                        )
                      }
                    />
                  )}
                  {e.isDirectory ? <IconFolder /> : <IconFile />}
                  <div className="file-name">
                    {readable ? (
                      <Button
                        theme="borderless"
                        className="file-open"
                        disabled={disabled}
                        onClick={() => {
                          if (!disabled) {
                            if (e.isDirectory) go(e.path);
                            else
                              void run(async () =>
                                setPreview(
                                  await client.readFileText(backend, e)
                                )
                              );
                          }
                        }}
                      >
                        {e.name}
                      </Button>
                    ) : (
                      <Typography.Text>{e.name}</Typography.Text>
                    )}
                    <Typography.Text size="small" type="tertiary">
                      {[
                        e.isDirectory ? "" : formatBytes(e.size),
                        e.modifiedAt
                          ? new Date(e.modifiedAt).toLocaleString(language)
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Typography.Text>
                  </div>
                  {!e.isDirectory && info?.canDownload && (
                    <PageAction
                      icon={<IconDownload />}
                      label={(zh ? "下载 " : "Download ") + e.name}
                      disabled={disabled}
                      onClick={() =>
                        void run(() => client.downloadFile(backend, e))
                      }
                    />
                  )}
                  {canRemove && e.revision && (
                    <PageAction
                      label={(zh ? "删除 " : "Delete ") + e.name}
                      icon={<IconDelete />}
                      disabled={paused || disabled}
                      onClick={() => remove([e])}
                    />
                  )}
                </div>
              </List.Item>
            );
          }}
        />
      )}
      {(local ? filtered.length : total) > perPage && (
        <Pagination
          size="small"
          currentPage={page}
          pageSize={perPage}
          total={local ? filtered.length : total}
          onPageChange={(n) => {
            if (!busy) {
              setPage(n);
              pick([]);
            }
          }}
        />
      )}
      <SideSheet
        closeOnEsc
        title={preview?.name}
        width="min(620px,100vw)"
        visible={!!preview}
        onCancel={() => setPreview(undefined)}
      >
        {preview?.truncated && (
          <Banner
            type="info"
            description={zh ? "仅显示文件开头" : "Preview truncated"}
          />
        )}
        <pre
          tabIndex={0}
          ref={(node) => {
            if (node && preview) node.focus();
          }}
          style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
        >
          {preview?.content}
        </pre>
      </SideSheet>
      <Modal
        title={zh ? "新建目录" : "New folder"}
        visible={folder !== undefined}
        confirmLoading={busy}
        okButtonProps={{ disabled: !path || paused }}
        onCancel={() => setFolder(undefined)}
        onOk={() => {
          if (path) void run(() => client.mkdirFiles(backend, path), true);
        }}
      >
        <p>
          {info?.label} · {cwd}
        </p>
        <Input
          aria-label={zh ? "目录名" : "Folder name"}
          value={folder ?? ""}
          onChange={setFolder}
          placeholder={zh ? "目录名" : "Folder name"}
        />
      </Modal>
      <Modal
        title={zh ? "永久删除所选内容？" : "Permanently delete selection?"}
        visible={!!deleting}
        okType="danger"
        okText={zh ? "永久删除" : "Delete permanently"}
        confirmLoading={busy}
        okButtonProps={{ disabled: paused }}
        onCancel={() => remove(undefined)}
        onOk={() => {
          if (deleting)
            void run(() => client.removeFiles(backend, cwd, deleting), true);
        }}
      >
        <Typography.Text>
          {info?.label} · {cwd}
        </Typography.Text>
        <ul
          style={{
            maxHeight: "40vh",
            overflow: "auto",
            overflowWrap: "anywhere",
          }}
        >
          {deleting?.map((e) => (
            <li key={e.path}>
              {e.name}
              {e.isDirectory ? "/" : ""}
            </li>
          ))}
        </ul>
        {deleting?.some((e) => e.isDirectory) && (
          <Banner
            type="danger"
            description={
              zh
                ? "包括目录内所有文件及子目录。"
                : "Includes all files and nested folders."
            }
          />
        )}
      </Modal>
    </Card>
  );
}

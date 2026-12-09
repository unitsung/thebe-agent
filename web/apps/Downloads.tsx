import React, { useState } from "react";
import {
  Banner,
  Button,
  Checkbox,
  Empty,
  IconDelete,
  IconPause,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSearch,
  Input,
  Modal,
  Progress,
  Select,
  Space,
  Switch,
  TabPane,
  Tabs,
  Tag,
  TextArea,
  Typography,
} from "../semi/index.ts";
import { SemiSurface } from "../semi/SemiSurface.tsx";
import { useI18n } from "../i18n/index.ts";
import { connectionError, type AgentClient } from "../lib/agent-client.ts";
import {
  Feedback,
  Field,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "../settings/ui.tsx";

interface DownloadItem {
  hash: string;
  id: string;
  name: string;
  engine: string;
  phase: string;
  badges?: string[];
  capabilities?: string[];
  message?: string;
  progress: number;
  sizeBytes?: number;
  downloadSpeedBytes?: number;
  etaSeconds?: number;
  category?: string;
}

interface DownloadsListResponse {
  downloads: DownloadItem[];
  engines: string[];
  unreachable: string[];
  configured?: boolean;
}

interface ProwlarrHit {
  title: string;
  indexer?: string;
  sizeBytes?: number;
  seeders?: number;
  leechers?: number;
  downloadUrl: string;
  infoUrl?: string;
  quality?: string;
}

interface CloudSaverHit {
  title: string;
  description: string;
  shareCode: string;
  receiveCode: string;
  cloudType: string;
  fileSize?: string;
  channel?: string;
  count: number;
}

interface SqMusicSong {
  id: string;
  name: string;
  artists: string[];
  album?: string;
  qualities: string[];
}

interface SqMusicAlbum {
  id: string;
  name: string;
  artists: string[];
  songCount?: number;
}

interface ResourceSearchResponse {
  configured: { prowlarr: boolean; cloudsaver: boolean; sqmusic: boolean };
  prowlarr: ProwlarrHit[];
  cloudsaver: CloudSaverHit[];
  sqmusic: {
    plugin: string;
    items?: { songs?: SqMusicSong[]; albums?: SqMusicAlbum[] };
  };
  errors: Record<string, string>;
}

const PHASE_META: Record<
  string,
  { label: string; color: "blue" | "green" | "amber" | "red" | "grey" }
> = {
  queued: { label: "排队中", color: "grey" },
  downloading: { label: "下载中", color: "blue" },
  paused: { label: "已暂停", color: "amber" },
  error: { label: "错误", color: "red" },
  completed: { label: "已完成", color: "green" },
};

function formatBytes(bytes?: number): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return "—";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function formatEta(seconds?: number): string {
  if (
    typeof seconds !== "number" ||
    !Number.isFinite(seconds) ||
    seconds <= 0
  ) {
    return "";
  }
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  return `${(seconds / 3600).toFixed(1)}h`;
}

function DownloadsQueueTab({
  client,
  onOpenIntegrations,
}: {
  client: AgentClient;
  onOpenIntegrations?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [engineFilter, setEngineFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [addOpen, setAddOpen] = useState(false);
  const [urlsText, setUrlsText] = useState("");
  const [addEngine, setAddEngine] = useState("auto");
  const [savePath, setSavePath] = useState("");
  const [category, setCategory] = useState("");
  const [paused, setPaused] = useState(false);
  const [removing, setRemoving] = useState<DownloadItem | null>(null);
  const [deleteFiles, setDeleteFiles] = useState(false);

  const action = useAction();
  const loader = useLoader<DownloadsListResponse>(() =>
    client.listDownloads({ filter: statusFilter, engine: engineFilter })
  );

  async function reload(nextFilter = statusFilter, nextEngine = engineFilter) {
    try {
      const data = (await client.listDownloads({
        filter: nextFilter,
        engine: nextEngine,
      })) as DownloadsListResponse;
      loader.setData(data);
    } catch (error) {
      action.fail(connectionError(error));
    }
  }

  async function submitAdd() {
    const urls = urlsText
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    if (urls.length === 0) {
      action.fail(t("请至少输入一个下载链接或磁力链接。"));
      return;
    }
    const result = await action.run(
      () =>
        client.addDownload({
          urls,
          ...(addEngine !== "auto" ? { engine: addEngine } : {}),
          ...(savePath.trim() ? { savePath: savePath.trim() } : {}),
          ...(category.trim() ? { category: category.trim() } : {}),
          ...(paused ? { paused: true } : {}),
        }),
      t("已提交 {count} 个下载任务", { count: urls.length })
    );
    if (result.ok) {
      setUrlsText("");
      setAddOpen(false);
      await reload();
    }
  }

  async function control(hash: string, verb: "pause" | "resume") {
    const result = await action.run(
      () =>
        verb === "pause"
          ? client.pauseDownload(hash)
          : client.resumeDownload(hash),
      verb === "pause" ? t("已暂停任务") : t("已恢复任务")
    );
    if (result.ok) await reload();
  }

  async function confirmRemove() {
    if (!removing) return;
    const target = removing;
    const result = await action.run(
      () => client.removeDownload(target.hash, deleteFiles),
      t("已移除下载任务")
    );
    if (result.ok) {
      setRemoving(null);
      setDeleteFiles(false);
      await reload();
    }
  }

  return (
    <div className="st-stack">
      <div className="panel-heading">
        <Space wrap>
          <Select
            value={engineFilter}
            style={{ width: 150 }}
            optionList={[
              { value: "all", label: t("全部引擎") },
              { value: "qbittorrent", label: "qBittorrent" },
              { value: "aria2", label: "aria2" },
            ]}
            onChange={(val) => {
              const next = String(val);
              setEngineFilter(next);
              void reload(statusFilter, next);
            }}
          />
          <Select
            value={statusFilter}
            style={{ width: 150 }}
            optionList={[
              { value: "all", label: t("全部状态") },
              { value: "downloading", label: t("下载中") },
              { value: "completed", label: t("已完成") },
              { value: "paused", label: t("已暂停") },
              { value: "errored", label: t("错误") },
            ]}
            onChange={(val) => {
              const next = String(val);
              setStatusFilter(next);
              void reload(next, engineFilter);
            }}
          />
        </Space>
        <Space wrap>
          <Button
            icon={<IconPlus />}
            theme="solid"
            type="primary"
            onClick={() => setAddOpen(true)}
          >
            {t("新建下载")}
          </Button>
          <Button
            icon={<IconRefresh />}
            loading={loader.status === "loading"}
            onClick={() => void reload()}
          >
            {t("刷新")}
          </Button>
        </Space>
      </div>

      <Feedback message={action.message} error={action.error} />

      <Loaded loader={loader} label={t("下载队列")}>
        {(data) => (
          <>
            {data.unreachable?.length ? (
              <Banner
                fullMode={false}
                bordered
                closeIcon={null}
                type="warning"
                description={data.unreachable.join("; ")}
              />
            ) : null}

            {data.configured === false ? (
              <Empty
                description={t(
                  "尚未配置 qBittorrent、aria2 或 OpenList 下载引擎。"
                )}
              >
                {onOpenIntegrations ? (
                  <Button
                    theme="solid"
                    type="primary"
                    onClick={onOpenIntegrations}
                  >
                    {t("前往服务集成设置")}
                  </Button>
                ) : null}
              </Empty>
            ) : data.downloads.length === 0 ? (
              <Empty description={t("当前筛选条件下没有下载任务。")} />
            ) : (
              <ul className="st-list">
                {data.downloads.map((item) => {
                  const phase = PHASE_META[item.phase] ?? {
                    label: item.phase,
                    color: "grey" as const,
                  };
                  const pct = Math.max(
                    0,
                    Math.min(100, Math.round((item.progress ?? 0) * 100))
                  );
                  const caps = new Set(item.capabilities ?? []);
                  return (
                    <li key={`${item.engine}:${item.hash}`} className="st-item">
                      <div className="st-item-main">
                        <div className="st-item-title">
                          <Typography.Text strong>{item.name}</Typography.Text>
                          <Tag type="light">{item.engine}</Tag>
                          <Tag color={phase.color} type="light">
                            {t(phase.label)}
                          </Tag>
                          {item.category ? (
                            <Tag type="light" color="blue">
                              {item.category}
                            </Tag>
                          ) : null}
                        </div>
                        <Progress
                          percent={pct}
                          showInfo
                          size="small"
                          style={{ maxWidth: 420 }}
                        />
                        <Space wrap>
                          <Typography.Text type="tertiary" size="small">
                            {formatBytes(item.sizeBytes)}
                          </Typography.Text>
                          {item.downloadSpeedBytes ? (
                            <Typography.Text type="tertiary" size="small">
                              {`${formatBytes(item.downloadSpeedBytes)}/s`}
                            </Typography.Text>
                          ) : null}
                          {item.etaSeconds ? (
                            <Typography.Text type="tertiary" size="small">
                              {t("剩余 {eta}", {
                                eta: formatEta(item.etaSeconds),
                              })}
                            </Typography.Text>
                          ) : null}
                          {item.message ? (
                            <Typography.Text type="danger" size="small">
                              {item.message}
                            </Typography.Text>
                          ) : null}
                        </Space>
                      </div>
                      <div className="st-item-actions">
                        {caps.has("pause") ? (
                          <Button
                            size="small"
                            icon={<IconPause />}
                            disabled={action.busy}
                            onClick={() => void control(item.hash, "pause")}
                          >
                            {t("暂停")}
                          </Button>
                        ) : null}
                        {caps.has("resume") ? (
                          <Button
                            size="small"
                            icon={<IconPlay />}
                            disabled={action.busy}
                            onClick={() => void control(item.hash, "resume")}
                          >
                            {t("继续")}
                          </Button>
                        ) : null}
                        {caps.has("remove") ? (
                          <Button
                            size="small"
                            type="danger"
                            icon={<IconDelete />}
                            disabled={action.busy}
                            onClick={() => {
                              setRemoving(item);
                              setDeleteFiles(false);
                            }}
                          >
                            {t("移除")}
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </Loaded>

      <Modal
        visible={addOpen}
        title={t("新建下载任务")}
        okText={t("添加")}
        cancelText={t("取消")}
        confirmLoading={action.busy}
        onCancel={() => setAddOpen(false)}
        onOk={() => void submitAdd()}
      >
        <div className="st-form">
          <Field
            label={t("下载链接 / 磁力链")}
            required
            hint={t("每行一个链接（magnet:?、.torrent、http(s):// 等）。")}
          >
            <TextArea
              autosize={{ minRows: 3, maxRows: 8 }}
              value={urlsText}
              placeholder="magnet:?xt=urn:btih:..."
              onChange={setUrlsText}
            />
          </Field>
          <div className="st-form-row">
            <Field label={t("目标引擎")}>
              <Select
                style={{ width: "100%" }}
                value={addEngine}
                optionList={[
                  { value: "auto", label: t("自动分流") },
                  { value: "qbittorrent", label: "qBittorrent" },
                  { value: "aria2", label: "aria2" },
                  { value: "openlist", label: "OpenList 离线下载" },
                ]}
                onChange={(v) => setAddEngine(String(v))}
              />
            </Field>
            <Field label={t("分类（可选）")}>
              <Input
                value={category}
                placeholder="movies / tv"
                onChange={setCategory}
              />
            </Field>
          </div>
          <Field label={t("保存目录（可选）")}>
            <Input
              value={savePath}
              placeholder={
                addEngine === "openlist" ? "/downloads" : "/path/to/save"
              }
              onChange={setSavePath}
            />
          </Field>
          <div className="st-switch-row">
            <Typography.Text size="small">
              {t("添加后保持暂停")}
            </Typography.Text>
            <Switch checked={paused} onChange={setPaused} />
          </div>
        </div>
      </Modal>

      <Modal
        visible={Boolean(removing)}
        title={t("移除下载任务")}
        okText={t("确认移除")}
        cancelText={t("取消")}
        okType="danger"
        confirmLoading={action.busy}
        onCancel={() => setRemoving(null)}
        onOk={() => void confirmRemove()}
      >
        <div className="st-stack">
          <Typography.Text>
            {t("确定要从下载队列移除「{name}」吗？", {
              name: removing?.name ?? "",
            })}
          </Typography.Text>
          <Checkbox
            checked={deleteFiles}
            onChange={(e) => setDeleteFiles(Boolean(e.target.checked))}
          >
            {t("同时删除已下载的数据文件")}
          </Checkbox>
        </div>
      </Modal>
    </div>
  );
}

function ResourceSearchTab({
  client,
  onOpenIntegrations,
  onOpenMediaHub,
}: {
  client: AgentClient;
  onOpenIntegrations?: () => void;
  onOpenMediaHub?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const action = useAction();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("all");
  const [category, setCategory] = useState("any");
  const [sqKind, setSqKind] = useState<"song" | "album">("song");
  const [sqPlugin, setSqPlugin] = useState("");
  const [searching, setSearching] = useState(false);
  const [data, setData] = useState<ResourceSearchResponse | null>(null);
  const [qualityPick, setQualityPick] = useState<Record<string, string>>({});

  const pluginsLoader = useLoader<{
    configured?: boolean;
    plugins?: { plugins?: Array<{ value?: string; label?: string }> };
  }>(() => client.listSqMusicPlugins());

  async function search(event?: React.FormEvent) {
    event?.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    setSearching(true);
    action.fail("");
    try {
      const res = (await client.searchResources({
        q: trimmed,
        source,
        category,
        kind: sqKind,
        ...(sqPlugin ? { plugin: sqPlugin } : {}),
      })) as ResourceSearchResponse;
      setData(res);
    } catch (error) {
      action.fail(connectionError(error));
    } finally {
      setSearching(false);
    }
  }

  async function sendToDownloader(url: string, title: string) {
    await action.run(
      () => client.addDownload({ urls: [url] }),
      t("已推送「{title}」到下载队列", { title })
    );
  }

  async function queueSqMusic(
    plugin: string,
    id: string,
    name: string,
    kind: "song" | "album",
    quality?: string
  ) {
    await action.run(
      () =>
        client.downloadSqMusic({
          plugin,
          id,
          query: query.trim(),
          kind,
          ...(kind === "song" && quality ? { quality } : {}),
        }),
      t("已提交 SQMusic 下载：「{name}」", { name })
    );
  }

  const pluginOptions = (pluginsLoader.data?.plugins?.plugins ?? [])
    .filter((p) => p.value)
    .map((p) => ({ value: p.value!, label: p.label || p.value! }));

  return (
    <div className="st-stack">
      <Feedback message={action.message} error={action.error} />
      <form className="st-stack" onSubmit={(e) => void search(e)}>
        <div className="st-search-bar">
          <Input
            prefix={<IconSearch />}
            value={query}
            placeholder={t("输入影视名称、资源关键词或歌曲/专辑名…")}
            disabled={searching}
            onChange={setQuery}
          />
          <Button
            htmlType="submit"
            size="small"
            theme="solid"
            type="primary"
            icon={<IconSearch />}
            loading={searching}
            disabled={!query.trim()}
            aria-label={t("搜索资源")}
          />
        </div>
        <Space wrap>
          <Select
            value={source}
            style={{ width: 150 }}
            optionList={[
              { value: "all", label: t("全部来源") },
              { value: "prowlarr", label: "Prowlarr" },
              { value: "cloudsaver", label: "CloudSaver" },
              { value: "sqmusic", label: "SQMusic" },
            ]}
            onChange={(v) => setSource(String(v))}
          />
          {source === "all" || source === "prowlarr" ? (
            <Select
              value={category}
              style={{ width: 130 }}
              optionList={[
                { value: "any", label: t("全部分类") },
                { value: "movie", label: t("电影") },
                { value: "tv", label: t("剧集") },
                { value: "music", label: t("音乐") },
              ]}
              onChange={(v) => setCategory(String(v))}
            />
          ) : null}
          {source === "all" || source === "sqmusic" ? (
            <>
              <Select
                value={sqKind}
                style={{ width: 120 }}
                optionList={[
                  { value: "song", label: t("单曲") },
                  { value: "album", label: t("专辑") },
                ]}
                onChange={(v) => setSqKind(v as "song" | "album")}
              />
              {pluginOptions.length > 0 ? (
                <Select
                  value={sqPlugin}
                  style={{ width: 140 }}
                  placeholder={t("默认音源")}
                  optionList={[
                    { value: "", label: t("默认音源") },
                    ...pluginOptions,
                  ]}
                  onChange={(v) => setSqPlugin(String(v))}
                />
              ) : null}
            </>
          ) : null}
        </Space>
      </form>

      {data &&
      !data.configured.prowlarr &&
      !data.configured.cloudsaver &&
      !data.configured.sqmusic ? (
        <Empty
          description={t("尚未配置 Prowlarr、CloudSaver 或 SQMusic 搜索来源。")}
        >
          {onOpenIntegrations ? (
            <Button theme="solid" type="primary" onClick={onOpenIntegrations}>
              {t("前往服务集成设置")}
            </Button>
          ) : null}
        </Empty>
      ) : null}

      {data?.errors && Object.keys(data.errors).length > 0 ? (
        <Banner
          fullMode={false}
          bordered
          closeIcon={null}
          type="warning"
          description={Object.entries(data.errors)
            .map(([k, v]) => `${k}: ${v}`)
            .join(" | ")}
        />
      ) : null}

      {data?.prowlarr && data.prowlarr.length > 0 ? (
        <Section
          title={t("Prowlarr 索引结果（{count}）", {
            count: data.prowlarr.length,
          })}
        >
          <ul className="st-list">
            {data.prowlarr.map((hit, idx) => (
              <li key={`${hit.downloadUrl}:${idx}`} className="st-item">
                <div className="st-item-main">
                  <div className="st-item-title">
                    <Typography.Text strong>{hit.title}</Typography.Text>
                    {hit.quality ? (
                      <Tag color="blue" type="light">
                        {hit.quality}
                      </Tag>
                    ) : null}
                    {hit.indexer ? <Tag type="light">{hit.indexer}</Tag> : null}
                  </div>
                  <Typography.Text type="tertiary" size="small">
                    {`${formatBytes(hit.sizeBytes)} · S:${hit.seeders ?? 0} / L:${hit.leechers ?? 0}`}
                  </Typography.Text>
                </div>
                <div className="st-item-actions">
                  <Button
                    size="small"
                    theme="solid"
                    type="primary"
                    loading={action.busy}
                    onClick={() =>
                      void sendToDownloader(hit.downloadUrl, hit.title)
                    }
                  >
                    {t("添加到下载")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {data?.cloudsaver && data.cloudsaver.length > 0 ? (
        <Section
          title={t("CloudSaver 网盘资源（{count}）", {
            count: data.cloudsaver.length,
          })}
          actions={
            onOpenMediaHub ? (
              <Button size="small" onClick={onOpenMediaHub}>
                {t("打开媒体与自用服务进行转存")}
              </Button>
            ) : null
          }
        >
          <ul className="st-list">
            {data.cloudsaver.map((hit) => (
              <li key={`${hit.cloudType}:${hit.shareCode}`} className="st-item">
                <div className="st-item-main">
                  <div className="st-item-title">
                    <Typography.Text strong>{hit.title}</Typography.Text>
                    <Tag color="green" type="light">
                      {hit.cloudType}
                    </Tag>
                    {hit.fileSize ? (
                      <Tag type="light">{hit.fileSize}</Tag>
                    ) : null}
                  </div>
                  {hit.description ? (
                    <Typography.Text type="tertiary" size="small">
                      {hit.description}
                    </Typography.Text>
                  ) : null}
                  <Typography.Text type="tertiary" size="small">
                    {`Code: ${hit.shareCode}${hit.receiveCode ? ` · PWD: ${hit.receiveCode}` : ""}`}
                  </Typography.Text>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {data?.sqmusic?.items?.songs && data.sqmusic.items.songs.length > 0 ? (
        <Section
          title={t("SQMusic 歌曲（{count}）", {
            count: data.sqmusic.items.songs.length,
          })}
        >
          <ul className="st-list">
            {data.sqmusic.items.songs.map((song) => {
              const selectedQuality =
                qualityPick[song.id] ?? song.qualities[0] ?? "";
              return (
                <li key={song.id} className="st-item">
                  <div className="st-item-main">
                    <div className="st-item-title">
                      <Typography.Text strong>{song.name}</Typography.Text>
                      <Tag type="light">{song.artists.join(" / ")}</Tag>
                      {song.album ? (
                        <Typography.Text type="tertiary" size="small">
                          {song.album}
                        </Typography.Text>
                      ) : null}
                    </div>
                  </div>
                  <div className="st-item-actions">
                    {song.qualities.length > 0 ? (
                      <Select
                        size="small"
                        style={{ width: 110 }}
                        value={selectedQuality}
                        optionList={song.qualities.map((q) => ({
                          value: q,
                          label: q,
                        }))}
                        onChange={(v) =>
                          setQualityPick((prev) => ({
                            ...prev,
                            [song.id]: String(v),
                          }))
                        }
                      />
                    ) : null}
                    <Button
                      size="small"
                      theme="solid"
                      type="primary"
                      loading={action.busy}
                      onClick={() =>
                        void queueSqMusic(
                          data.sqmusic.plugin,
                          song.id,
                          song.name,
                          "song",
                          selectedQuality || undefined
                        )
                      }
                    >
                      {t("下载音乐")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
      ) : null}

      {data?.sqmusic?.items?.albums && data.sqmusic.items.albums.length > 0 ? (
        <Section
          title={t("SQMusic 专辑（{count}）", {
            count: data.sqmusic.items.albums.length,
          })}
        >
          <ul className="st-list">
            {data.sqmusic.items.albums.map((album) => (
              <li key={album.id} className="st-item">
                <div className="st-item-main">
                  <div className="st-item-title">
                    <Typography.Text strong>{album.name}</Typography.Text>
                    <Tag type="light">{album.artists.join(" / ")}</Tag>
                    {album.songCount ? (
                      <Tag color="blue" type="light">
                        {t("{count} 首", { count: album.songCount })}
                      </Tag>
                    ) : null}
                  </div>
                </div>
                <div className="st-item-actions">
                  <Button
                    size="small"
                    theme="solid"
                    type="primary"
                    loading={action.busy}
                    onClick={() =>
                      void queueSqMusic(
                        data.sqmusic.plugin,
                        album.id,
                        album.name,
                        "album"
                      )
                    }
                  >
                    {t("下载整张专辑")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

export function Downloads({
  client,
  bodyProps,
  onOpenIntegrations,
  onOpenMediaHub,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
  onOpenIntegrations?: () => void;
  onOpenMediaHub?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [tab, setTab] = useState("queue");
  return (
    <SemiSurface bodyProps={bodyProps} className="settings-root">
      <Tabs
        type="line"
        activeKey={tab}
        onChange={setTab}
        className="st-tabs-root"
      >
        <TabPane tab={t("下载队列")} itemKey="queue">
          <DownloadsQueueTab
            client={client}
            onOpenIntegrations={onOpenIntegrations}
          />
        </TabPane>
        <TabPane tab={t("资源搜索")} itemKey="search">
          <ResourceSearchTab
            client={client}
            onOpenIntegrations={onOpenIntegrations}
            onOpenMediaHub={onOpenMediaHub}
          />
        </TabPane>
      </Tabs>
    </SemiSurface>
  );
}

import React, { useState } from "react";
import {
  Button,
  Empty,
  IconPlay,
  IconPlus,
  IconRefresh,
  Input,
  Modal,
  Select,
  Space,
  Switch,
  TabPane,
  Tabs,
  Tag,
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

interface PersonalStatus {
  configured: {
    cloudsaver: boolean;
    autobangumi: boolean;
    qmediasync: boolean;
    quarkAutoSave: boolean;
    radarr: boolean;
    sonarr: boolean;
    seerr: boolean;
  };
}

function UnconfiguredEmpty({
  name,
  onOpenIntegrations,
}: {
  name: string;
  onOpenIntegrations?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  return (
    <Empty description={t("尚未配置 {name}。", { name })}>
      {onOpenIntegrations ? (
        <Button theme="solid" type="primary" onClick={onOpenIntegrations}>
          {t("前往服务集成设置")}
        </Button>
      ) : null}
    </Empty>
  );
}

interface CloudSaverSearchResult {
  title: string;
  description: string;
  shareCode: string;
  receiveCode: string;
  cloudType: "115" | "quark" | "unknown";
  fileSize?: string;
  channel?: string;
}

interface CloudSaverDoubanItem {
  id: string;
  title: string;
  rate: string;
  subtitle?: string;
}

interface CloudSaverFile {
  fileId: string;
  fileName: string;
  fileIdToken?: string;
}

function CloudSaverPanel({
  client,
  configured,
  onOpenIntegrations,
}: {
  client: AgentClient;
  configured: boolean;
  onOpenIntegrations?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const action = useAction();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<CloudSaverSearchResult[]>([]);
  const [doubanType, setDoubanType] = useState<"movie" | "tv">("movie");
  const [doubanItems, setDoubanItems] = useState<CloudSaverDoubanItem[]>([]);
  const [loadingDouban, setLoadingDouban] = useState(false);

  const [saveTarget, setSaveTarget] = useState<CloudSaverSearchResult | null>(
    null
  );
  const [shareFiles, setShareFiles] = useState<CloudSaverFile[]>([]);
  const [resolvedReceiveCode, setResolvedReceiveCode] = useState("");
  const [folders, setFolders] = useState<Array<{ cid: string; name: string }>>(
    []
  );
  const [folderId, setFolderId] = useState("");
  const [loadingTransfer, setLoadingTransfer] = useState(false);

  if (!configured) {
    return (
      <UnconfiguredEmpty
        name="CloudSaver"
        onOpenIntegrations={onOpenIntegrations}
      />
    );
  }

  async function search(keyword = query) {
    const trimmed = keyword.trim();
    if (!trimmed) return;
    setQuery(trimmed);
    setSearching(true);
    action.fail("");
    try {
      const res = (await client.searchCloudSaver(trimmed)) as {
        results?: CloudSaverSearchResult[];
      };
      setResults(res.results ?? []);
    } catch (error) {
      action.fail(connectionError(error));
    } finally {
      setSearching(false);
    }
  }

  async function loadDouban(api = doubanType) {
    setDoubanType(api);
    setLoadingDouban(true);
    action.fail("");
    try {
      const res = (await client.getCloudSaverDouban({ api, limit: 15 })) as {
        items?: CloudSaverDoubanItem[];
      };
      setDoubanItems(res.items ?? []);
    } catch (error) {
      action.fail(connectionError(error));
    } finally {
      setLoadingDouban(false);
    }
  }

  async function openSaveModal(item: CloudSaverSearchResult) {
    if (item.cloudType !== "115" && item.cloudType !== "quark") {
      action.fail(t("仅支持转存 115 或夸克分享链接。"));
      return;
    }
    setSaveTarget(item);
    setShareFiles([]);
    setFolders([]);
    setFolderId(item.cloudType === "115" ? "0" : "");
    setLoadingTransfer(true);
    try {
      const [info, folderRes] = await Promise.all([
        client.getCloudSaverShareInfo({
          cloudType: item.cloudType,
          shareCode: item.shareCode,
          receiveCode: item.receiveCode,
        }) as Promise<{ files: CloudSaverFile[]; receiveCode: string }>,
        client.getCloudSaverFolders(item.cloudType, "0") as Promise<{
          folders: Array<{ cid: string; name: string }>;
        }>,
      ]);
      setShareFiles(info.files ?? []);
      setResolvedReceiveCode(info.receiveCode ?? item.receiveCode);
      setFolders(folderRes.folders ?? []);
      if (item.cloudType === "quark" && folderRes.folders?.[0]?.cid) {
        setFolderId(folderRes.folders[0].cid);
      }
    } catch (error) {
      action.fail(connectionError(error));
      setSaveTarget(null);
    } finally {
      setLoadingTransfer(false);
    }
  }

  async function confirmSave() {
    if (
      !saveTarget ||
      (saveTarget.cloudType !== "115" && saveTarget.cloudType !== "quark")
    ) {
      return;
    }
    const cloudType = saveTarget.cloudType;
    const result = await action.run(
      () =>
        client.saveCloudSaverShare({
          cloudType,
          shareCode: saveTarget.shareCode,
          receiveCode: resolvedReceiveCode,
          folderId,
          files: shareFiles,
        }),
      t("已转存到目标文件夹")
    );
    if (result.ok) setSaveTarget(null);
  }

  return (
    <div className="st-stack">
      <Feedback message={action.message} error={action.error} />
      <form
        className="st-row"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <Input
          value={query}
          placeholder={t("搜索 CloudSaver 网盘资源…")}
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
        <Button
          loading={loadingDouban}
          onClick={() => void loadDouban("movie")}
        >
          {t("豆瓣热门电影")}
        </Button>
        <Button loading={loadingDouban} onClick={() => void loadDouban("tv")}>
          {t("豆瓣热门剧集")}
        </Button>
      </form>

      {doubanItems.length > 0 ? (
        <Section title={t("豆瓣热门（点击搜索）")}>
          <Space wrap>
            {doubanItems.map((item) => (
              <Button
                key={item.id}
                size="small"
                onClick={() => void search(item.title)}
              >
                {item.rate ? `${item.title} (${item.rate})` : item.title}
              </Button>
            ))}
          </Space>
        </Section>
      ) : null}

      {results.length > 0 ? (
        <ul className="st-list">
          {results.map((item) => (
            <li key={`${item.cloudType}:${item.shareCode}`} className="st-item">
              <div className="st-item-main">
                <div className="st-item-title">
                  <Typography.Text strong>{item.title}</Typography.Text>
                  <Tag color="green" type="light">
                    {item.cloudType}
                  </Tag>
                  {item.fileSize ? (
                    <Tag type="light">{item.fileSize}</Tag>
                  ) : null}
                  {item.channel ? <Tag type="light">{item.channel}</Tag> : null}
                </div>
                {item.description ? (
                  <Typography.Text type="tertiary" size="small">
                    {item.description}
                  </Typography.Text>
                ) : null}
              </div>
              <div className="st-item-actions">
                <Button
                  size="small"
                  theme="solid"
                  type="primary"
                  disabled={
                    item.cloudType !== "115" && item.cloudType !== "quark"
                  }
                  onClick={() => void openSaveModal(item)}
                >
                  {t("转存")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      <Modal
        visible={Boolean(saveTarget)}
        title={t("转存网盘分享：{title}", { title: saveTarget?.title ?? "" })}
        okText={t("确认转存")}
        cancelText={t("取消")}
        confirmLoading={action.busy || loadingTransfer}
        okButtonProps={{
          disabled: loadingTransfer || shareFiles.length === 0 || !folderId,
        }}
        onCancel={() => setSaveTarget(null)}
        onOk={() => void confirmSave()}
      >
        <div className="st-form">
          <Typography.Text type="tertiary" size="small">
            {t("识别到 {count} 个分享文件。", { count: shareFiles.length })}
          </Typography.Text>
          <Field label={t("目标文件夹")}>
            <Select
              style={{ width: "100%" }}
              value={folderId}
              optionList={[
                ...(saveTarget?.cloudType === "115"
                  ? [{ value: "0", label: t("根目录 (0)") }]
                  : []),
                ...folders.map((f) => ({ value: f.cid, label: f.name })),
              ]}
              onChange={(v) => setFolderId(String(v))}
            />
          </Field>
        </div>
      </Modal>
    </div>
  );
}

interface BangumiItem {
  id: number;
  title: string;
  season?: number;
  groupName?: string;
  archived: boolean;
}

interface BangumiFeed {
  id: number;
  name: string;
  url: string;
  enabled: boolean;
}

function AutoBangumiPanel({
  client,
  configured,
  onOpenIntegrations,
}: {
  client: AgentClient;
  configured: boolean;
  onOpenIntegrations?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const action = useAction();
  const loader = useLoader<{
    status?: { version?: string };
    bangumi?: BangumiItem[];
    feeds?: BangumiFeed[];
  }>(() =>
    configured ? client.getAutoBangumiOverview() : Promise.resolve({})
  );
  const [rssUrl, setRssUrl] = useState("");
  const [rssName, setRssName] = useState("");

  if (!configured) {
    return (
      <UnconfiguredEmpty
        name="AutoBangumi"
        onOpenIntegrations={onOpenIntegrations}
      />
    );
  }

  async function addRss(e: React.FormEvent) {
    e.preventDefault();
    if (!rssUrl.trim()) return;
    const res = await action.run(
      () =>
        client.addAutoBangumiRss({
          url: rssUrl.trim(),
          ...(rssName.trim() ? { name: rssName.trim() } : {}),
        }),
      t("已添加 RSS 订阅源")
    );
    if (res.ok) {
      setRssUrl("");
      setRssName("");
      await loader.reload();
    }
  }

  async function toggle(item: BangumiItem) {
    const res = await action.run(
      () => client.toggleAutoBangumi(item.id, !item.archived),
      item.archived ? t("已恢复追番") : t("已归档番剧")
    );
    if (res.ok) await loader.reload();
  }

  async function refreshAll() {
    const res = await action.run(
      () => client.refreshAutoBangumi(),
      t("已触发全部 RSS 刷新")
    );
    if (res.ok) await loader.reload();
  }

  return (
    <div className="st-stack">
      <Feedback message={action.message} error={action.error} />
      <div className="panel-heading">
        <Typography.Text type="tertiary" size="small">
          {loader.data?.status?.version
            ? `AutoBangumi ${loader.data.status.version}`
            : "AutoBangumi"}
        </Typography.Text>
        <Space wrap>
          <Button
            theme="solid"
            type="primary"
            loading={action.busy}
            onClick={() => void refreshAll()}
          >
            {t("立即刷新 RSS")}
          </Button>
          <Button
            icon={<IconRefresh />}
            loading={loader.status === "loading"}
            onClick={() => void loader.reload()}
          >
            {t("刷新")}
          </Button>
        </Space>
      </div>

      <form className="st-row" onSubmit={(e) => void addRss(e)}>
        <Input
          value={rssUrl}
          placeholder={t("输入 Mikan / 番剧 RSS 链接…")}
          onChange={setRssUrl}
        />
        <Input
          value={rssName}
          placeholder={t("订阅名称（可选）")}
          style={{ maxWidth: 200 }}
          onChange={setRssName}
        />
        <Button
          htmlType="submit"
          icon={<IconPlus />}
          loading={action.busy}
          disabled={!rssUrl.trim()}
        >
          {t("添加 RSS")}
        </Button>
      </form>

      <Loaded loader={loader} label="AutoBangumi">
        {(data) => {
          const items = data.bangumi ?? [];
          if (items.length === 0) {
            return <Empty description={t("暂无追番订阅。")} />;
          }
          return (
            <ul className="st-list">
              {items.map((item) => (
                <li key={item.id} className="st-item">
                  <div className="st-item-main">
                    <div className="st-item-title">
                      <Typography.Text strong>{item.title}</Typography.Text>
                      {item.season !== undefined ? (
                        <Tag type="light">{`S${item.season}`}</Tag>
                      ) : null}
                      {item.groupName ? (
                        <Tag color="blue" type="light">
                          {item.groupName}
                        </Tag>
                      ) : null}
                      <Tag
                        color={item.archived ? "grey" : "green"}
                        type="light"
                      >
                        {item.archived ? t("已归档") : t("追番中")}
                      </Tag>
                    </div>
                  </div>
                  <div className="st-item-actions">
                    <Switch
                      checked={!item.archived}
                      disabled={action.busy}
                      onChange={() => void toggle(item)}
                    />
                  </div>
                </li>
              ))}
            </ul>
          );
        }}
      </Loaded>
    </div>
  );
}

function QMediaSyncPanel({
  client,
  configured,
  onOpenIntegrations,
}: {
  client: AgentClient;
  configured: boolean;
  onOpenIntegrations?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const action = useAction();
  const loader = useLoader<{
    paths?: Array<{
      id: number;
      sourcePath: string;
      localPath: string;
      sourceType?: string;
      enableCron?: boolean;
    }>;
    runs?: Array<{
      id: number;
      status?: string;
      createdAt?: string;
      message?: string;
    }>;
  }>(() => (configured ? client.getQMediaSyncOverview() : Promise.resolve({})));

  if (!configured) {
    return (
      <UnconfiguredEmpty
        name="QMediaSync"
        onOpenIntegrations={onOpenIntegrations}
      />
    );
  }

  async function trigger(pathId: number) {
    const res = await action.run(
      () => client.triggerQMediaSync(pathId),
      t("已触发目录同步任务")
    );
    if (res.ok) await loader.reload();
  }

  return (
    <div className="st-stack">
      <Feedback message={action.message} error={action.error} />
      <div className="panel-heading">
        <Typography.Text strong>{t("同步路径列表")}</Typography.Text>
        <Button
          icon={<IconRefresh />}
          loading={loader.status === "loading"}
          onClick={() => void loader.reload()}
        >
          {t("刷新")}
        </Button>
      </div>
      <Loaded loader={loader} label="QMediaSync">
        {(data) => {
          const paths = data.paths ?? [];
          if (paths.length === 0) {
            return <Empty description={t("暂无同步路径。")} />;
          }
          return (
            <ul className="st-list">
              {paths.map((p) => (
                <li key={p.id} className="st-item">
                  <div className="st-item-main">
                    <div className="st-item-title">
                      <Typography.Text strong>{p.localPath}</Typography.Text>
                      {p.sourceType ? (
                        <Tag type="light">{p.sourceType}</Tag>
                      ) : null}
                      {p.enableCron ? (
                        <Tag color="green" type="light">
                          {t("定时同步")}
                        </Tag>
                      ) : null}
                    </div>
                    <Typography.Text type="tertiary" size="small">
                      {p.sourcePath}
                    </Typography.Text>
                  </div>
                  <div className="st-item-actions">
                    <Button
                      size="small"
                      theme="solid"
                      type="primary"
                      icon={<IconPlay />}
                      loading={action.busy}
                      onClick={() => void trigger(p.id)}
                    >
                      {t("立即同步")}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          );
        }}
      </Loaded>
    </div>
  );
}

function QuarkAutoSavePanel({
  client,
  configured,
  onOpenIntegrations,
}: {
  client: AgentClient;
  configured: boolean;
  onOpenIntegrations?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const action = useAction();
  const loader = useLoader<{
    tasks?: Array<{
      taskname: string;
      shareurl: string;
      savepath: string;
    }>;
    crontab?: string;
  }>(() => (configured ? client.getQuarkAutoSaveTasks() : Promise.resolve({})));
  const [addOpen, setAddOpen] = useState(false);
  const [taskname, setTaskname] = useState("");
  const [shareurl, setShareurl] = useState("");
  const [savepath, setSavepath] = useState("");
  const [runOutput, setRunOutput] = useState("");

  if (!configured) {
    return (
      <UnconfiguredEmpty
        name="Quark Auto Save"
        onOpenIntegrations={onOpenIntegrations}
      />
    );
  }

  async function addTask() {
    if (!taskname.trim() || !shareurl.trim() || !savepath.trim()) {
      action.fail(t("请填写任务名称、分享链接和保存路径。"));
      return;
    }
    const res = await action.run(
      () =>
        client.addQuarkAutoSaveTask({
          taskname: taskname.trim(),
          shareurl: shareurl.trim(),
          savepath: savepath.trim(),
        }),
      t("已添加自动转存任务")
    );
    if (res.ok) {
      setTaskname("");
      setShareurl("");
      setSavepath("");
      setAddOpen(false);
      await loader.reload();
    }
  }

  async function runAll() {
    const res = await action.run(
      () => client.runQuarkAutoSave(),
      t("已完成自动转存运行")
    );
    if (res.ok && res.result) {
      const out = (res.result as { output?: string }).output ?? "";
      if (out) setRunOutput(out);
    }
  }

  return (
    <div className="st-stack">
      <Feedback message={action.message} error={action.error} />
      <div className="panel-heading">
        <Typography.Text type="tertiary" size="small">
          {loader.data?.crontab
            ? t("Crontab：{cron}", { cron: loader.data.crontab })
            : "Quark Auto Save"}
        </Typography.Text>
        <Space wrap>
          <Button icon={<IconPlus />} onClick={() => setAddOpen(true)}>
            {t("添加任务")}
          </Button>
          <Button
            theme="solid"
            type="primary"
            icon={<IconPlay />}
            loading={action.busy}
            onClick={() => void runAll()}
          >
            {t("立即运行全部")}
          </Button>
          <Button
            icon={<IconRefresh />}
            loading={loader.status === "loading"}
            onClick={() => void loader.reload()}
          >
            {t("刷新")}
          </Button>
        </Space>
      </div>

      {runOutput ? <pre className="st-block">{runOutput}</pre> : null}

      <Loaded loader={loader} label="Quark Auto Save">
        {(data) => {
          const tasks = data.tasks ?? [];
          if (tasks.length === 0) {
            return <Empty description={t("暂无夸克自动转存任务。")} />;
          }
          return (
            <ul className="st-list">
              {tasks.map((task, idx) => (
                <li key={`${task.taskname}:${idx}`} className="st-item">
                  <div className="st-item-main">
                    <div className="st-item-title">
                      <Typography.Text strong>{task.taskname}</Typography.Text>
                      <Tag type="light">{task.savepath}</Tag>
                    </div>
                    <Typography.Text type="tertiary" size="small">
                      {task.shareurl}
                    </Typography.Text>
                  </div>
                </li>
              ))}
            </ul>
          );
        }}
      </Loaded>

      <Modal
        visible={addOpen}
        title={t("添加夸克自动转存任务")}
        okText={t("添加")}
        cancelText={t("取消")}
        confirmLoading={action.busy}
        onCancel={() => setAddOpen(false)}
        onOk={() => void addTask()}
      >
        <div className="st-form">
          <Field label={t("任务名称")} required>
            <Input value={taskname} onChange={setTaskname} />
          </Field>
          <Field label={t("夸克分享链接")} required>
            <Input
              value={shareurl}
              placeholder="https://pan.quark.cn/s/..."
              onChange={setShareurl}
            />
          </Field>
          <Field label={t("保存路径")} required>
            <Input
              value={savepath}
              placeholder="/来自：分享/剧集"
              onChange={setSavepath}
            />
          </Field>
        </div>
      </Modal>
    </div>
  );
}

interface ArrResultItem {
  id: number;
  title: string;
  year?: number;
  mediaType: "movie" | "tv";
  overview?: string;
  inLibrary?: boolean;
  raw?: unknown;
}

function ArrRequestsPanel({
  client,
  configured,
  onOpenIntegrations,
}: {
  client: AgentClient;
  configured: { radarr: boolean; sonarr: boolean; seerr: boolean };
  onOpenIntegrations?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const action = useAction();
  const available = [
    ...(configured.seerr
      ? [{ value: "seerr", label: "Jellyseerr / Overseerr" }]
      : []),
    ...(configured.radarr ? [{ value: "radarr", label: "Radarr (电影)" }] : []),
    ...(configured.sonarr ? [{ value: "sonarr", label: "Sonarr (剧集)" }] : []),
  ];
  const [service, setService] = useState<"radarr" | "sonarr" | "seerr">(
    (available[0]?.value as "radarr" | "sonarr" | "seerr") ?? "seerr"
  );
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<ArrResultItem[]>([]);
  const [requesting, setRequesting] = useState<ArrResultItem | null>(null);
  const [options, setOptions] = useState<{
    rootFolders: Array<{ id: number; path: string }>;
    qualityProfiles: Array<{ id: number; name: string }>;
  } | null>(null);
  const [rootFolder, setRootFolder] = useState("");
  const [qualityId, setQualityId] = useState<number | undefined>(undefined);

  if (available.length === 0) {
    return (
      <UnconfiguredEmpty
        name="Radarr / Sonarr / Seerr"
        onOpenIntegrations={onOpenIntegrations}
      />
    );
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    action.fail("");
    try {
      const res = (await client.searchArr(service, query.trim())) as {
        results?: ArrResultItem[];
      };
      setResults(res.results ?? []);
    } catch (error) {
      action.fail(connectionError(error));
    } finally {
      setSearching(false);
    }
  }

  async function startRequest(item: ArrResultItem) {
    if (service === "seerr") {
      await action.run(
        () =>
          client.submitArrRequest({
            service: "seerr",
            mediaType: item.mediaType,
            item,
          }),
        t("已提交点播请求：{title}", { title: item.title })
      );
      return;
    }
    setRequesting(item);
    try {
      const opts = (await client.getArrOptions(service)) as {
        rootFolders: Array<{ id: number; path: string }>;
        qualityProfiles: Array<{ id: number; name: string }>;
      };
      setOptions(opts);
      setRootFolder(opts.rootFolders[0]?.path ?? "");
      setQualityId(opts.qualityProfiles[0]?.id);
    } catch (error) {
      action.fail(connectionError(error));
      setRequesting(null);
    }
  }

  async function confirmArrAdd() {
    if (!requesting || service === "seerr") return;
    const res = await action.run(
      () =>
        client.submitArrRequest({
          service,
          mediaType: requesting.mediaType,
          item: requesting.raw ?? requesting,
          rootFolderPath: rootFolder,
          qualityProfileId: qualityId,
        }),
      t("已添加到 {service}：{title}", {
        service,
        title: requesting.title,
      })
    );
    if (res.ok) setRequesting(null);
  }

  return (
    <div className="st-stack">
      <Feedback message={action.message} error={action.error} />
      <form className="st-row" onSubmit={(e) => void search(e)}>
        <Select
          value={service}
          style={{ width: 200 }}
          optionList={available}
          onChange={(v) => {
            setService(v as "radarr" | "sonarr" | "seerr");
            setResults([]);
          }}
        />
        <Input
          value={query}
          placeholder={t("搜索电影或剧集名称…")}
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

      {results.length > 0 ? (
        <ul className="st-list">
          {results.map((item) => (
            <li key={`${item.mediaType}:${item.id}`} className="st-item">
              <div className="st-item-main">
                <div className="st-item-title">
                  <Typography.Text strong>{item.title}</Typography.Text>
                  {item.year ? <Tag type="light">{item.year}</Tag> : null}
                  <Tag color="blue" type="light">
                    {item.mediaType}
                  </Tag>
                  {item.inLibrary ? (
                    <Tag color="green" type="light">
                      {t("已在库中")}
                    </Tag>
                  ) : null}
                </div>
                {item.overview ? (
                  <Typography.Text type="tertiary" size="small">
                    {item.overview.slice(0, 180)}
                  </Typography.Text>
                ) : null}
              </div>
              <div className="st-item-actions">
                <Button
                  size="small"
                  theme="solid"
                  type="primary"
                  disabled={action.busy || Boolean(item.inLibrary)}
                  onClick={() => void startRequest(item)}
                >
                  {item.inLibrary ? t("已入库") : t("请求添加")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      <Modal
        visible={Boolean(requesting)}
        title={t("添加到媒体库：{title}", { title: requesting?.title ?? "" })}
        okText={t("确认添加")}
        cancelText={t("取消")}
        confirmLoading={action.busy}
        onCancel={() => setRequesting(null)}
        onOk={() => void confirmArrAdd()}
      >
        <div className="st-form">
          <Field label={t("根目录")}>
            <Select
              style={{ width: "100%" }}
              value={rootFolder}
              optionList={(options?.rootFolders ?? []).map((r) => ({
                value: r.path,
                label: r.path,
              }))}
              onChange={(v) => setRootFolder(String(v))}
            />
          </Field>
          <Field label={t("质量配置")}>
            <Select
              style={{ width: "100%" }}
              value={qualityId}
              optionList={(options?.qualityProfiles ?? []).map((p) => ({
                value: p.id,
                label: p.name,
              }))}
              onChange={(v) => setQualityId(Number(v))}
            />
          </Field>
        </div>
      </Modal>
    </div>
  );
}

export function MediaHub({
  client,
  bodyProps,
  section = "media",
  onOpenIntegrations,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
  section?: "media" | "cloud";
  onOpenIntegrations?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const isCloud = section === "cloud";
  const [tab, setTab] = useState(isCloud ? "cloudsaver" : "autobangumi");
  const statusLoader = useLoader<PersonalStatus>(() =>
    client.getPersonalStatus()
  );

  const configured = statusLoader.data?.configured ?? {
    cloudsaver: false,
    autobangumi: false,
    qmediasync: false,
    quarkAutoSave: false,
    radarr: false,
    sonarr: false,
    seerr: false,
  };

  // Semi's Tabs only reads direct TabPane children; a fragment wrapper would
  // collapse the bar into a single unlabeled tab, so panes are an array here.
  const panes = isCloud
    ? [
        <TabPane key="cloudsaver" tab="CloudSaver" itemKey="cloudsaver">
          <CloudSaverPanel
            client={client}
            configured={configured.cloudsaver}
            onOpenIntegrations={onOpenIntegrations}
          />
        </TabPane>,
        <TabPane key="quark" tab="Quark Auto Save" itemKey="quark">
          <QuarkAutoSavePanel
            client={client}
            configured={configured.quarkAutoSave}
            onOpenIntegrations={onOpenIntegrations}
          />
        </TabPane>,
      ]
    : [
        <TabPane key="autobangumi" tab="AutoBangumi" itemKey="autobangumi">
          <AutoBangumiPanel
            client={client}
            configured={configured.autobangumi}
            onOpenIntegrations={onOpenIntegrations}
          />
        </TabPane>,
        <TabPane key="qmediasync" tab="QMediaSync" itemKey="qmediasync">
          <QMediaSyncPanel
            client={client}
            configured={configured.qmediasync}
            onOpenIntegrations={onOpenIntegrations}
          />
        </TabPane>,
        <TabPane key="arr" tab={t("影视请求")} itemKey="arr">
          <ArrRequestsPanel
            client={client}
            configured={{
              radarr: configured.radarr,
              sonarr: configured.sonarr,
              seerr: configured.seerr,
            }}
            onOpenIntegrations={onOpenIntegrations}
          />
        </TabPane>,
      ];

  return (
    <SemiSurface bodyProps={bodyProps} className="settings-root">
      <Loaded loader={statusLoader} label={t("媒体与自用服务")}>
        {() => (
          <Tabs
            type="line"
            activeKey={tab}
            onChange={setTab}
            className="st-tabs-root"
          >
            {panes}
          </Tabs>
        )}
      </Loaded>
    </SemiSurface>
  );
}

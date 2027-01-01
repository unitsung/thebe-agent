import { PageAction, PageActions } from "../../shell/PageActions.tsx";
import { useEffect, useRef, useState } from "react";
import {
  Banner,
  Button,
  Card,
  Checkbox,
  Input,
  Modal,
  Pagination,
  Progress,
  Select,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  IconDelete,
  IconSmartphoneStroked,
  IconPause,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSearch,
} from "@douyinfe/semi-icons";
import { useAdminLocale } from "../../shared/locale.tsx";
import type { AdminApi } from "../../shared/types.ts";
import { MediaHandoff } from "./MediaHandoff.tsx";
import type { ResourceProps, LanguageCopy } from "./MediaQuery.ts";
import {
  engines,
  phases,
  formatBytes,
  formatEta,
  actionable,
  applyDownload,
  loadQueue,
  sourceLink,
  type Queue,
  type Change,
  type Engine,
  type Control,
} from "./DownloadsQueue.ts";

type Filter = { phase: string; engine: string; query: string; page: number };
const filters = new WeakMap<AdminApi, Filter>();
export function Downloads({ apiCall, paused, onPair }: ResourceProps) {
  const { language, t } = useAdminLocale();
  const copy: LanguageCopy = (zh, en) => (language === "zh-CN" ? zh : en);
  const [data, set] = useState<Queue>();
  const [version, refresh] = useState(0);
  const [failed, fail] = useState(false);
  const [busy, pending] = useState(false);
  const [change, ask] = useState<Change>();
  const [confirmed, confirm] = useState(false);
  const [typed, type] = useState("");
  const [showApp, open] = useState(false);
  const [filter, select] = useState<Filter>(
    () => filters.get(apiCall) ?? { phase: "", engine: "", query: "", page: 1 }
  );
  const [result, report] = useState<
    "submitted" | "absent" | "observed" | "unknown"
  >();
  const lock = useRef(false);
  const live = useRef(false);
  const blocked = useRef(paused);
  useEffect(() => {
    blocked.current = paused;
  }, [paused]);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, [apiCall]);
  useEffect(() => {
    let active = true;
    set(undefined);
    fail(false);
    void loadQueue(apiCall).then(
      (value) => {
        if (active) set(value);
      },
      () => {
        if (active) fail(true);
      }
    );
    return () => {
      active = false;
    };
  }, [apiCall, version]);
  const edit = (patch: Partial<Filter>) => {
    const next = { ...filter, page: 1, ...patch };
    filters.set(apiCall, next);
    select(next);
  };
  const show = (next?: Change) => {
    confirm(false);
    type("");
    ask(next);
  };
  const add = copy("添加下载", "Add download");
  const app = copy("在 App 中打开下载列表", "Open downloads in app");
  const actions = {
    pause: copy("暂停", "Pause"),
    resume: copy("继续", "Resume"),
    remove: copy("移除任务并保留文件", "Remove task and keep files"),
    remove_with_files: copy("移除任务及文件", "Remove task and files"),
  };
  const status = {
    queued: copy("排队中", "Queued"),
    downloading: copy("下载中", "Downloading"),
    paused: copy("已暂停", "Paused"),
    error: copy("出错", "Error"),
    completed: copy("已完成", "Completed"),
  };
  const messages = {
    submitted: copy(
      "下载器已受理，请在队列中确认进度。",
      "Submission accepted. Check the downloader for progress."
    ),
    absent: copy(
      "当前队列已不再列出该任务，请单独核实文件状态。",
      "No longer in the visible queue. Check the files separately."
    ),
    observed: copy("已核实队列变化。", "Queue change verified."),
    unknown: copy(
      "未能确认结果。请先刷新核对，避免重复操作。",
      "Result unconfirmed. Refresh and check the downloader before trying again."
    ),
  };
  const disabled =
    paused || busy || !data?.revision || data.partial || result === "unknown";
  const rows =
    data?.rows.filter(
      (row) =>
        (!filter.phase || filter.phase === row.phase) &&
        (!filter.engine || filter.engine === row.engine) &&
        row.name.toLowerCase().includes(filter.query.trim().toLowerCase())
    ) ?? [];
  const size = 12;
  const page = Math.min(
    filter.page,
    Math.max(1, Math.ceil(rows.length / size))
  );
  const destructive = change?.action === "remove_with_files";
  const allowed = !!(
    data &&
    change &&
    !disabled &&
    actionable(data, change) &&
    (change.action !== "add" || confirmed) &&
    (!destructive || typed === "DELETE")
  );
  async function submit() {
    if (!allowed || !data || !change || lock.current) return;
    lock.current = true;
    pending(true);
    try {
      const receipt = await applyDownload(
        apiCall,
        data,
        change,
        () => live.current && !blocked.current
      );
      if (live.current) report(receipt);
    } catch {
      if (live.current) report("unknown");
    } finally {
      lock.current = false;
      if (live.current) {
        pending(false);
        show();
        refresh((n) => n + 1);
      }
    }
  }
  const trigger = (
    key: string,
    label: string,
    icon: React.ReactNode,
    run: () => void,
    off = false,
    danger = false
  ) => (
    <Tooltip key={key} content={label}>
      <Button
        id={key}
        aria-label={label}
        theme="borderless"
        type={danger ? "danger" : "primary"}
        icon={icon}
        disabled={off}
        onClick={run}
      />
    </Tooltip>
  );
  return (
    <div className="acp-settings" style={{ overflowWrap: "anywhere" }}>
      <PageActions>
        <PageAction
          id="downloads-refresh"
          label={t("Refresh")}
          icon={<IconRefresh />}
          disabled={busy}
          onClick={() => {
            report(undefined);
            refresh((v) => v + 1);
          }}
        />
        {!!data?.options.length && (
          <PageAction
            id="downloads-new"
            label={add}
            icon={<IconPlus />}
            disabled={disabled}
            onClick={() =>
              show({ action: "add", engine: data.options[0]!, url: "" })
            }
          />
        )}
        <PageAction
          id="downloads-app"
          label={app}
          icon={<IconSmartphoneStroked />}
          onClick={() => open(true)}
        />
      </PageActions>
      {result && (
        <Banner
          type={result === "unknown" ? "warning" : "info"}
          description={messages[result]}
          closeIcon={null}
        />
      )}
      {failed ? (
        <Banner
          type="warning"
          closeIcon={null}
          description={copy(
            "无法读取队列，请核对下载服务。",
            "Queue unavailable. Check the downloader."
          )}
        />
      ) : !data ? (
        <Spin />
      ) : (
        <>
          {!data.configured && (
            <Banner
              type="info"
              closeIcon={null}
              description={
                data.options.includes("openlist")
                  ? copy(
                      "OpenList 支持离线提交。请在 OpenList 中查看进度。",
                      "OpenList accepts submissions. Check progress in OpenList."
                    )
                  : copy(
                      "请在服务连接中配置下载器。",
                      "Configure a downloader in service connections."
                    )
              }
            />
          )}
          {data.configured && (
            <>
              {(data.partial || !data.revision || paused) && (
                <Banner
                  type="warning"
                  closeIcon={null}
                  description={
                    paused
                      ? copy(
                          "维护期间暂停操作。",
                          "Controls paused for maintenance."
                        )
                      : copy(
                          "无法完整核实队列或配置版本，目前仅可查看。",
                          "Queue or configuration could not be verified. Read only."
                        )
                  }
                />
              )}
              <Input
                id="downloads-search"
                aria-label={copy("在当前队列中搜索", "Search visible queue")}
                showClear
                prefix={<IconSearch />}
                placeholder={copy("在当前队列中搜索", "Search visible queue")}
                value={filter.query}
                onChange={(query) => edit({ query })}
              />
              <Space wrap>
                <Select
                  aria-label={copy("下载器", "Engine")}
                  value={filter.engine}
                  onChange={(key) => edit({ engine: String(key) })}
                >
                  <Select.Option value="">
                    {copy("全部下载器", "All engines")}
                  </Select.Option>
                  {data.options
                    .filter((e) => e !== "openlist")
                    .map((e) => (
                      <Select.Option key={e} value={e}>
                        {engines[e]}
                      </Select.Option>
                    ))}
                </Select>
                <Select
                  aria-label={copy("状态", "Status")}
                  value={filter.phase}
                  onChange={(key) => edit({ phase: String(key) })}
                >
                  <Select.Option value="">
                    {copy("全部状态", "All statuses")}
                  </Select.Option>
                  {phases.map((key) => (
                    <Select.Option key={key} value={key}>
                      {status[key]}
                    </Select.Option>
                  ))}
                </Select>
                <Typography.Text type="tertiary">
                  {copy("本次读取 ", "Visible ")}
                  {rows.length} / {data.rows.length} ·{" "}
                  {copy("最多 200 项", "Up to 200")}
                </Typography.Text>
              </Space>
              {!rows.length && (
                <Typography.Text>
                  {copy(
                    "当前队列中没有匹配的下载。",
                    "No matching downloads in this queue."
                  )}
                </Typography.Text>
              )}
              {rows.slice((page - 1) * size, page * size).map((row, index) => {
                const display = (action: Control) =>
                  trigger(
                    "downloads-" + action + "-" + index,
                    actions[action],
                    action === "pause" ? (
                      <IconPause />
                    ) : action === "resume" ? (
                      <IconPlay />
                    ) : (
                      <IconDelete />
                    ),
                    () => show({ action, row }),
                    disabled || !actionable(data, { action, row }),
                    action.startsWith("remove")
                  );
                return (
                  <Card key={row.engine + row.hash + index}>
                    <div className="acp-settings">
                      <Typography.Text strong>{row.name}</Typography.Text>
                      <Space wrap>
                        <Tag>{engines[row.engine]}</Tag>
                        <Tag>{status[row.phase]}</Tag>
                        <Typography.Text type="tertiary">
                          {formatBytes(row.size)}
                          {row.speed !== undefined &&
                            " · " + formatBytes(row.speed) + "/s"}
                          {!!row.eta && " · " + formatEta(row.eta)}
                        </Typography.Text>
                      </Space>
                      {row.progress !== undefined && (
                        <Progress
                          percent={Math.round(row.progress * 100)}
                          showInfo
                        />
                      )}
                      <Space wrap>
                        {row.capabilities
                          .filter(
                            (action) =>
                              action !== "remove_with_files" ||
                              !row.capabilities.includes("remove")
                          )
                          .map(display)}
                      </Space>
                    </div>
                  </Card>
                );
              })}
              {rows.length > size && (
                <Pagination
                  total={rows.length}
                  pageSize={size}
                  currentPage={page}
                  onPageChange={(page) => edit({ page })}
                />
              )}
            </>
          )}
          {change && (
            <Modal
              visible
              title={change.action === "add" ? add : actions[change.action]}
              okText={change.action === "add" ? add : actions[change.action]}
              cancelText={t("Cancel")}
              okButtonProps={{
                disabled: !allowed,
                type: change.action.startsWith("remove") ? "danger" : "primary",
              }}
              confirmLoading={busy}
              maskClosable={false}
              onCancel={() => {
                if (!busy) show();
              }}
              onOk={() => void submit()}
            >
              <div className="acp-settings">
                {change.action === "add" ? (
                  <>
                    <Select
                      aria-label={copy("目标下载器", "Target downloader")}
                      value={change.engine}
                      disabled={busy}
                      onChange={(key) =>
                        show({ ...change, engine: key as Engine })
                      }
                    >
                      {data.options.map((key) => (
                        <Select.Option key={key} value={key}>
                          {engines[key]}
                        </Select.Option>
                      ))}
                    </Select>
                    <Input
                      id="download-address"
                      autoComplete="off"
                      placeholder={copy(
                        "HTTP(S) 地址或磁力链接",
                        "HTTP(S) URL or magnet link"
                      )}
                      maxLength={4096}
                      disabled={busy}
                      value={change.url}
                      onChange={(url) => show({ ...change, url })}
                    />
                    {!!change.url && !sourceLink(change.url) && (
                      <Typography.Text type="danger">
                        {copy(
                          "请使用不含凭据的有效链接。",
                          "Use a valid link without credentials."
                        )}
                      </Typography.Text>
                    )}
                    <Checkbox
                      checked={confirmed}
                      disabled={busy}
                      onChange={(e) => confirm(!!e.target.checked)}
                    >
                      {copy(
                        "我有权下载此资源，已核对目标下载器及其默认保存目录。",
                        "I am authorized to download this resource and have checked the engine and its default destination."
                      )}
                    </Checkbox>
                  </>
                ) : (
                  <>
                    <Typography.Text strong>{change.row.name}</Typography.Text>
                    <Typography.Text>
                      {engines[change.row.engine]} · {status[change.row.phase]}{" "}
                      · {formatBytes(change.row.size)}
                    </Typography.Text>
                    {change.row.capabilities.includes("remove_with_files") &&
                      change.row.capabilities.includes("remove") &&
                      change.action.startsWith("remove") && (
                        <Checkbox
                          checked={destructive}
                          disabled={busy}
                          onChange={(e) =>
                            show({
                              row: change.row,
                              action: e.target.checked
                                ? "remove_with_files"
                                : "remove",
                            })
                          }
                        >
                          {actions.remove_with_files}
                        </Checkbox>
                      )}
                    {destructive && (
                      <>
                        <Banner
                          type="danger"
                          closeIcon={null}
                          description={copy(
                            "文件可能永久丢失，aria2 还可能运行清理脚本。请输入 DELETE 确认。",
                            "Files may be permanently lost. aria2 may run a cleanup script. Type DELETE to confirm."
                          )}
                        />
                        <Input
                          value={typed}
                          onChange={type}
                          disabled={busy}
                          aria-label="DELETE"
                        />
                      </>
                    )}
                  </>
                )}
              </div>
            </Modal>
          )}
        </>
      )}
      {showApp && (
        <MediaHandoff
          apiCall={apiCall}
          onPair={onPair}
          item={{ category: "downloads" }}
          onClose={() => open(false)}
        />
      )}
    </div>
  );
}

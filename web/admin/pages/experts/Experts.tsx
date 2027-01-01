import { useState } from "react";
import {
  Banner,
  Button,
  Empty,
  Input,
  Radio,
  RadioGroup,
  Select,
  Table,
  Tag,
  Typography,
} from "@douyinfe/semi-ui-19";
import {
  IconEdit,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSearch,
} from "@douyinfe/semi-icons";
import {
  pathName,
  when,
  type AdminApi,
  type Json,
} from "../../shared/types.ts";
import {
  activeRun,
  catalog,
  listings,
  profilesPath,
  root,
  worker,
  type Profile,
  type Listing,
  type Worker,
} from "./contracts.ts";
import { ExpertPanel, LoadFailure, Status, type Panel } from "./Panels.tsx";
import { useExpertCopy, useRead } from "./request.ts";
import "./experts.css";

function workers(data: Json) {
  if (!Array.isArray(data.subagents)) throw new Error("Incompatible response");
  return data.subagents.map((row) => worker(row));
}
const needsUpdate = (rows: Worker[]) => rows.some(activeRun);

// Web Next's roster and isolated runs use Core's profile and worker endpoints.
// Keep the external catalog opt-in, including its requests for profile details.
export function Experts({
  apiCall,
  paused,
  openTasks,
}: {
  apiCall: AdminApi;
  paused: boolean;
  openTasks: () => void;
}) {
  const { copy, t, zh, language } = useExpertCopy();
  const [tab, select] = useState("profiles");
  const [source, setSource] = useState("market");
  const [query, search] = useState("");
  const [panel, show] = useState<Panel>();
  const [receipt, record] = useState("");
  const profiles = useRead(apiCall, profilesPath, catalog);
  const runList = useRead(
    apiCall,
    tab === "runs" ? root : "",
    workers,
    needsUpdate
  );
  const params = "?source=" + source + "&locale=" + (zh ? "zh" : "en");
  const directory = useRead(
    apiCall,
    tab === "library" ? root + "/library" + params : "",
    listings
  );
  const current =
    tab === "profiles" ? profiles : tab === "runs" ? runList : directory;
  const blocked = paused || !profiles.data?.supported;
  const match = (...items: string[]) =>
    items
      .join(" ")
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase());
  const common = {
    size: "small" as const,
    pagination: { pageSize: 8, showTotal: true },
    loading: !current.data && !current.error,
    showHeader: false,
    empty: (
      <Empty
        description={
          query
            ? t("No matching items")
            : tab === "runs"
              ? copy("No runs yet.", "还没有运行记录。")
              : copy("No experts available.", "暂无可用专家。")
        }
      />
    ),
  };
  const placeholder = copy("Search experts or tasks", "搜索专家或任务");
  function refresh() {
    profiles.reload();
    if (tab !== "profiles") current.reload();
  }
  return (
    <section className="experts">
      <div className="expert-toolbar">
        <RadioGroup
          type="button"
          value={tab}
          aria-label={copy("Expert center", "专家中心")}
          onChange={({ target }) => {
            select(String(target.value));
            search("");
          }}
        >
          <Radio value="profiles">{copy("Experts", "我的专家")}</Radio>
          <Radio value="runs">{copy("Runs", "运行记录")}</Radio>
          <Radio value="library">{copy("Library", "专家库")}</Radio>
        </RadioGroup>
        <div className="row-actions">
          <Button
            theme="borderless"
            icon={<IconRefresh />}
            title={t("Refresh")}
            aria-label={t("Refresh")}
            onClick={refresh}
          />
          <Button
            id="experts-new"
            disabled={blocked}
            theme="solid"
            icon={<IconPlus />}
            onClick={() => show({ kind: "editor" })}
          >
            {copy("New expert", "新建专家")}
          </Button>
        </div>
      </div>
      {receipt && (
        <Banner
          type="success"
          description={receipt}
          onClose={() => record("")}
        />
      )}
      {profiles.data && !profiles.data.supported && (
        <Banner
          type="warning"
          closeIcon={null}
          description={copy(
            "Update Core to configure and run experts here.",
            "请升级 Core 以在此配置并运行专家。"
          )}
        />
      )}
      {tab === "library" && (
        <Typography.Text type="secondary">
          {copy(
            "Octop templates are external. Review their instructions before saving a local copy.",
            "Octop 模板来自外部。保存本地副本前请检查指令。"
          )}
        </Typography.Text>
      )}
      <div className="expert-toolbar">
        <Input
          id="experts-search"
          prefix={<IconSearch />}
          showClear
          value={query}
          onChange={search}
          aria-label={placeholder}
          placeholder={placeholder}
        />
        {tab === "library" && (
          <Select
            value={source}
            aria-label={copy("Catalog", "目录")}
            onChange={(v) => setSource(String(v))}
            optionList={[
              { value: "market", label: "Octop Market" },
              { value: "library", label: copy("Role library", "角色库") },
            ]}
          />
        )}
      </div>
      {Boolean(profiles.error) && (
        <LoadFailure error={profiles.error} reload={profiles.reload} />
      )}
      {tab !== "profiles" && Boolean(current.error) && (
        <LoadFailure error={current.error} reload={current.reload} />
      )}
      {!current.error && (
        <div className="table-wrap">
          {tab === "profiles" ? (
            <Table<Profile>
              {...common}
              rowKey="name"
              key={query}
              dataSource={
                profiles.data?.profiles.filter((row) =>
                  match(row.name, row.description, ...(row.tools ?? []))
                ) ?? []
              }
              columns={[
                {
                  dataIndex: "name",
                  render: (_, p) => (
                    <div className="expert-row">
                      <div className="expert-info">
                        <div className="row-actions">
                          <Typography.Text strong>{p.name}</Typography.Text>
                          <Tag>{t(p.scope)}</Tag>
                          <Tag color={p.readOnly ? "green" : "orange"}>
                            {p.readOnly
                              ? copy("Read-only", "只读")
                              : copy("Check permissions", "需核对权限")}
                          </Tag>
                        </div>
                        <span>{p.description}</span>
                        <span className="row-secondary">
                          {p.model
                            ? p.model.providerId + " / " + p.model.modelId
                            : copy("Parent model", "沿用父会话模型")}{" "}
                          · {p.maxTurns ?? 5} {copy("turns", "轮")}{" "}
                          {p.maxTokens && " · " + p.maxTokens + " tokens"}
                        </span>
                        {p.tools?.length ? (
                          <span className="row-secondary">
                            {p.tools.join(" · ")}
                          </span>
                        ) : null}
                      </div>
                      <div className="row-actions">
                        {p.scope === "global" && (
                          <Button
                            theme="borderless"
                            type="tertiary"
                            icon={<IconEdit />}
                            aria-label={t("Edit") + " " + p.name}
                            title={t("Edit")}
                            disabled={!profiles.data?.supported}
                            onClick={() =>
                              show({ kind: "editor", name: p.name })
                            }
                          />
                        )}
                        <Button
                          disabled={blocked}
                          icon={<IconPlay />}
                          onClick={() => show({ kind: "run", profile: p })}
                        >
                          {copy("Run", "运行")}
                        </Button>
                      </div>
                    </div>
                  ),
                },
              ]}
            />
          ) : tab === "runs" ? (
            <Table<Worker>
              {...common}
              rowKey="runId"
              key={"runs" + query}
              dataSource={
                runList.data?.filter((row) =>
                  match(row.profileName, row.task, row.runId, row.status)
                ) ?? []
              }
              columns={[
                {
                  dataIndex: "runId",
                  render: (_, row) => (
                    <div className="expert-row">
                      <div className="expert-info">
                        <div className="row-actions">
                          <Typography.Text strong>
                            {row.profileName}
                          </Typography.Text>
                          <Status run={row} />
                        </div>
                        <span className="expert-preview">{row.task}</span>
                        <span className="row-secondary">
                          {when(row.createdAt, language)} · {row.turns} /{" "}
                          {row.maxTurns} {copy("turns", "轮")}
                        </span>
                      </div>
                      <Button
                        onClick={() => show({ kind: "receipt", id: row.runId })}
                      >
                        {t("Details")}
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          ) : (
            <Table<Listing>
              {...common}
              rowKey="id"
              key={source + query}
              dataSource={
                directory.data?.filter((row) =>
                  match(row.label, row.slug, row.description)
                ) ?? []
              }
              columns={[
                {
                  dataIndex: "label",
                  render: (_, row) => (
                    <div className="expert-row">
                      <div className="expert-info">
                        <Typography.Text strong>{row.label}</Typography.Text>
                        <span>{row.description}</span>
                      </div>
                      <Button
                        disabled={blocked || row.installed}
                        onClick={() =>
                          show({
                            kind: "editor",
                            source:
                              root +
                              "/library/detail" +
                              params +
                              "&id=" +
                              pathName(row.id),
                          })
                        }
                      >
                        {row.installed
                          ? copy("Installed", "已安装")
                          : copy("Review", "检查模板")}
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          )}
        </div>
      )}
      {panel && (
        <ExpertPanel
          panel={panel}
          apiCall={apiCall}
          paused={paused}
          openTasks={openTasks}
          close={() => show(undefined)}
          changed={(id) => {
            if (id) {
              select("runs");
              search("");
              runList.reload();
              show({ kind: "receipt", id });
            } else {
              show(undefined);
              select("profiles");
              search("");
              profiles.reload();
              record(copy("Expert settings updated.", "专家配置已更新。"));
            }
          }}
        />
      )}
    </section>
  );
}

import { useTablePaging } from "../../shared/Pager.tsx";
import { PageAction, PageActions } from "../../shell/PageActions.tsx";
import { useState } from "react";
import { ExtensionIcon } from "../extensions/ExtensionDetails.tsx";
import {
  Banner,
  Button,
  Empty,
  Input,
  Tabs,
  Table,
  Tag,
} from "@douyinfe/semi-ui-19";
import {
  IconEdit,
  IconChevronRight,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSearch,
} from "@douyinfe/semi-icons";
import { when, type AdminApi, type Json } from "../../shared/types.ts";
import {
  activeRun,
  catalog,
  profilesPath,
  root,
  worker,
  type Profile,
  type Worker,
} from "./contracts.ts";
import { ExpertPanel, LoadFailure, Status, type Panel } from "./Panels.tsx";
import { useExpertCopy, useRead } from "./request.ts";
import { compactTokens } from "../usage/costs.ts";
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
  const { copy, t, language } = useExpertCopy();
  const paging = useTablePaging();
  const [tab, select] = useState("profiles");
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
  const current = tab === "runs" ? runList : profiles;
  const blocked = paused || !profiles.data?.supported;
  const match = (...items: string[]) =>
    items
      .join(" ")
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase());
  const common = {
    size: "small" as const,
    pagination: paging(),
    loading: !current.data && !current.error,
    showHeader: false,
    empty: (
      <Empty
        description={
          query
            ? t("No matching items")
            : tab === "runs"
              ? copy("No runs yet.", "还没有运行记录。")
              : copy("No experts available.", "暂无子代理。")
        }
      />
    ),
  };
  const placeholder = copy("Search experts or tasks", "搜索子代理或任务");
  function refresh() {
    profiles.reload();
    if (tab !== "profiles") current.reload();
  }
  return (
    <section className="experts">
      <Tabs
        type="line"
        activeKey={tab}
        onChange={(key) => {
          select(key);
          search("");
        }}
        tabList={[
          { itemKey: "profiles", tab: copy("Profiles", "子代理配置") },
          { itemKey: "runs", tab: copy("Runs", "运行记录") },
        ]}
      />
      <PageActions>
        <PageAction
          icon={<IconRefresh />}
          label={t("Refresh")}
          onClick={refresh}
        />
        <PageAction
          id="experts-new"
          icon={<IconPlus />}
          label={copy("New expert", "新建子代理")}
          disabled={blocked}
          onClick={() => show({ kind: "editor" })}
        />
      </PageActions>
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
            "请升级 Core 以在此配置并运行子代理。"
          )}
        />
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
      </div>
      {Boolean(profiles.error) && (
        <LoadFailure error={profiles.error} reload={profiles.reload} />
      )}
      {tab !== "profiles" && Boolean(current.error) && (
        <LoadFailure error={current.error} reload={current.reload} />
      )}
      {!current.error && (
        <div className="card-grid">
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
                    <div className="entity">
                      <div className="entity-head">
                        <ExtensionIcon name={p.name} />
                        <div className="entity-title">
                          <strong>{p.name}</strong>
                          <div className="entity-tags">
                            <Tag>{t(p.scope)}</Tag>
                            <Tag color={p.readOnly ? "green" : "orange"}>
                              {p.readOnly
                                ? copy("Read-only", "只读")
                                : copy("Check permissions", "需核对权限")}
                            </Tag>
                          </div>
                        </div>
                      </div>
                      <p className="entity-desc" title={p.description}>
                        {p.description}
                      </p>
                      {p.tools?.length ? (
                        <div className="entity-chips">
                          {p.tools.slice(0, 5).map((tool) => (
                            <span key={tool}>{tool}</span>
                          ))}
                          {p.tools.length > 5 && (
                            <span title={p.tools.slice(5).join(", ")}>
                              +{p.tools.length - 5}
                            </span>
                          )}
                        </div>
                      ) : null}
                      <div className="entity-foot">
                        <span className="entity-meta">
                          {p.model
                            ? p.model.providerId + " / " + p.model.modelId
                            : copy("Parent model", "沿用父会话模型")}
                          {" · " + (p.maxTurns ?? 5) + " "}
                          {copy("turns", "轮")}
                          {p.maxTokens &&
                            " · " + compactTokens(p.maxTokens) + " Token"}
                        </span>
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
                            aria-label={copy("Run", "运行") + " · " + p.name}
                            onClick={() => show({ kind: "run", profile: p })}
                          >
                            {copy("Run", "运行")}
                          </Button>
                        </div>
                      </div>
                    </div>
                  ),
                },
              ]}
            />
          ) : (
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
                    <div className="entity">
                      <div className="entity-head">
                        <ExtensionIcon name={row.profileName} />
                        <div className="entity-title">
                          <strong>{row.profileName}</strong>
                          <div className="entity-tags">
                            <Status run={row} />
                          </div>
                        </div>
                      </div>
                      <p className="entity-desc" title={row.task}>
                        {row.task}
                      </p>
                      <div className="entity-foot">
                        <span className="entity-meta">
                          {when(row.createdAt, language)} · {row.turns} /{" "}
                          {row.maxTurns} {copy("turns", "轮")}
                        </span>
                        <PageAction
                          icon={<IconChevronRight />}
                          label={t("Details") + " · " + row.profileName}
                          onClick={() =>
                            show({ kind: "receipt", id: row.runId })
                          }
                        />
                      </div>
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
              record(copy("Expert settings updated.", "子代理配置已更新。"));
            }
          }}
        />
      )}
    </section>
  );
}

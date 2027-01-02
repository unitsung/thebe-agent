import { useState } from "react";
import { Banner, Button, Input, Modal, Tag } from "@douyinfe/semi-ui-19";
import {
  IconDelete,
  IconDownload,
  IconPause,
  IconPlay,
  IconSearch,
} from "@douyinfe/semi-icons";
import type { PluginsOverview } from "../../../../src/agent/extensions/plugins.ts";
import type {
  PiLibraryView,
  PiPackage,
} from "../../../../src/agent/extensions/pi-directory.ts";
import { CardList, Remote, useRemote } from "../../shared/CardList.tsx";
import { EntityCard } from "../../shared/EntityCard.tsx";
import { LineTabs } from "../../shared/LineTabs.tsx";
import { errorMessage } from "../../shared/api.ts";
import type { AdminApi } from "../../shared/types.ts";
import { useTaskLabels } from "../tasks/labels.ts";
import { compactTokens } from "../usage/costs.ts";
import { ExtensionDetails, ExtensionIcon } from "./ExtensionDetails.tsx";
import type { ExtensionInfo } from "./ExtensionDetails.tsx";
import "./directory.css";

type Tab = "installed" | "recommended" | "popular" | "rising" | "latest";

const packageName = (source: string) =>
  source.replace(/^(npm:(?:@[^/]+\/)?[^@]+)@.+$/, "$1");

const UNITS: Record<string, string> = {
  sec: "秒",
  min: "分钟",
  hr: "小时",
  hour: "小时",
  day: "天",
  wk: "周",
  week: "周",
  mo: "个月",
  month: "个月",
  yr: "年",
  year: "年",
};
/** pi.dev writes "22 min. ago"; say it in Chinese. */
export const ago = (text: string, chinese: boolean) => {
  const [, count, unit = ""] =
    /^(\d+)\s*([a-z]+?)s?\.?\s+ago$/.exec(text) ?? [];
  return chinese && UNITS[unit] ? `${count} ${UNITS[unit]}前` : text;
};

export function PiPlugins({
  apiCall,
  disabled,
}: {
  apiCall: AdminApi;
  disabled: boolean;
}) {
  const { copy, t } = useTaskLabels();
  const chinese = copy("zh", "en") === "zh";
  const [tab, select] = useState<Tab>("popular");
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{
    type: "success" | "danger";
    text: string;
  }>();
  const [detail, setDetail] = useState<ExtensionInfo>();

  const overview = useRemote(
    "overview",
    async () => (await apiCall("/v1/plugins")) as unknown as PluginsOverview
  );
  const view: PiLibraryView | undefined =
    tab === "installed" ? undefined : tab === "recommended" ? "official" : tab;
  const library = useRemote(
    view ? `${view}:${searched}` : "",
    async () =>
      (
        await apiCall(
          `/v1/plugins/library?view=${view}&q=${encodeURIComponent(searched)}`
        )
      ).packages as PiPackage[]
  );
  const installed = overview.data?.community.installed ?? [];
  const has = new Set(installed.map((row) => packageName(row.source)));

  async function change(path: string, method: string, body: object) {
    setBusy(true);
    setNotice(undefined);
    try {
      await apiCall(path, method, body);
      setNotice({
        type: "success",
        text: copy(
          "已保存，重新打开会话后生效。",
          "Saved. Reopen the session to apply."
        ),
      });
      overview.reload();
    } catch (error) {
      setNotice({ type: "danger", text: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }
  const install = (source: string) =>
    Modal.confirm({
      title: copy("安装这个插件？", "Install this plugin?"),
      content: (
        <>
          {source}
          <p>
            {copy(
              "插件会在助手所在的机器上运行代码，只安装你信任的包。",
              "Plugins run code on the Agent. Only install trusted packages."
            )}
          </p>
        </>
      ),
      okText: copy("安装", "Install"),
      cancelText: t("Cancel"),
      onOk: () =>
        change("/v1/plugins/install", "POST", { source, scope: "user" }),
    });
  const blocked = disabled || busy;

  const card = (row: PiPackage) => {
    const ready = has.has(row.source);
    return (
      <EntityCard
        key={row.name}
        icon={<ExtensionIcon name={row.name} source={row.source} />}
        title={row.name}
        subtitle={[
          row.author,
          row.version && "v" + row.version,
          row.updated && ago(row.updated, chinese),
        ]
          .filter(Boolean)
          .join(" · ")}
        description={row.description}
        onOpen={() =>
          setDetail({
            label: row.name,
            source: row.source,
            description: row.description,
          })
        }
        tags={
          <>
            {row.downloads !== undefined && (
              <span>
                <IconDownload /> {compactTokens(row.downloads)}
                {copy("/月", "/mo")}
              </span>
            )}
            {row.kind && <Tag>{row.kind}</Tag>}
          </>
        }
        actions={
          ready ? (
            <Tag color="green">{copy("已安装", "Installed")}</Tag>
          ) : (
            <Button
              size="small"
              icon={<IconDownload />}
              disabled={blocked}
              onClick={() => install(row.source)}
            >
              {copy("安装", "Install")}
            </Button>
          )
        }
      />
    );
  };

  const mine = () => {
    const needle = query.trim().toLocaleLowerCase();
    const data = overview.data!;
    return [
      ...data.builtin.map((p) => ({
        key: p.id,
        name: p.name,
        description: p.description,
        source: "github:earendil-works",
        builtin: p,
        scope: "",
      })),
      ...data.community.installed.map((p) => ({
        key: p.source,
        name: p.source.replace(/^npm:/, ""),
        description: "",
        source: p.source,
        builtin: undefined,
        scope: p.scope,
      })),
    ].filter((row) =>
      (row.name + " " + row.description).toLocaleLowerCase().includes(needle)
    );
  };

  return (
    <div className="library-page">
      {detail && (
        <ExtensionDetails
          item={detail}
          api={apiCall}
          close={() => setDetail(undefined)}
        />
      )}
      <LineTabs
        activeKey={tab}
        onChange={(key) => {
          select(key as Tab);
          setQuery("");
          setSearched("");
        }}
        tabList={[
          {
            itemKey: "installed",
            tab:
              copy("已安装", "Installed") +
              (overview.data
                ? " · " + (overview.data.builtin.length + installed.length)
                : ""),
          },
          { itemKey: "recommended", tab: copy("推荐", "Recommended") },
          { itemKey: "popular", tab: copy("热门", "Popular") },
          { itemKey: "rising", tab: copy("上升", "Rising") },
          { itemKey: "latest", tab: copy("最新", "Latest") },
        ]}
      />
      <Input
        className="library-search"
        prefix={<IconSearch />}
        showClear
        value={query}
        aria-label={copy("搜索插件", "Search plugins")}
        placeholder={
          tab === "installed"
            ? copy("搜索已安装", "Search installed")
            : copy("搜索 pi.dev 插件库，回车确认", "Search pi.dev, press Enter")
        }
        onChange={(value) => {
          setQuery(value);
          if (!value) setSearched("");
        }}
        onEnterPress={() => setSearched(query.trim())}
      />
      {notice && (
        <Banner
          type={notice.type}
          description={notice.text}
          onClose={() => setNotice(undefined)}
        />
      )}
      {tab === "installed" ? (
        <Remote
          source={overview}
          title={copy("无法读取插件", "Cannot read plugins")}
        >
          {() => (
            <CardList
              key={query}
              rows={mine()}
              empty={copy("没有匹配的插件", "No matching plugins")}
              render={(row) => (
                <EntityCard
                  key={row.key}
                  icon={<ExtensionIcon name={row.name} source={row.source} />}
                  title={row.name}
                  subtitle={
                    row.builtin
                      ? copy("内置", "Built in")
                      : copy("社区插件 · ", "Community · ") + row.scope
                  }
                  description={row.description}
                  tags={
                    row.builtin && (
                      <Tag color={row.builtin.enabled ? "green" : "grey"}>
                        {row.builtin.enabled
                          ? copy("已启用", "Enabled")
                          : copy("已停用", "Disabled")}
                      </Tag>
                    )
                  }
                  actions={
                    row.builtin ? (
                      <Button
                        size="small"
                        icon={
                          row.builtin.enabled ? <IconPause /> : <IconPlay />
                        }
                        disabled={blocked}
                        onClick={() =>
                          void change(
                            "/v1/plugins/builtin/" +
                              encodeURIComponent(row.builtin!.id),
                            "PATCH",
                            { enabled: !row.builtin!.enabled }
                          )
                        }
                      >
                        {row.builtin.enabled
                          ? copy("停用", "Disable")
                          : copy("启用", "Enable")}
                      </Button>
                    ) : (
                      <Button
                        size="small"
                        theme="borderless"
                        type="danger"
                        icon={<IconDelete />}
                        aria-label={copy("卸载", "Remove")}
                        title={copy("卸载", "Remove")}
                        disabled={blocked}
                        onClick={() =>
                          Modal.confirm({
                            title: copy("卸载这个插件？", "Remove plugin?"),
                            content: row.name,
                            okText: copy("卸载", "Remove"),
                            cancelText: t("Cancel"),
                            okType: "danger",
                            onOk: () =>
                              change("/v1/plugins/packages", "DELETE", {
                                source: row.source,
                                scope: row.scope,
                              }),
                          })
                        }
                      />
                    )
                  }
                />
              )}
            />
          )}
        </Remote>
      ) : (
        <Remote
          source={library}
          title={copy("暂时连不上 pi.dev 插件库", "Cannot reach pi.dev")}
        >
          {(packages) => {
            const curated =
              tab === "recommended" && !searched
                ? (overview.data?.community.suggestions ?? []).map(
                    (p): PiPackage => ({
                      name: p.name,
                      source: p.source,
                      description: p.description,
                    })
                  )
                : [];
            const names = new Set(packages.map((p) => p.name));
            return (
              <CardList
                key={tab + searched}
                rows={[
                  ...packages,
                  ...curated.filter((p) => !names.has(p.name)),
                ]}
                empty={copy("没有找到插件", "No plugins found")}
                render={card}
              />
            );
          }}
        </Remote>
      )}
    </div>
  );
}

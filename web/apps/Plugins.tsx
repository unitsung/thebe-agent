import React, { useState } from "react";
import {
  Banner,
  Button,
  Empty,
  IconDelete,
  IconPlus,
  IconRefresh,
  Input,
  Popconfirm,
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
import { type AgentClient } from "../lib/agent-client.ts";
import {
  Feedback,
  Loaded,
  Section,
  useAction,
  useLoader,
} from "../settings/ui.tsx";

interface BuiltinPluginItem {
  id: string;
  name: string;
  description: string;
  category: string;
  runtimeSupport: ("pi" | "dsh")[];
  tools: string[];
  enabled: boolean;
  defaultEnabled: boolean;
  requiresRestart?: boolean;
  note?: string;
}

interface CommunitySuggestion {
  source: string;
  name: string;
  description: string;
  category: string;
  runtime: "pi";
  tags: string[];
}

interface InstalledCommunityPkg {
  source: string;
  scope: "user" | "project";
  filtered?: boolean;
  installedPath?: string;
}

interface CommunitySearchItem {
  name: string;
  source: string;
  version: string;
  description: string;
  url?: string;
}

interface DshBundleItem {
  packageName: string;
  title: string;
  description: string;
  kind: "optional" | "connector" | "on-demand" | "custom";
  installed: boolean;
  enabled: boolean;
  patchPath?: string;
}

interface RecommendedSkillItem {
  id: string;
  name: string;
  source: string;
  path?: string;
  category: string;
  description: string;
  url: string;
}

interface PluginsOverviewData {
  builtin: BuiltinPluginItem[];
  codemodeMode: "on" | "only";
  recommendedSkills?: RecommendedSkillItem[];
  community: {
    supported: boolean;
    engine: "pi" | "dsh";
    activeRuntimeId: string;
    configuredRuntime: string | null;
    reason?: string;
    installed: InstalledCommunityPkg[];
    suggestions: CommunitySuggestion[];
    dshBundles?: DshBundleItem[];
  };
}

export function Plugins({
  client,
  bodyProps,
  onOpenFiles,
  onOpenProviders,
}: {
  client: AgentClient;
  bodyProps?: React.HTMLAttributes<HTMLDivElement>;
  onOpenFiles?: () => void;
  onOpenProviders?: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const [tab, setTab] = useState("builtin");
  const [installSource, setInstallSource] = useState("");
  const [installScope, setInstallScope] = useState<"user" | "project">("user");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchResults, setSearchResults] = useState<CommunitySearchItem[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  const loader = useLoader<PluginsOverviewData>(() => client.getPlugins());
  const skillsLoader = useLoader<{ skills?: Array<{ name: string }> }>(() =>
    client.listSkills()
  );
  const action = useAction();

  async function toggleBuiltin(id: string, enabled: boolean) {
    await action.run(async () => {
      const next = (await client.setBuiltinPlugin(
        id,
        enabled
      )) as PluginsOverviewData;
      loader.setData(next);
      return enabled ? t("已启用内置插件") : t("已停用内置插件");
    });
  }

  async function changeCodemodeMode(mode: "on" | "only") {
    await action.run(async () => {
      const next = (await client.setCodemodeMode(mode)) as PluginsOverviewData;
      loader.setData(next);
      return t("Code Mode 模式已更新");
    });
  }

  async function toggleDsh(packageName: string, enabled: boolean) {
    await action.run(async () => {
      const next = (await client.toggleDshBundle(
        packageName,
        enabled
      )) as PluginsOverviewData;
      loader.setData(next);
      return enabled ? t("已启用 DSH 组合包") : t("已停用 DSH 组合包");
    });
  }

  async function installSourcePkg(sourceRaw: string) {
    const trimmed = sourceRaw.trim();
    if (!trimmed) return;
    await action.run(async () => {
      const next = (await client.installCommunityPlugin(
        trimmed,
        installScope
      )) as PluginsOverviewData;
      loader.setData(next);
      setInstallSource("");
      return `${t("已安装扩展")}: ${trimmed}`;
    });
  }

  async function removePkg(source: string, scope: "user" | "project" = "user") {
    await action.run(async () => {
      const next = (await client.removeCommunityPlugin(
        source,
        scope
      )) as PluginsOverviewData;
      loader.setData(next);
      return `${t("已卸载扩展")}: ${source}`;
    });
  }

  async function updateAll(source?: string) {
    await action.run(async () => {
      const next = (await client.updateCommunityPlugins(
        source
      )) as PluginsOverviewData;
      loader.setData(next);
      return t("社区插件更新完成");
    });
  }

  async function searchRegistry() {
    setSearchBusy(true);
    setSearchError(null);
    try {
      const res = (await client.searchCommunityPlugins(searchQuery)) as {
        results?: CommunitySearchItem[];
      };
      setSearchResults(res.results ?? []);
    } catch (error) {
      setSearchError(error instanceof Error ? error.message : String(error));
    } finally {
      setSearchBusy(false);
    }
  }

  async function installSkillPack(item: RecommendedSkillItem) {
    await action.run(async () => {
      await client.installRemoteSkill({
        source: item.source,
        name: item.name,
        ...(item.path ? { path: item.path } : {}),
      });
      await skillsLoader.reload();
      return `${t("已安装官方技能")}: ${item.name}`;
    });
  }

  return (
    <SemiSurface bodyProps={bodyProps} className="settings-root">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 12,
        }}
      >
        <div>
          <Typography.Title heading={5} style={{ margin: 0 }}>
            {t("插件中心")}
          </Typography.Title>
          <Typography.Text type="tertiary" size="small">
            {t(
              "管理双引擎原生能力（Pi Code Mode / DSH PTC 与 Office Kit）、官方 Office 技能包与社区扩展"
            )}
          </Typography.Text>
        </div>
        <Button
          icon={<IconRefresh />}
          size="small"
          onClick={() => void loader.reload()}
        >
          {t("刷新")}
        </Button>
      </div>

      <Feedback error={action.error} status={action.status} />

      <Loaded loader={loader} label={t("插件信息")}>
        {(data) => (
          <Tabs
            type="line"
            activeKey={tab}
            onChange={(key) => setTab(String(key))}
          >
            <TabPane tab={t("内置插件")} itemKey="builtin">
              <Section
                title={t("Built-in NAS 与引擎能力套件")}
                description={
                  t("当前激活运行引擎：") +
                  `${data.community.engine.toUpperCase()}。每项开关直接控制对应工具或运行时配置。`
                }
              >
                <div style={{ display: "grid", gap: 12 }}>
                  {data.builtin.map((item) => (
                    <div
                      key={item.id}
                      style={{
                        padding: 12,
                        borderRadius: 10,
                        border: "1px solid var(--semi-color-border)",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 12,
                      }}
                    >
                      <div style={{ flex: 1 }}>
                        <Space wrap>
                          <Typography.Text strong>{item.name}</Typography.Text>
                          {item.runtimeSupport.map((rt) => (
                            <Tag
                              key={rt}
                              size="small"
                              color={rt === "pi" ? "blue" : "violet"}
                            >
                              {rt.toUpperCase()}
                            </Tag>
                          ))}
                          {item.tools.map((tool) => (
                            <Tag key={tool} size="small" type="ghost">
                              {tool}
                            </Tag>
                          ))}
                        </Space>
                        <div style={{ marginTop: 6 }}>
                          <Typography.Text size="small" type="secondary">
                            {item.description}
                          </Typography.Text>
                        </div>
                        {item.note ? (
                          <div style={{ marginTop: 4 }}>
                            <Typography.Text size="small" type="tertiary">
                              {item.note}
                            </Typography.Text>
                          </div>
                        ) : null}
                        {item.id === "nas-codemode" && item.enabled ? (
                          <div style={{ marginTop: 8 }}>
                            <Space wrap>
                              <Typography.Text size="small">
                                {t("Code Mode 模式")}:
                              </Typography.Text>
                              <Select
                                size="small"
                                value={data.codemodeMode}
                                disabled={action.busy}
                                optionList={[
                                  {
                                    value: "on",
                                    label: t("on（保留原生声明 + codemode）"),
                                  },
                                  {
                                    value: "only",
                                    label: t(
                                      "only（仅通过 codemode 调度工具）"
                                    ),
                                  },
                                ]}
                                onChange={(v) =>
                                  void changeCodemodeMode(
                                    v === "only" ? "only" : "on"
                                  )
                                }
                              />
                            </Space>
                          </div>
                        ) : null}
                        {item.id === "dsh-office-kit" &&
                        item.enabled &&
                        onOpenFiles ? (
                          <div style={{ marginTop: 10 }}>
                            <Button size="small" onClick={() => onOpenFiles()}>
                              {t("打开文件与产物预览")}
                            </Button>
                          </div>
                        ) : null}
                      </div>
                      <Switch
                        checked={item.enabled}
                        loading={action.busy}
                        onChange={(checked) =>
                          void toggleBuiltin(item.id, checked)
                        }
                      />
                    </div>
                  ))}
                </div>
              </Section>

              <Section
                title={t("官方与社区 Office / 效率技能")}
                hint={t(
                  "直接复用 Octop 与 Anthropic 官方 SKILL.md，替代手工造轮子；安装后可在技能中心随时启停。"
                )}
              >
                <div className="st-stack">
                  {(data.recommendedSkills ?? []).map((sk) => {
                    const installedSet = new Set(
                      (skillsLoader.data?.skills ?? []).map((s) => s.name)
                    );
                    const isInstalled = installedSet.has(sk.name);
                    return (
                      <div key={sk.id} className="st-item">
                        <div className="st-item-main">
                          <Space wrap>
                            <Typography.Text strong>{sk.name}</Typography.Text>
                            <Tag size="small" color="blue">
                              {sk.source}
                            </Tag>
                            <Tag size="small">{sk.category}</Tag>
                          </Space>
                          <Typography.Text
                            type="tertiary"
                            size="small"
                            component="p"
                          >
                            {sk.description}
                          </Typography.Text>
                        </div>
                        <Space>
                          <Button
                            size="small"
                            type={isInstalled ? "tertiary" : "primary"}
                            disabled={isInstalled || action.busy}
                            onClick={() => void installSkillPack(sk)}
                          >
                            {isInstalled ? t("已安装") : t("一键安装技能")}
                          </Button>
                        </Space>
                      </div>
                    );
                  })}
                </div>
              </Section>
            </TabPane>

            <TabPane
              tab={
                data.community.engine === "dsh"
                  ? t("DSH 组合包与连接器")
                  : t("社区插件 (Pi)")
              }
              itemKey="ecosystem"
            >
              <Banner
                type="info"
                style={{ marginBottom: 12 }}
                description={
                  <Space wrap>
                    <Typography.Text>
                      {data.community.engine === "dsh"
                        ? t(
                            "当前运行在 DSH 0.2.3 引擎：可直接启停 DSH 官方可选组合包，或按需安装连接器与子代理扩展。"
                          )
                        : t(
                            "当前运行在 Pi 1.8 引擎：可通过 Pi PackageManager 安装或更新 npm / Git 社区包。"
                          )}
                    </Typography.Text>
                    {onOpenProviders ? (
                      <Button size="small" onClick={() => onOpenProviders()}>
                        {t("切换运行引擎")}
                      </Button>
                    ) : null}
                  </Space>
                }
              />

              <Section
                title={
                  data.community.engine === "dsh"
                    ? t("安装 DSH 扩展 / 组合包")
                    : t("安装 Pi 社区扩展包")
                }
                description={
                  data.community.engine === "dsh"
                    ? t("输入 npm 包名安装到 DSH 扩展目录并自动启用。")
                    : t(
                        "支持 npm:<pkg>、git:<owner/repo> 或 GitHub HTTPS 地址（如 pi-web-access、pi-subagents 等）。"
                      )
                }
              >
                <div className="st-form">
                  <Field label={t("包来源 (Source)")}>
                    <Input
                      value={installSource}
                      onChange={setInstallSource}
                      placeholder={
                        data.community.engine === "dsh"
                          ? "@deepseek-ai/dsh-subagent-codex"
                          : "npm:pi-web-access"
                      }
                      disabled={action.busy}
                    />
                  </Field>
                  {data.community.engine === "pi" ? (
                    <Field label={t("安装作用域")}>
                      <Select
                        style={{ width: "100%" }}
                        value={installScope}
                        disabled={action.busy}
                        optionList={[
                          { value: "user", label: t("全局用户目录 (user)") },
                          {
                            value: "project",
                            label: t("当前工作区 (project)"),
                          },
                        ]}
                        onChange={(v) =>
                          setInstallScope(v === "project" ? "project" : "user")
                        }
                      />
                    </Field>
                  ) : null}
                  <Space>
                    <Button
                      type="primary"
                      icon={<IconPlus />}
                      loading={action.busy}
                      disabled={!installSource.trim()}
                      onClick={() => void installSourcePkg(installSource)}
                    >
                      {t("安装包")}
                    </Button>
                    {data.community.engine === "pi" ? (
                      <Button
                        icon={<IconRefresh />}
                        loading={action.busy}
                        disabled={data.community.installed.length === 0}
                        onClick={() => void updateAll()}
                      >
                        {t("检查并更新全部")}
                      </Button>
                    ) : null}
                  </Space>
                </div>
              </Section>

              <Section
                title={
                  data.community.engine === "dsh"
                    ? t("搜索 npm DSH 扩展包")
                    : t("搜索 npm Pi 社区包")
                }
                description={t("实时检索 npm 公开仓库并一键安装。")}
              >
                <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                  <Input
                    value={searchQuery}
                    onChange={setSearchQuery}
                    placeholder={t("输入关键词搜索（留空列出热门扩展包）")}
                    onEnterPress={() => void searchRegistry()}
                  />
                  <Button
                    type="primary"
                    loading={searchBusy}
                    onClick={() => void searchRegistry()}
                  >
                    {t("搜索 npm")}
                  </Button>
                </div>
                {searchError ? (
                  <Banner
                    type="danger"
                    style={{ marginBottom: 8 }}
                    description={searchError}
                  />
                ) : null}
                {searchResults.length > 0 ? (
                  <div style={{ display: "grid", gap: 8, marginBottom: 12 }}>
                    {searchResults.map((hit) => (
                      <div
                        key={hit.name}
                        style={{
                          padding: 10,
                          borderRadius: 8,
                          border: "1px solid var(--semi-color-border)",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 10,
                        }}
                      >
                        <div style={{ flex: 1 }}>
                          <Space wrap>
                            <Typography.Text strong>{hit.name}</Typography.Text>
                            <Tag size="small" color="cyan">
                              v{hit.version}
                            </Tag>
                          </Space>
                          {hit.description ? (
                            <div style={{ marginTop: 4 }}>
                              <Typography.Text size="small" type="secondary">
                                {hit.description}
                              </Typography.Text>
                            </div>
                          ) : null}
                        </div>
                        <Button
                          size="small"
                          type="primary"
                          disabled={action.busy}
                          onClick={() => void installSourcePkg(hit.source)}
                        >
                          {t("安装")}
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </Section>

              {data.community.engine === "dsh" ? (
                <Section
                  title={t("DSH 官方组合包目录")}
                  description={t(
                    "已随 Core 安装的可选组合包可直接开关；连接器与子代理包可按需在线安装。新开会话生效。"
                  )}
                >
                  <div style={{ display: "grid", gap: 8 }}>
                    {(data.community.dshBundles ?? []).map((bundle) => (
                      <div
                        key={bundle.packageName}
                        style={{
                          padding: 10,
                          borderRadius: 8,
                          border: "1px solid var(--semi-color-border)",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 10,
                        }}
                      >
                        <div style={{ flex: 1 }}>
                          <Space wrap>
                            <Typography.Text strong>
                              {bundle.title}
                            </Typography.Text>
                            <Tag size="small" color="violet">
                              {bundle.kind}
                            </Tag>
                            <Tag size="small" type="ghost">
                              {bundle.packageName}
                            </Tag>
                            <Tag
                              size="small"
                              color={bundle.installed ? "green" : "grey"}
                            >
                              {bundle.installed ? t("已安装") : t("按需安装")}
                            </Tag>
                          </Space>
                          {bundle.description ? (
                            <div style={{ marginTop: 4 }}>
                              <Typography.Text size="small" type="secondary">
                                {bundle.description}
                              </Typography.Text>
                            </div>
                          ) : null}
                        </div>
                        {bundle.installed ? (
                          <Switch
                            checked={bundle.enabled}
                            loading={action.busy}
                            onChange={(checked) =>
                              void toggleDsh(bundle.packageName, checked)
                            }
                          />
                        ) : (
                          <Button
                            size="small"
                            type="primary"
                            loading={action.busy}
                            onClick={() =>
                              void installSourcePkg(bundle.packageName)
                            }
                          >
                            {t("安装并启用")}
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </Section>
              ) : (
                <>
                  <Section title={t("已安装社区包")}>
                    {data.community.installed.length === 0 ? (
                      <Empty
                        title={t("暂无已安装社区插件")}
                        description={t(
                          "可在上方输入包名安装，或从下方推荐列表中一键安装。"
                        )}
                      />
                    ) : (
                      <div style={{ display: "grid", gap: 8 }}>
                        {data.community.installed.map((pkg) => (
                          <div
                            key={`${pkg.scope}:${pkg.source}`}
                            style={{
                              padding: 10,
                              borderRadius: 8,
                              border: "1px solid var(--semi-color-border)",
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: 10,
                            }}
                          >
                            <div>
                              <Space>
                                <Typography.Text strong>
                                  {pkg.source}
                                </Typography.Text>
                                <Tag size="small">{pkg.scope}</Tag>
                              </Space>
                            </div>
                            <Space>
                              <Button
                                size="small"
                                disabled={action.busy}
                                onClick={() => void updateAll(pkg.source)}
                              >
                                {t("更新")}
                              </Button>
                              <Popconfirm
                                title={t("确认卸载该社区包？")}
                                content={pkg.source}
                                onConfirm={() =>
                                  void removePkg(pkg.source, pkg.scope)
                                }
                              >
                                <Button
                                  size="small"
                                  type="danger"
                                  icon={<IconDelete />}
                                  disabled={action.busy}
                                />
                              </Popconfirm>
                            </Space>
                          </div>
                        ))}
                      </div>
                    )}
                  </Section>

                  <Section title={t("社区精选扩展（已验证 npm 包）")}>
                    <div style={{ display: "grid", gap: 10 }}>
                      {data.community.suggestions.map((sug) => {
                        const installed = data.community.installed.some(
                          (p) => p.source === sug.source
                        );
                        return (
                          <div
                            key={sug.source}
                            style={{
                              padding: 10,
                              borderRadius: 8,
                              border: "1px solid var(--semi-color-border)",
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: 12,
                            }}
                          >
                            <div style={{ flex: 1 }}>
                              <Space wrap>
                                <Typography.Text strong>
                                  {sug.name}
                                </Typography.Text>
                                <Tag size="small" color="blue">
                                  {sug.source}
                                </Tag>
                              </Space>
                              <div style={{ marginTop: 4 }}>
                                <Typography.Text size="small" type="secondary">
                                  {sug.description}
                                </Typography.Text>
                              </div>
                            </div>
                            <Button
                              size="small"
                              type={installed ? "tertiary" : "primary"}
                              disabled={installed || action.busy}
                              onClick={() => void installSourcePkg(sug.source)}
                            >
                              {installed ? t("已安装") : t("安装")}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  </Section>
                </>
              )}
            </TabPane>
          </Tabs>
        )}
      </Loaded>
    </SemiSurface>
  );
}

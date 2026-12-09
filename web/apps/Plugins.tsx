import React, { useState } from "react";
import "../styles/plugins.css";
import {
  siAnthropic,
  siDeepseek,
  siGithub,
  siLibreoffice,
  siNpm,
  siTencenthy,
  type SimpleIcon,
} from "simple-icons";
import {
  Banner,
  Button,
  Card,
  Empty,
  IconCode,
  IconDelete,
  IconExternalLink,
  IconGlobe,
  IconPackage,
  IconPlus,
  IconPuzzle,
  IconRefresh,
  IconSearch,
  IconServer,
  IconSparkles,
  IconStar,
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
  Field,
  Loaded,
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

const PLUGIN_ACCENTS = [
  "blue",
  "violet",
  "amber",
  "teal",
  "rose",
  "indigo",
  "green",
  "cyan",
] as const;

type PluginAccent = (typeof PLUGIN_ACCENTS)[number];

const ACCENT_RGB: Record<PluginAccent, string> = {
  blue: "37 99 235",
  violet: "124 58 237",
  amber: "217 119 6",
  teal: "13 148 136",
  rose: "225 29 72",
  indigo: "79 70 229",
  green: "22 163 74",
  cyan: "8 145 178",
};

const CATEGORY_ACCENT: Record<string, PluginAccent> = {
  runtime: "blue",
  office: "amber",
  creation: "rose",
  media: "teal",
  ops: "green",
  research: "indigo",
  orchestration: "violet",
  integration: "cyan",
  memory: "violet",
};

/**
 * Known upstream repositories for built-ins, skill packs, and curated npm
 * packages. Keys are built-in ids, skill sources, or bare npm package names.
 */
const GITHUB_REPO_MAP: Record<string, string> = {
  "nas-codemode": "earendil-works/pi",
  "dsh-ptc": "deepseek-ai/deepseek-harness",
  "dsh-office-kit": "deepseek-ai/deepseek-harness",
  "@deepseek-ai/dsh-tool-registry-ptc": "deepseek-ai/deepseek-harness",
  "@deepseek-ai/dsh-office-kit": "deepseek-ai/deepseek-harness",
  "pi-web-access": "nicobailon/pi-web-access",
  "pi-subagents": "nicobailon/pi-subagents",
  "pi-mcp-adapter": "nicobailon/pi-mcp-adapter",
  "pi-sleep-agent": "aydinnyunus/sleep",
  "anthropics/skills": "anthropics/skills",
  "TencentCloud/Octop": "TencentCloud/Octop",
};

/** Official DSH bundles ship from the deepseek-harness monorepo. */
const GITHUB_REPO_PREFIXES: ReadonlyArray<readonly [string, string]> = [
  ["@deepseek-ai/dsh-", "deepseek-ai/deepseek-harness"],
];

const SKILL_SOURCE_BRANDS: Record<string, SimpleIcon> = {
  "anthropics/skills": siAnthropic,
  "TencentCloud/Octop": siTencenthy,
};

const DSH_KIND_COLOR: Record<
  DshBundleItem["kind"],
  "violet" | "cyan" | "amber" | "grey"
> = {
  optional: "violet",
  connector: "cyan",
  "on-demand": "amber",
  custom: "grey",
};

interface GithubRepo {
  owner: string;
  name: string;
  slug: string;
  url: string;
}

const GITHUB_URL_RE =
  /^(?:git\+)?(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#?]+)/i;
const OWNER_REPO_RE = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\/([A-Za-z0-9_.-]+)$/;

/** Stable accent per plugin: known categories keep their hue, the rest hash the id. */
function pluginAccent(key: string, category?: string): PluginAccent {
  const known = category ? CATEGORY_ACCENT[category.toLowerCase()] : undefined;
  if (known) return known;
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  }
  return PLUGIN_ACCENTS[hash % PLUGIN_ACCENTS.length] ?? "blue";
}

/** Custom property consumed by card hover, note panels, and accent tiles. */
function accentStyle(accent: PluginAccent): React.CSSProperties {
  return { "--ps-rgb": ACCENT_RGB[accent] } as React.CSSProperties;
}

/** White or ink glyph color depending on the brand tile luminance. */
function readableOn(hex: string): string {
  const value = hex.replace(/^#/, "");
  const channel = (offset: number) => {
    const part = Number.parseInt(value.slice(offset, offset + 2), 16) / 255;
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return luminance > 0.5 ? "#1b2233" : "#ffffff";
}

function parseGithubSlug(raw: string): GithubRepo | null {
  const value = raw.trim();
  const match = GITHUB_URL_RE.exec(value) ?? OWNER_REPO_RE.exec(value);
  if (!match) return null;
  const owner = match[1];
  const name = match[2]?.replace(/\.git$/i, "");
  if (!owner || !name) return null;
  return {
    owner,
    name,
    slug: `${owner}/${name}`,
    url: `https://github.com/${owner}/${name}`,
  };
}

/**
 * Resolves a repository from a plugin id, npm spec (`npm:foo`), git spec
 * (`git:owner/repo`), or GitHub URL. Unknown packages resolve to null.
 */
function resolveGithubRepo(
  ...candidates: Array<string | undefined>
): GithubRepo | null {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const raw = candidate.trim();
    if (!raw) continue;
    const packageName = raw.replace(/^npm:/i, "").trim();
    const stripped = raw
      .replace(/^npm:/i, "")
      .replace(/^git\+/i, "")
      .replace(/^git:/i, "")
      .trim();
    const mapped =
      GITHUB_REPO_MAP[raw] ??
      GITHUB_REPO_MAP[packageName] ??
      GITHUB_REPO_MAP[stripped];
    const direct = mapped ? parseGithubSlug(mapped) : null;
    if (direct) return direct;
    const prefix = GITHUB_REPO_PREFIXES.find(([start]) =>
      packageName.startsWith(start)
    );
    const fromPrefix = prefix?.[1] ? parseGithubSlug(prefix[1]) : null;
    if (fromPrefix) return fromPrefix;
    const parsed = parseGithubSlug(stripped);
    if (parsed) return parsed;
  }
  return null;
}

/** Bare npm package name for badge/link fallbacks, if the source is npm-based. */
function npmPackageName(
  ...candidates: Array<string | undefined>
): string | null {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const raw = candidate.trim().replace(/^npm:/i, "");
    if (!raw) continue;
    if (
      /^git(\+|:)/i.test(raw) ||
      /^https?:\/\//i.test(raw) ||
      /^github\.com\//i.test(raw)
    ) {
      continue;
    }
    if (!raw.startsWith("@") && raw.includes("/")) continue;
    return raw;
  }
  return null;
}

function npmPackageUrl(packageName: string): string {
  return `https://www.npmjs.com/package/${packageName}`;
}

/**
 * Badge figures come from Core's same-origin `/v1/plugins/repo-meta` route,
 * which fetches GitHub stars and the npm version server-side and caches them.
 * The page CSP forbids external `img-src`/`connect-src`, so pills are rendered
 * locally and simply stay hidden when a figure cannot be loaded.
 */
interface PluginBadgeMeta {
  stars?: number;
  version?: string;
}

const badgeRequests = new Map<string, Promise<PluginBadgeMeta>>();

function loadBadgeMeta(
  client: AgentClient,
  input: { repo?: string; npm?: string }
): Promise<PluginBadgeMeta> {
  const key = `${input.repo ?? ""}|${input.npm ?? ""}`;
  const cached = badgeRequests.get(key);
  if (cached) return cached;
  const request = client
    .getPluginRepoMeta(input)
    .then((body: { stars?: unknown; version?: unknown } | null) => ({
      ...(typeof body?.stars === "number" ? { stars: body.stars } : {}),
      ...(typeof body?.version === "string" ? { version: body.version } : {}),
    }))
    .catch(() => ({}));
  badgeRequests.set(key, request);
  return request;
}

const compactCount = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
});

/** GitHub star pill; renders nothing until loaded or when unavailable. */
function StarsBadge({
  client,
  repo,
}: {
  client: AgentClient;
  repo: GithubRepo;
}): React.JSX.Element | null {
  const [stars, setStars] = React.useState<number | null | undefined>(
    undefined
  );
  React.useEffect(() => {
    let alive = true;
    void loadBadgeMeta(client, { repo: repo.slug }).then((meta) => {
      if (alive) setStars(meta.stars ?? null);
    });
    return () => {
      alive = false;
    };
  }, [client, repo.slug]);
  if (stars == null) return null;
  return (
    <span
      className="plugin-badge plugin-badge-stars"
      title={`GitHub Stars · ${repo.slug}`}
    >
      <IconStar size={11} />
      {compactCount.format(stars)}
    </span>
  );
}

/** npm version pill; renders nothing until loaded or when unavailable. */
function NpmVersionBadge({
  client,
  packageName,
}: {
  client: AgentClient;
  packageName: string;
}): React.JSX.Element | null {
  const [version, setVersion] = React.useState<string | null | undefined>(
    undefined
  );
  React.useEffect(() => {
    let alive = true;
    void loadBadgeMeta(client, { npm: packageName }).then((meta) => {
      if (alive) setVersion(meta.version ?? null);
    });
    return () => {
      alive = false;
    };
  }, [client, packageName]);
  if (!version) return null;
  return (
    <span
      className="plugin-badge plugin-badge-npm"
      title={`npm · ${packageName}@${version}`}
    >
      v{version}
    </span>
  );
}

function builtinBrand(id: string): SimpleIcon | undefined {
  if (id === "dsh-ptc") return siDeepseek;
  if (id === "dsh-office-kit") return siLibreoffice;
  return undefined;
}

function builtinGlyph(id: string, category: string): React.ReactNode {
  if (id === "nas-codemode") return <IconCode />;
  if (category === "runtime") return <IconServer />;
  if (category === "office") return <IconPackage />;
  return <IconPuzzle />;
}

function categoryGlyph(category: string): React.ReactNode {
  if (category === "office") return <IconPackage />;
  if (category === "ops") return <IconServer />;
  if (category === "research" || category === "media") return <IconGlobe />;
  return <IconSparkles />;
}

function BrandMark({
  brand,
  size = 12,
  className,
  style,
}: {
  brand: SimpleIcon;
  size?: number;
  className?: string;
  style?: React.CSSProperties;
}): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      className={className}
      style={style}
      aria-hidden="true"
      focusable="false"
    >
      <path d={brand.path} />
    </svg>
  );
}

function PluginTile({
  accent,
  glyph,
  brand,
  className = "",
}: {
  accent: PluginAccent;
  glyph?: React.ReactNode;
  brand?: SimpleIcon;
  className?: string;
}): React.JSX.Element {
  if (brand) {
    const background = `#${brand.hex}`;
    return (
      <span
        className={`plugin-tile is-brand${className ? ` ${className}` : ""}`}
        style={{ background, color: readableOn(background) }}
        aria-hidden="true"
      >
        <BrandMark brand={brand} size={20} />
      </span>
    );
  }
  return (
    <span
      className={`plugin-tile${className ? ` ${className}` : ""}`}
      data-accent={accent}
      aria-hidden="true"
    >
      {glyph ?? <IconPackage />}
    </span>
  );
}

function SourceBadge({
  label,
  brand,
}: {
  label: string;
  brand?: SimpleIcon;
}): React.JSX.Element {
  if (!brand) {
    return (
      <Tag size="small" color="blue">
        {label}
      </Tag>
    );
  }
  const background = `#${brand.hex}`;
  return (
    <span className="plugin-source-badge">
      <span
        className="plugin-source-mark"
        style={{ background, color: readableOn(background) }}
        aria-hidden="true"
      >
        <BrandMark brand={brand} size={10} />
      </span>
      <span className="plugin-source-label">{label}</span>
    </span>
  );
}

function RepoPill({ repo }: { repo: GithubRepo }): React.JSX.Element {
  return (
    <a
      className="plugin-repo-pill"
      href={repo.url}
      target="_blank"
      rel="noreferrer"
      title={`GitHub: ${repo.slug}`}
    >
      <BrandMark
        brand={siGithub}
        size={12}
        className="plugin-pill-mark"
        style={{ color: `#${siGithub.hex}` }}
      />
      <span className="plugin-pill-label">{repo.slug}</span>
    </a>
  );
}

function NpmPill({
  packageName,
  href,
}: {
  packageName: string;
  href: string;
}): React.JSX.Element {
  return (
    <a
      className="plugin-repo-pill"
      href={href}
      target="_blank"
      rel="noreferrer"
      title={`npm: ${packageName}`}
    >
      <BrandMark
        brand={siNpm}
        size={12}
        className="plugin-pill-mark"
        style={{ color: `#${siNpm.hex}` }}
      />
      <span className="plugin-pill-label">npm</span>
    </a>
  );
}

/**
 * Repository / registry links for one card. The GitHub pill stays readable
 * while its badge figure is loading or unavailable.
 */
function PluginLinks({
  client,
  repo,
  npm,
}: {
  client: AgentClient;
  repo?: GithubRepo | null;
  npm?: { name: string; href?: string } | null;
}): React.JSX.Element | null {
  if (!repo && !npm) return null;
  return (
    <div className="plugin-card-links">
      {repo ? <RepoPill repo={repo} /> : null}
      {npm ? (
        <NpmPill
          packageName={npm.name}
          href={npm.href ?? npmPackageUrl(npm.name)}
        />
      ) : null}
      {repo ? (
        <StarsBadge client={client} repo={repo} />
      ) : npm ? (
        <NpmVersionBadge client={client} packageName={npm.name} />
      ) : null}
    </div>
  );
}

function CatalogSection({
  title,
  hint,
  count,
  actions,
  children,
}: {
  title: React.ReactNode;
  hint?: React.ReactNode;
  count?: number;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}): React.JSX.Element {
  return (
    <section className="plugins-section">
      <div className="plugins-section-head">
        <div className="plugins-section-heading">
          <div className="plugins-section-title-row">
            <Typography.Title
              heading={5}
              component="h3"
              className="plugins-section-title"
            >
              {title}
            </Typography.Title>
            {typeof count === "number" ? (
              <span className="plugins-count">{count}</span>
            ) : null}
          </div>
          {hint ? (
            <Typography.Text
              type="tertiary"
              size="small"
              className="plugins-section-hint"
            >
              {hint}
            </Typography.Text>
          ) : null}
        </div>
        {actions ? (
          <div className="plugins-section-actions">{actions}</div>
        ) : null}
      </div>
      <div className="plugins-section-body">{children}</div>
    </section>
  );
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
    <SemiSurface bodyProps={bodyProps} className="panel-scroll plugins-app">
      <div className="plugins-header">
        <div className="plugins-header-main">
          <PluginTile
            accent="violet"
            glyph={<IconPuzzle />}
            className="plugins-header-tile"
          />
          <div className="plugins-header-copy">
            <Typography.Title
              heading={4}
              component="h2"
              className="plugins-title"
            >
              {t("插件中心")}
            </Typography.Title>
            <Typography.Text type="tertiary" size="small">
              {t(
                "管理双引擎原生能力（Pi Code Mode / DSH PTC 与 Office Kit）、官方 Office 技能包与社区扩展"
              )}
            </Typography.Text>
          </div>
        </div>
        <Button
          icon={<IconRefresh />}
          size="small"
          onClick={() => void loader.reload()}
        >
          {t("刷新")}
        </Button>
      </div>

      <Feedback error={action.error} message={action.message} />

      <Loaded loader={loader} label={t("插件信息")}>
        {(data) => {
          const installedSkillNames = new Set(
            (skillsLoader.data?.skills ?? []).map((skill) => skill.name)
          );
          return (
            <Tabs
              type="line"
              activeKey={tab}
              onChange={(key) => setTab(String(key))}
              className="plugins-tabs"
            >
              <TabPane tab={t("内置插件")} itemKey="builtin">
                <div className="plugins-panel">
                  <CatalogSection
                    title={t("Built-in NAS 与引擎能力套件")}
                    hint={
                      t("当前激活运行引擎：") +
                      `${data.community.engine.toUpperCase()}。每项开关直接控制对应工具或运行时配置。`
                    }
                    count={data.builtin.length}
                  >
                    <div className="plugins-grid">
                      {data.builtin.map((item) => {
                        const accent = pluginAccent(item.id, item.category);
                        const repo = resolveGithubRepo(item.id);
                        return (
                          <Card
                            key={item.id}
                            className="plugin-card"
                            style={accentStyle(accent)}
                            bodyStyle={{ padding: 16 }}
                          >
                            <div className="plugin-card-head">
                              <PluginTile
                                accent={accent}
                                glyph={builtinGlyph(item.id, item.category)}
                                brand={builtinBrand(item.id)}
                              />
                              <div className="plugin-card-heading">
                                <Typography.Text
                                  strong
                                  className="plugin-card-title"
                                >
                                  {item.name}
                                </Typography.Text>
                                <div className="plugin-chips">
                                  {item.runtimeSupport.map((rt) => (
                                    <Tag
                                      key={rt}
                                      size="small"
                                      color={rt === "pi" ? "blue" : "violet"}
                                    >
                                      {rt.toUpperCase()}
                                    </Tag>
                                  ))}
                                  <Tag size="small" type="ghost">
                                    {item.category}
                                  </Tag>
                                  {item.tools.map((tool) => (
                                    <Tag
                                      key={tool}
                                      size="small"
                                      type="light"
                                      className="plugin-tool-chip"
                                    >
                                      {tool}
                                    </Tag>
                                  ))}
                                </div>
                                <PluginLinks client={client} repo={repo} />
                              </div>
                            </div>
                            <Typography.Text
                              type="secondary"
                              size="small"
                              component="p"
                              className="plugin-card-desc"
                            >
                              {item.description}
                            </Typography.Text>
                            {item.note ? (
                              <div className="plugin-note-panel">
                                <Typography.Text
                                  type="tertiary"
                                  size="small"
                                  component="p"
                                  className="plugin-card-note"
                                >
                                  {item.note}
                                </Typography.Text>
                              </div>
                            ) : null}
                            {item.id === "nas-codemode" && item.enabled ? (
                              <div className="plugin-config">
                                <Typography.Text
                                  type="secondary"
                                  size="small"
                                  className="plugin-config-label"
                                >
                                  {t("Code Mode 模式")}
                                </Typography.Text>
                                <Select
                                  size="small"
                                  style={{ width: "100%" }}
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
                              </div>
                            ) : null}
                            <div className="plugin-card-footer">
                              <Tag
                                size="small"
                                type="light"
                                color={item.enabled ? "green" : "grey"}
                                className="plugins-status-tag"
                              >
                                {item.enabled ? t("已启用") : t("已停用")}
                              </Tag>
                              <div className="plugins-footer-actions">
                                {item.id === "dsh-office-kit" &&
                                item.enabled &&
                                onOpenFiles ? (
                                  <Button
                                    size="small"
                                    onClick={() => onOpenFiles()}
                                  >
                                    {t("打开文件与产物预览")}
                                  </Button>
                                ) : null}
                                <Switch
                                  checked={item.enabled}
                                  loading={action.busy}
                                  aria-label={`${t("内置插件")}: ${item.name}`}
                                  onChange={(checked) =>
                                    void toggleBuiltin(item.id, checked)
                                  }
                                />
                              </div>
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  </CatalogSection>

                  <CatalogSection
                    title={t("官方与社区 Office / 效率技能")}
                    hint={t(
                      "直接复用 Octop 与 Anthropic 官方 SKILL.md，替代手工造轮子；安装后可在技能中心随时启停。"
                    )}
                    count={(data.recommendedSkills ?? []).length}
                  >
                    <div className="plugins-grid">
                      {(data.recommendedSkills ?? []).map((sk) => {
                        const isInstalled = installedSkillNames.has(sk.name);
                        const accent = pluginAccent(sk.id, sk.category);
                        const brand = SKILL_SOURCE_BRANDS[sk.source];
                        const repo = resolveGithubRepo(sk.source, sk.id);
                        return (
                          <Card
                            key={sk.id}
                            className="plugin-card"
                            style={accentStyle(accent)}
                            bodyStyle={{ padding: 16 }}
                          >
                            <div className="plugin-card-head">
                              <PluginTile
                                accent={accent}
                                glyph={categoryGlyph(sk.category)}
                                brand={brand}
                              />
                              <div className="plugin-card-heading">
                                <Typography.Text
                                  strong
                                  className="plugin-card-title"
                                >
                                  {sk.name}
                                </Typography.Text>
                                <div className="plugin-chips">
                                  <SourceBadge
                                    label={sk.source}
                                    brand={brand}
                                  />
                                  <Tag size="small" type="ghost">
                                    {sk.category}
                                  </Tag>
                                </div>
                                <PluginLinks client={client} repo={repo} />
                              </div>
                            </div>
                            <Typography.Text
                              type="tertiary"
                              size="small"
                              component="p"
                              className="plugin-card-desc"
                            >
                              {sk.description}
                            </Typography.Text>
                            <div
                              className={`plugin-card-footer${
                                sk.url ? "" : " is-end"
                              }`}
                            >
                              {sk.url ? (
                                <a
                                  className="plugin-external-link"
                                  href={sk.url}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  <IconExternalLink size={13} />
                                  <span>{t("查看详情")}</span>
                                </a>
                              ) : null}
                              <Button
                                size="small"
                                type={isInstalled ? "tertiary" : "primary"}
                                theme={isInstalled ? "borderless" : "solid"}
                                disabled={isInstalled || action.busy}
                                onClick={() => void installSkillPack(sk)}
                              >
                                {isInstalled ? t("已安装") : t("一键安装技能")}
                              </Button>
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  </CatalogSection>
                </div>
              </TabPane>

              <TabPane
                tab={
                  data.community.engine === "dsh"
                    ? t("DSH 组合包与连接器")
                    : t("社区插件 (Pi)")
                }
                itemKey="ecosystem"
              >
                <div className="plugins-panel">
                  <Banner
                    type="info"
                    className="plugins-banner"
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
                          <Button
                            size="small"
                            onClick={() => onOpenProviders()}
                          >
                            {t("切换运行引擎")}
                          </Button>
                        ) : null}
                      </Space>
                    }
                  />

                  <CatalogSection
                    title={
                      data.community.engine === "dsh"
                        ? t("安装 DSH 扩展 / 组合包")
                        : t("安装 Pi 社区扩展包")
                    }
                    hint={
                      data.community.engine === "dsh"
                        ? t("输入 npm 包名安装到 DSH 扩展目录并自动启用。")
                        : t(
                            "支持 npm:<pkg>、git:<owner/repo> 或 GitHub HTTPS 地址（如 pi-web-access、pi-subagents 等）。"
                          )
                    }
                  >
                    <Card
                      className="plugins-toolbar-card"
                      bodyStyle={{ padding: 16 }}
                    >
                      <div className="plugins-install-form">
                        <div
                          className={`plugins-form-fields${
                            data.community.engine === "pi" ? "" : " is-single"
                          }`}
                        >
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
                                  {
                                    value: "user",
                                    label: t("全局用户目录 (user)"),
                                  },
                                  {
                                    value: "project",
                                    label: t("当前工作区 (project)"),
                                  },
                                ]}
                                onChange={(v) =>
                                  setInstallScope(
                                    v === "project" ? "project" : "user"
                                  )
                                }
                              />
                            </Field>
                          ) : null}
                        </div>
                        <div className="plugins-form-actions">
                          <Button
                            type="primary"
                            theme="solid"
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
                        </div>
                      </div>
                    </Card>
                  </CatalogSection>

                  <CatalogSection
                    title={
                      data.community.engine === "dsh"
                        ? t("搜索 npm DSH 扩展包")
                        : t("搜索 npm Pi 社区包")
                    }
                    hint={t("实时检索 npm 公开仓库并一键安装。")}
                    count={
                      searchResults.length > 0
                        ? searchResults.length
                        : undefined
                    }
                  >
                    <Card
                      className="plugins-toolbar-card"
                      bodyStyle={{ padding: 16 }}
                    >
                      <div className="plugins-search-row">
                        <Input
                          prefix={<IconSearch />}
                          value={searchQuery}
                          onChange={setSearchQuery}
                          aria-label={t("输入关键词搜索（留空列出热门扩展包）")}
                          placeholder={t(
                            "输入关键词搜索（留空列出热门扩展包）"
                          )}
                          onEnterPress={() => void searchRegistry()}
                        />
                        <Button
                          type="primary"
                          theme="solid"
                          loading={searchBusy}
                          onClick={() => void searchRegistry()}
                        >
                          {t("搜索 npm")}
                        </Button>
                      </div>
                    </Card>
                    {searchError ? (
                      <Banner
                        type="danger"
                        className="plugins-banner"
                        description={searchError}
                      />
                    ) : null}
                    {searchResults.length > 0 ? (
                      <div className="plugins-grid">
                        {searchResults.map((hit) => {
                          const accent = pluginAccent(hit.name);
                          const repo = resolveGithubRepo(hit.name, hit.source);
                          const npm = {
                            name: hit.name,
                            href: hit.url ?? npmPackageUrl(hit.name),
                          };
                          return (
                            <Card
                              key={hit.name}
                              className="plugin-card"
                              style={accentStyle(accent)}
                              bodyStyle={{ padding: 16 }}
                            >
                              <div className="plugin-card-head">
                                <PluginTile
                                  accent={accent}
                                  glyph={<IconPackage />}
                                />
                                <div className="plugin-card-heading">
                                  <Typography.Text
                                    strong
                                    className="plugin-card-title"
                                  >
                                    {hit.name}
                                  </Typography.Text>
                                  <div className="plugin-chips">
                                    <Tag size="small" color="cyan">
                                      v{hit.version}
                                    </Tag>
                                  </div>
                                  <PluginLinks
                                    client={client}
                                    repo={repo}
                                    npm={npm}
                                  />
                                </div>
                              </div>
                              {hit.description ? (
                                <Typography.Text
                                  type="secondary"
                                  size="small"
                                  component="p"
                                  className="plugin-card-desc"
                                >
                                  {hit.description}
                                </Typography.Text>
                              ) : null}
                              <div className="plugin-card-footer is-end">
                                <Button
                                  size="small"
                                  type="primary"
                                  theme="solid"
                                  disabled={action.busy}
                                  onClick={() =>
                                    void installSourcePkg(hit.source)
                                  }
                                >
                                  {t("安装")}
                                </Button>
                              </div>
                            </Card>
                          );
                        })}
                      </div>
                    ) : null}
                  </CatalogSection>

                  {data.community.engine === "dsh" ? (
                    <CatalogSection
                      title={t("DSH 官方组合包目录")}
                      hint={t(
                        "已随 Core 安装的可选组合包可直接开关；连接器与子代理包可按需在线安装。新开会话生效。"
                      )}
                      count={(data.community.dshBundles ?? []).length}
                    >
                      <div className="plugins-grid">
                        {(data.community.dshBundles ?? []).map((bundle) => {
                          const accent = pluginAccent(
                            bundle.packageName,
                            "runtime"
                          );
                          const repo = resolveGithubRepo(bundle.packageName);
                          return (
                            <Card
                              key={bundle.packageName}
                              className="plugin-card"
                              style={accentStyle(accent)}
                              bodyStyle={{ padding: 16 }}
                            >
                              <div className="plugin-card-head">
                                <PluginTile
                                  accent={accent}
                                  glyph={<IconServer />}
                                  brand={siDeepseek}
                                />
                                <div className="plugin-card-heading">
                                  <Typography.Text
                                    strong
                                    className="plugin-card-title"
                                  >
                                    {bundle.title}
                                  </Typography.Text>
                                  <div className="plugin-chips">
                                    <Tag
                                      size="small"
                                      color={DSH_KIND_COLOR[bundle.kind]}
                                    >
                                      {bundle.kind}
                                    </Tag>
                                    <Tag size="small" type="ghost">
                                      {bundle.packageName}
                                    </Tag>
                                  </div>
                                  <PluginLinks client={client} repo={repo} />
                                </div>
                              </div>
                              {bundle.description ? (
                                <Typography.Text
                                  type="secondary"
                                  size="small"
                                  component="p"
                                  className="plugin-card-desc"
                                >
                                  {bundle.description}
                                </Typography.Text>
                              ) : null}
                              <div className="plugin-card-footer">
                                <Tag
                                  size="small"
                                  type="light"
                                  color={bundle.installed ? "green" : "grey"}
                                  className="plugins-status-tag"
                                >
                                  {bundle.installed
                                    ? t("已安装")
                                    : t("按需安装")}
                                </Tag>
                                {bundle.installed ? (
                                  <Switch
                                    checked={bundle.enabled}
                                    loading={action.busy}
                                    aria-label={bundle.title}
                                    onChange={(checked) =>
                                      void toggleDsh(
                                        bundle.packageName,
                                        checked
                                      )
                                    }
                                  />
                                ) : (
                                  <Button
                                    size="small"
                                    type="primary"
                                    theme="solid"
                                    loading={action.busy}
                                    onClick={() =>
                                      void installSourcePkg(bundle.packageName)
                                    }
                                  >
                                    {t("安装并启用")}
                                  </Button>
                                )}
                              </div>
                            </Card>
                          );
                        })}
                      </div>
                    </CatalogSection>
                  ) : (
                    <>
                      <CatalogSection
                        title={t("已安装社区包")}
                        count={data.community.installed.length}
                      >
                        {data.community.installed.length === 0 ? (
                          <div className="plugins-empty">
                            <Empty
                              title={t("暂无已安装社区插件")}
                              description={t(
                                "可在上方输入包名安装，或从下方推荐列表中一键安装。"
                              )}
                            />
                          </div>
                        ) : (
                          <div className="plugins-grid is-compact">
                            {data.community.installed.map((pkg) => {
                              const accent = pluginAccent(pkg.source);
                              const repo = resolveGithubRepo(pkg.source);
                              const npmName = repo
                                ? null
                                : npmPackageName(pkg.source);
                              return (
                                <Card
                                  key={`${pkg.scope}:${pkg.source}`}
                                  className="plugin-card plugin-card-compact"
                                  style={accentStyle(accent)}
                                  bodyStyle={{ padding: 14 }}
                                >
                                  <div className="plugin-card-head">
                                    <PluginTile
                                      accent={accent}
                                      glyph={<IconPackage />}
                                      className="is-small"
                                    />
                                    <div className="plugin-card-heading">
                                      <Typography.Text
                                        strong
                                        className="plugin-card-title"
                                      >
                                        {pkg.source}
                                      </Typography.Text>
                                      <div className="plugin-chips">
                                        <Tag size="small" type="ghost">
                                          {pkg.scope}
                                        </Tag>
                                      </div>
                                      <PluginLinks
                                        client={client}
                                        repo={repo}
                                        npm={npmName ? { name: npmName } : null}
                                      />
                                    </div>
                                  </div>
                                  <div className="plugin-card-footer is-end">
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
                                        theme="borderless"
                                        icon={<IconDelete />}
                                        disabled={action.busy}
                                        aria-label={t("卸载")}
                                      >
                                        {t("卸载")}
                                      </Button>
                                    </Popconfirm>
                                  </div>
                                </Card>
                              );
                            })}
                          </div>
                        )}
                      </CatalogSection>

                      <CatalogSection
                        title={t("社区精选扩展（已验证 npm 包）")}
                        count={data.community.suggestions.length}
                      >
                        <div className="plugins-grid">
                          {data.community.suggestions.map((sug) => {
                            const installed = data.community.installed.some(
                              (p) => p.source === sug.source
                            );
                            const accent = pluginAccent(
                              sug.source,
                              sug.category
                            );
                            const repo = resolveGithubRepo(
                              sug.name,
                              sug.source
                            );
                            const npmName = repo
                              ? null
                              : npmPackageName(sug.source);
                            return (
                              <Card
                                key={sug.source}
                                className="plugin-card"
                                style={accentStyle(accent)}
                                bodyStyle={{ padding: 16 }}
                              >
                                <div className="plugin-card-head">
                                  <PluginTile
                                    accent={accent}
                                    glyph={<IconStar />}
                                  />
                                  <div className="plugin-card-heading">
                                    <Typography.Text
                                      strong
                                      className="plugin-card-title"
                                    >
                                      {sug.name}
                                    </Typography.Text>
                                    <div className="plugin-chips">
                                      <Tag size="small" type="ghost">
                                        {sug.category}
                                      </Tag>
                                      {sug.tags.map((tag) => (
                                        <Tag
                                          key={tag}
                                          size="small"
                                          type="light"
                                        >
                                          {tag}
                                        </Tag>
                                      ))}
                                    </div>
                                    <PluginLinks
                                      client={client}
                                      repo={repo}
                                      npm={
                                        npmName
                                          ? {
                                              name: npmName,
                                              href: npmPackageUrl(npmName),
                                            }
                                          : null
                                      }
                                    />
                                  </div>
                                </div>
                                <Typography.Text
                                  type="secondary"
                                  size="small"
                                  component="p"
                                  className="plugin-card-desc"
                                >
                                  {sug.description}
                                </Typography.Text>
                                <div className="plugin-card-footer is-end">
                                  <Button
                                    size="small"
                                    type={installed ? "tertiary" : "primary"}
                                    theme={installed ? "borderless" : "solid"}
                                    disabled={installed || action.busy}
                                    onClick={() =>
                                      void installSourcePkg(sug.source)
                                    }
                                  >
                                    {installed ? t("已安装") : t("安装")}
                                  </Button>
                                </div>
                              </Card>
                            );
                          })}
                        </div>
                      </CatalogSection>
                    </>
                  )}
                </div>
              </TabPane>
            </Tabs>
          );
        }}
      </Loaded>
    </SemiSurface>
  );
}

import { mkdir, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseSubagentFrontmatter } from "./catalog.ts";
import { BUILTIN_SUBAGENT_PROFILES } from "./profiles.ts";
import {
  expertName,
  validExpertModel,
  validExpertLimit,
  validExpertTools,
} from "./expert-settings.ts";
import { writeFileAtomic } from "../../../atomic-write.ts";
import { httpError } from "../../types.ts";
import type { RuntimeModelRef } from "../../runtime/interface.ts";

const CACHE_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;
const DEFAULT_OCTOP_PORTAL_URL = "https://octop.cloud";
const DEFAULT_OCTOP_REPO = "TencentCloud/Octop";
const OWNER_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export type ExpertLibrarySource = "market" | "library";
export type ExpertLocale = "zh" | "en";

export type OctopQuickStart = {
  title: string;
  description: string;
  prompt: string;
};

export type OctopExpertSummary = {
  id: string;
  slug: string;
  source: ExpertLibrarySource;
  label: string;
  description: string;
  scene: string;
  sceneLabel: string;
  iconUrl?: string;
  color?: string;
  skillSlugs?: string[];
  installed: boolean;
};

export type OctopExpertDetail = OctopExpertSummary & {
  systemPrompt: string;
  welcomeMessage?: string;
  quickStarts: OctopQuickStart[];
  taskExamples: string[];
};

export type OctopSceneTab = {
  id: string;
  label: string;
  count: number;
};

export type OctopExpertListResult = {
  source: ExpertLibrarySource;
  locale: ExpertLocale;
  scenes: OctopSceneTab[];
  items: OctopExpertSummary[];
  degraded?: boolean;
  error?: string;
};

type MarketExpertRaw = {
  id?: string;
  slug?: string;
  label?: Record<string, string>;
  description?: Record<string, string>;
  welcome_message?: Record<string, string>;
  scene?: string;
  icon_url?: string;
  color?: string;
  skill_slugs?: string[];
  content?: Record<string, string>;
  quick_starts?: Array<{
    title?: Record<string, string>;
    description?: Record<string, string>;
    prompt?: Record<string, string>;
  }>;
  task_examples?: Record<string, string[]>;
};

type LibraryDivisionMap = Record<
  string,
  { label?: string; icon?: string; color?: string }
>;

type LibraryEntry = {
  id: string;
  slug: string;
  division: string;
  divisionLabel: string;
  path: string;
  color?: string;
};

const MARKET_SCENE_LABELS: Record<string, { zh: string; en: string }> = {
  ecommerce: { zh: "电商运营", en: "E-Commerce" },
  finance: { zh: "金融财税", en: "Finance" },
  "content-creation": { zh: "内容创作", en: "Content Creation" },
  lifestyle: { zh: "生活日常", en: "Lifestyle" },
  marketing: { zh: "市场营销", en: "Marketing" },
  mysticism: { zh: "趣味占卜", en: "Mysticism" },
  academic: { zh: "学术科研", en: "Academic" },
  legal: { zh: "法律合规", en: "Legal" },
  tech: { zh: "技术研发", en: "Tech & Dev" },
  education: { zh: "教育学习", en: "Education" },
  healthcare: { zh: "医疗健康", en: "Healthcare" },
  hr: { zh: "人力资源", en: "HR" },
  media: { zh: "媒体影音", en: "Media" },
  design: { zh: "设计创意", en: "Design" },
};

const marketCache = new Map<
  string,
  { expiresAt: number; items: MarketExpertRaw[] }
>();
const libraryCache = new Map<
  string,
  { expiresAt: number; items: LibraryEntry[]; scenes: OctopSceneTab[] }
>();

export function clearOctopExpertCache(): void {
  marketCache.clear();
  libraryCache.clear();
}

function portalOrigin(): string {
  const raw = process.env.THEBE_OCTOP_PORTAL_URL?.trim();
  const base = raw || DEFAULT_OCTOP_PORTAL_URL;
  return base.replace(/\/+$/, "");
}

function octopRepo(): string {
  const raw = process.env.THEBE_OCTOP_REPO?.trim();
  return raw && OWNER_REPO_RE.test(raw) ? raw : DEFAULT_OCTOP_REPO;
}

function pickLocalized(
  rec: Record<string, string> | undefined,
  locale: ExpertLocale
): string {
  if (!rec) return "";
  return (
    rec[locale] ||
    rec[locale === "zh" ? "en" : "zh"] ||
    Object.values(rec).find((v) => typeof v === "string" && v.trim()) ||
    ""
  ).trim();
}

function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  if (!expertName.test(cleaned)) {
    throw new Error("Invalid expert slug");
  }
  return cleaned;
}

function isCustomCacheable(fetchImpl?: typeof fetch): boolean {
  return !fetchImpl || fetchImpl === fetch;
}

async function fetchMarketExperts(
  fetchImpl: typeof fetch
): Promise<MarketExpertRaw[]> {
  const origin = portalOrigin();
  const cacheKey = origin;
  if (isCustomCacheable(fetchImpl)) {
    const cached = marketCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.items;
    }
  }
  const res = await fetchImpl(`${origin}/api/market/experts`, {
    headers: { accept: "application/json", "user-agent": "Thebe" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Octop market returned HTTP ${res.status}`);
  }
  const payload = (await res.json()) as {
    success?: boolean;
    data?: { items?: MarketExpertRaw[] };
  };
  const items = Array.isArray(payload?.data?.items)
    ? payload.data!.items
    : null;
  if (!items) {
    throw new Error("Octop market returned unexpected catalog shape");
  }
  if (isCustomCacheable(fetchImpl)) {
    marketCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, items });
  }
  return items;
}

async function fetchLibraryCatalog(
  locale: ExpertLocale,
  fetchImpl: typeof fetch
): Promise<{ items: LibraryEntry[]; scenes: OctopSceneTab[] }> {
  const repo = octopRepo();
  const cacheKey = `${repo}:${locale}`;
  if (isCustomCacheable(fetchImpl)) {
    const cached = libraryCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { items: cached.items, scenes: cached.scenes };
    }
  }

  const divUrl = `https://raw.githubusercontent.com/${repo}/HEAD/src/octop/infra/agents/subagents/library/${locale}/divisions.json`;
  const treeUrl = `https://api.github.com/repos/${repo}/git/trees/HEAD?recursive=1`;

  const [divRes, treeRes] = await Promise.all([
    fetchImpl(divUrl, {
      headers: { accept: "application/json", "user-agent": "Thebe" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    }).catch(() => undefined),
    fetchImpl(treeUrl, {
      headers: { accept: "application/vnd.github+json", "user-agent": "Thebe" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    }),
  ]);

  if (!treeRes.ok) {
    throw new Error(`Octop GitHub tree returned HTTP ${treeRes.status}`);
  }

  let divisions: LibraryDivisionMap = {};
  if (divRes && divRes.ok) {
    try {
      const parsed = (await divRes.json()) as {
        divisions?: LibraryDivisionMap;
      };
      if (parsed.divisions && typeof parsed.divisions === "object") {
        divisions = parsed.divisions;
      }
    } catch {
      // Optional metadata; fallback to raw directory names.
    }
  }

  const treeJson = (await treeRes.json()) as {
    tree?: Array<{ path?: string; type?: string }>;
  };
  const prefix = `src/octop/infra/agents/subagents/library/${locale}/`;
  const entries: LibraryEntry[] = [];
  const counts = new Map<string, number>();

  for (const node of treeJson.tree ?? []) {
    if (node.type !== "blob" || typeof node.path !== "string") continue;
    if (!node.path.startsWith(prefix) || !node.path.endsWith(".md")) continue;
    const rel = node.path.slice(prefix.length);
    const slash = rel.indexOf("/");
    if (slash <= 0) continue;
    const division = rel.slice(0, slash);
    const file = rel.slice(slash + 1);
    if (file.includes("/") || file.toLowerCase() === "readme.md") continue;
    const slug = file.replace(/\.md$/i, "");
    const divMeta = divisions[division];
    const divisionLabel = divMeta?.label?.trim() || division;
    entries.push({
      id: `${division}/${slug}`,
      slug,
      division,
      divisionLabel,
      path: node.path,
      color: divMeta?.color,
    });
    counts.set(division, (counts.get(division) ?? 0) + 1);
  }

  const scenes: OctopSceneTab[] = Array.from(counts.entries())
    .map(([id, count]) => ({
      id,
      label: divisions[id]?.label?.trim() || id,
      count,
    }))
    .sort((a, b) => b.count - a.count);

  if (isCustomCacheable(fetchImpl)) {
    libraryCache.set(cacheKey, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      items: entries,
      scenes,
    });
  }
  return { items: entries, scenes };
}

function formatSlugTitle(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export async function listOctopExperts(
  options: {
    source?: ExpertLibrarySource;
    locale?: ExpertLocale;
    scene?: string;
    query?: string;
    installedNames?: ReadonlySet<string>;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<OctopExpertListResult> {
  const source: ExpertLibrarySource =
    options.source === "library" ? "library" : "market";
  const locale: ExpertLocale = options.locale === "en" ? "en" : "zh";
  const sceneFilter = options.scene?.trim().toLowerCase() ?? "";
  const query = options.query?.trim().toLowerCase() ?? "";
  const installedNames = options.installedNames ?? new Set<string>();
  const fetchImpl = options.fetchImpl ?? fetch;

  try {
    if (source === "market") {
      const rawItems = await fetchMarketExperts(fetchImpl);
      const sceneCounts = new Map<string, number>();
      const allMapped: OctopExpertSummary[] = [];

      for (const raw of rawItems) {
        const slug = (raw.slug || raw.id || "").trim();
        if (!slug) continue;
        const scene = (raw.scene || "general").trim();
        const sceneLabel = MARKET_SCENE_LABELS[scene]?.[locale] ?? scene;
        sceneCounts.set(scene, (sceneCounts.get(scene) ?? 0) + 1);
        allMapped.push({
          id: slug,
          slug,
          source: "market",
          label: pickLocalized(raw.label, locale) || formatSlugTitle(slug),
          description: pickLocalized(raw.description, locale),
          scene,
          sceneLabel,
          ...(raw.icon_url ? { iconUrl: raw.icon_url } : {}),
          ...(raw.color ? { color: raw.color } : {}),
          ...(Array.isArray(raw.skill_slugs)
            ? { skillSlugs: raw.skill_slugs }
            : {}),
          installed: installedNames.has(slug),
        });
      }

      const scenes: OctopSceneTab[] = Array.from(sceneCounts.entries())
        .map(([id, count]) => ({
          id,
          label: MARKET_SCENE_LABELS[id]?.[locale] ?? id,
          count,
        }))
        .sort((a, b) => b.count - a.count);

      const filtered = allMapped.filter((item) => {
        if (sceneFilter && item.scene.toLowerCase() !== sceneFilter) {
          return false;
        }
        if (query) {
          const hay =
            `${item.slug} ${item.label} ${item.description} ${item.sceneLabel}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });

      return { source, locale, scenes, items: filtered };
    }

    const { items: rawLib, scenes } = await fetchLibraryCatalog(
      locale,
      fetchImpl
    );
    const filtered = rawLib
      .filter((entry) => {
        if (sceneFilter && entry.division.toLowerCase() !== sceneFilter) {
          return false;
        }
        if (query) {
          const hay =
            `${entry.slug} ${entry.division} ${entry.divisionLabel}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      })
      .map((entry): OctopExpertSummary => ({
        id: entry.id,
        slug: entry.slug,
        source: "library",
        label: formatSlugTitle(entry.slug),
        description: entry.divisionLabel,
        scene: entry.division,
        sceneLabel: entry.divisionLabel,
        ...(entry.color ? { color: entry.color } : {}),
        installed: installedNames.has(entry.slug),
      }));

    return { source, locale, scenes, items: filtered };
  } catch (err) {
    return {
      source,
      locale,
      scenes: [],
      items: [],
      degraded: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function getOctopExpertDetail(options: {
  source: ExpertLibrarySource;
  id: string;
  locale?: ExpertLocale;
  installedNames?: ReadonlySet<string>;
  fetchImpl?: typeof fetch;
}): Promise<OctopExpertDetail> {
  const locale: ExpertLocale = options.locale === "en" ? "en" : "zh";
  const fetchImpl = options.fetchImpl ?? fetch;
  const installedNames = options.installedNames ?? new Set<string>();

  if (options.source === "market") {
    const rawItems = await fetchMarketExperts(fetchImpl);
    const target = rawItems.find(
      (item) => item.slug === options.id || item.id === options.id
    );
    if (!target) {
      throw new Error(`Octop market expert not found: ${options.id}`);
    }
    const slug = (target.slug || target.id || options.id).trim();
    const scene = (target.scene || "general").trim();
    const quickStarts: OctopQuickStart[] = (target.quick_starts ?? [])
      .map((qs) => ({
        title: pickLocalized(qs.title, locale),
        description: pickLocalized(qs.description, locale),
        prompt: pickLocalized(qs.prompt, locale),
      }))
      .filter((qs) => Boolean(qs.title && qs.prompt));
    const taskExamples = Array.isArray(target.task_examples?.[locale])
      ? target.task_examples![locale]!
      : Array.isArray(target.task_examples?.zh)
        ? target.task_examples!.zh!
        : [];
    return {
      id: slug,
      slug,
      source: "market",
      label: pickLocalized(target.label, locale) || formatSlugTitle(slug),
      description: pickLocalized(target.description, locale),
      scene,
      sceneLabel: MARKET_SCENE_LABELS[scene]?.[locale] ?? scene,
      ...(target.icon_url ? { iconUrl: target.icon_url } : {}),
      ...(target.color ? { color: target.color } : {}),
      ...(Array.isArray(target.skill_slugs)
        ? { skillSlugs: target.skill_slugs }
        : {}),
      installed: installedNames.has(slug),
      systemPrompt:
        pickLocalized(target.content, locale) ||
        pickLocalized(target.description, locale),
      welcomeMessage:
        pickLocalized(target.welcome_message, locale) || undefined,
      quickStarts,
      taskExamples,
    };
  }

  const repo = octopRepo();
  const { items } = await fetchLibraryCatalog(locale, fetchImpl);
  const entry = items.find(
    (item) => item.id === options.id || item.slug === options.id
  );
  if (!entry) {
    throw new Error(`Octop subagent profile not found: ${options.id}`);
  }
  const encodedPath = entry.path
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
  const rawUrl = `https://raw.githubusercontent.com/${repo}/HEAD/${encodedPath}`;
  const res = await fetchImpl(rawUrl, {
    headers: { accept: "text/plain, text/markdown", "user-agent": "Thebe" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${entry.path} (HTTP ${res.status})`);
  }
  const markdown = await res.text();
  const parsed = parseSubagentFrontmatter(markdown);
  return {
    id: entry.id,
    slug: entry.slug,
    source: "library",
    label: parsed.name || formatSlugTitle(entry.slug),
    description: parsed.description || entry.divisionLabel,
    scene: entry.division,
    sceneLabel: entry.divisionLabel,
    ...(entry.color ? { color: entry.color } : {}),
    installed: installedNames.has(entry.slug),
    systemPrompt: parsed.body || markdown.trim(),
    quickStarts: [],
    taskExamples: [],
  };
}

type ProfileInput = {
  name: string;
  description: string;
  systemPrompt: string;
  tools?: string[];
  maxTurns?: number;
  maxTokens?: number;
  model?: RuntimeModelRef;
  allowWrites?: boolean;
};

function serializeSubagentMarkdown(input: ProfileInput): string {
  const safeDesc = input.description.replace(/\r?\n+/g, " ").trim();
  const lines = [
    "---",
    `name: ${input.name}`,
    `description: ${JSON.stringify(safeDesc || input.name)}`,
  ];
  if (input.tools && input.tools.length > 0) {
    lines.push(`tools: [${input.tools.join(", ")}]`);
  }
  if (typeof input.maxTurns === "number" && Number.isInteger(input.maxTurns)) {
    lines.push(`maxTurns: ${input.maxTurns}`);
  }
  if (input.model)
    lines.push(`model: ${input.model.providerId}/${input.model.modelId}`);
  if (input.maxTokens) lines.push(`maxTokens: ${input.maxTokens}`);
  if (typeof input.allowWrites === "boolean") {
    lines.push(`allowWrites: ${String(input.allowWrites)}`);
  }
  lines.push("---", "", input.systemPrompt.trim(), "");
  return lines.join("\n");
}

export async function saveCustomSubagentProfile(
  input: ProfileInput & {
    createOnly?: boolean;
    homeDir?: string;
  }
): Promise<{ name: string; filePath: string }> {
  const name = input.name;
  if (!expertName.test(name) || Object.hasOwn(BUILTIN_SUBAGENT_PROFILES, name))
    throw httpError(400, "Invalid or reserved expert name");
  if (!validExpertTools(input.tools ?? [], input.allowWrites === true))
    throw httpError(400, "Unsupported expert tools");
  if (
    (input.maxTurns !== undefined && !validExpertLimit(input.maxTurns)) ||
    (input.maxTokens !== undefined && !validExpertLimit(input.maxTokens))
  )
    throw httpError(400, "Expert limits must be positive integers");
  if (input.model !== undefined && !validExpertModel(input.model))
    throw httpError(400, "Invalid expert model");
  const prompt = input.systemPrompt.trim();
  if (!prompt) {
    throw new Error("systemPrompt is required");
  }
  const agentsDir = join(input.homeDir ?? homedir(), ".thebe", "agents");
  await mkdir(agentsDir, { recursive: true });
  const filePath = join(agentsDir, `${name}.md`);
  const content = serializeSubagentMarkdown({
    ...input,
    allowWrites: input.allowWrites ?? false,
  });
  try {
    if (input.createOnly)
      await writeFile(filePath, content, { flag: "wx", mode: 0o600 });
    else await writeFileAtomic(filePath, content, { mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw httpError(409, "Expert already exists");
    throw httpError(500, "Could not save expert");
  }
  return { name, filePath };
}

export async function installOctopExpert(options: {
  source: ExpertLibrarySource;
  id: string;
  locale?: ExpertLocale;
  homeDir?: string;
  tools?: string[];
  maxTurns?: number;
  allowWrites?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{ detail: OctopExpertDetail; filePath: string }> {
  const detail = await getOctopExpertDetail({
    source: options.source,
    id: options.id,
    locale: options.locale,
    fetchImpl: options.fetchImpl,
  });
  const saved = await saveCustomSubagentProfile({
    name: sanitizeSlug(detail.slug),
    createOnly: true,
    description: `${detail.label} — ${detail.description}`.slice(0, 180),
    systemPrompt: detail.systemPrompt,
    tools: options.tools,
    maxTurns: options.maxTurns ?? 8,
    allowWrites: options.allowWrites ?? false,
    homeDir: options.homeDir,
  });
  return {
    detail: { ...detail, installed: true },
    filePath: saved.filePath,
  };
}

export async function deleteCustomSubagentProfile(
  name: string,
  homeDir?: string
): Promise<boolean> {
  if (!expertName.test(name) || Object.hasOwn(BUILTIN_SUBAGENT_PROFILES, name))
    throw httpError(400, "Invalid or reserved expert name");
  const safeName = name;
  const filePath = join(
    homeDir ?? homedir(),
    ".thebe",
    "agents",
    `${safeName}.md`
  );
  try {
    await unlink(filePath);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

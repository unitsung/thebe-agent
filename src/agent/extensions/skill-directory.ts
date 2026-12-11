import { parseSkillFrontmatter } from "./skills.ts";

const OWNER_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SAFE_RELATIVE_PATH_RE = /^[A-Za-z0-9_./-]+$/;
const MAX_SKILL_BYTES = 1_048_576;
const REQUEST_TIMEOUT_MS = 15_000;
const SKILL_ROOTS = ["skills/", ".claude/skills/", ".agents/skills/"];

export type SkillDirectoryHit = {
  id: string;
  name: string;
  skillId: string;
  description?: string;
  source: string;
  path?: string;
  installs?: number;
  url?: string;
};

export class SkillDirectoryError extends Error {
  readonly code:
    | "invalid_query"
    | "invalid_source"
    | "not_found"
    | "upstream_error"
    | "too_large"
    | "invalid_skill";

  constructor(message: string, code: SkillDirectoryError["code"]) {
    super(message);
    this.name = "SkillDirectoryError";
    this.code = code;
  }
}

export async function searchSkillDirectory(
  query: string,
  options: {
    limit?: number;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<SkillDirectoryHit[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) {
    throw new SkillDirectoryError(
      "Search query must be at least 2 characters",
      "invalid_query"
    );
  }
  const limit = Math.max(1, Math.min(50, Math.floor(options.limit ?? 20)));
  const url = new URL("https://skills.sh/api/search");
  url.searchParams.set("q", trimmed);
  url.searchParams.set("limit", String(limit));

  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchWithTimeout(
    url.toString(),
    {
      headers: {
        accept: "application/json",
        "user-agent": "Thebe",
      },
    },
    fetchImpl
  );
  if (!response.ok) {
    throw new SkillDirectoryError(
      `skills.sh search failed with HTTP ${response.status}`,
      "upstream_error"
    );
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new SkillDirectoryError(
      "skills.sh returned invalid JSON",
      "upstream_error"
    );
  }

  const rawSkills =
    parsed &&
    typeof parsed === "object" &&
    Array.isArray((parsed as { skills?: unknown }).skills)
      ? (parsed as { skills: unknown[] }).skills
      : null;

  if (!rawSkills) {
    throw new SkillDirectoryError(
      "skills.sh returned an unexpected response shape",
      "upstream_error"
    );
  }

  const seen = new Set<string>();
  const hits: SkillDirectoryHit[] = [];
  for (const item of rawSkills) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    const source = typeof rec.source === "string" ? rec.source.trim() : "";
    const skillId =
      typeof rec.skillId === "string" && rec.skillId.trim()
        ? rec.skillId.trim()
        : typeof rec.name === "string"
          ? rec.name.trim()
          : "";
    const name =
      typeof rec.name === "string" && rec.name.trim()
        ? rec.name.trim()
        : skillId;
    if (!id || !source || !name || !OWNER_REPO_RE.test(source)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    const description =
      typeof rec.description === "string" && rec.description.trim()
        ? rec.description.trim()
        : undefined;
    const path =
      typeof rec.path === "string" && rec.path.trim()
        ? rec.path.trim()
        : undefined;
    const installs =
      typeof rec.installs === "number" && Number.isFinite(rec.installs)
        ? rec.installs
        : undefined;
    hits.push({
      id,
      name,
      skillId,
      source,
      ...(description ? { description } : {}),
      ...(path ? { path } : {}),
      ...(installs !== undefined ? { installs } : {}),
      url: `https://skills.sh/${source}/${encodeURIComponent(skillId)}`,
    });
  }
  return hits;
}

export async function fetchRemoteSkillContent(
  input: {
    source: string;
    path?: string;
    name?: string;
  },
  options: {
    fetchImpl?: typeof fetch;
  } = {}
): Promise<{ content: string; sourceUrl: string }> {
  const source = input.source.trim();
  if (!OWNER_REPO_RE.test(source) || source.includes("..")) {
    throw new SkillDirectoryError(
      "source must be a GitHub owner/repo identifier",
      "invalid_source"
    );
  }
  const [owner, repo] = source.split("/") as [string, string];
  const fetchImpl = options.fetchImpl ?? fetch;

  const candidatePaths: string[] = [];
  if (input.path) {
    const cleanPath = input.path.trim().replace(/^\/+/, "");
    if (!SAFE_RELATIVE_PATH_RE.test(cleanPath) || cleanPath.includes("..")) {
      throw new SkillDirectoryError(
        "invalid skill file path",
        "invalid_source"
      );
    }
    candidatePaths.push(cleanPath);
  }

  const wantedName = input.name?.trim();
  if (wantedName && /^[A-Za-z0-9_.-]+$/.test(wantedName)) {
    for (const root of SKILL_ROOTS) {
      candidatePaths.push(`${root}${wantedName}/SKILL.md`);
    }
  }

  // Try GitHub git tree discovery when no explicit path is given or direct paths miss.
  const discovered = await discoverSkillPathsInRepo(
    owner,
    repo,
    wantedName,
    fetchImpl
  );
  for (const discoveredPath of discovered) {
    if (!candidatePaths.includes(discoveredPath)) {
      candidatePaths.push(discoveredPath);
    }
  }
  if (!candidatePaths.includes("SKILL.md")) {
    candidatePaths.push("SKILL.md");
  }

  const branches = ["HEAD", "main", "master"];
  for (const relPath of candidatePaths) {
    for (const branch of branches) {
      const encodedPath = relPath
        .split("/")
        .map((seg) => encodeURIComponent(seg))
        .join("/");
      const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${encodedPath}`;
      const res = await fetchWithTimeout(
        rawUrl,
        {
          headers: {
            accept: "text/plain, text/markdown",
            "user-agent": "Thebe",
          },
        },
        fetchImpl
      ).catch(() => undefined);
      if (!res || !res.ok) continue;
      const buf = await res.arrayBuffer();
      if (buf.byteLength > MAX_SKILL_BYTES) {
        throw new SkillDirectoryError(
          "SKILL.md exceeds 1 MB limit",
          "too_large"
        );
      }
      const content = Buffer.from(buf).toString("utf8");
      const frontmatter = parseSkillFrontmatter(content);
      if (!frontmatter.name) continue;
      return { content, sourceUrl: rawUrl };
    }
  }

  throw new SkillDirectoryError(
    `No valid SKILL.md found in ${source}`,
    "not_found"
  );
}

async function discoverSkillPathsInRepo(
  owner: string,
  repo: string,
  wantedName: string | undefined,
  fetchImpl: typeof fetch
): Promise<string[]> {
  try {
    const res = await fetchWithTimeout(
      `https://api.github.com/repos/${owner}/${repo}/git/trees/HEAD?recursive=1`,
      {
        headers: {
          accept: "application/vnd.github+json",
          "user-agent": "Thebe",
        },
      },
      fetchImpl
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      tree?: Array<{ type?: string; path?: string }>;
    };
    const blobs = (data.tree ?? [])
      .filter(
        (entry) => entry.type === "blob" && typeof entry.path === "string"
      )
      .map((entry) => entry.path as string)
      .filter(
        (path) =>
          (path === "SKILL.md" || path.endsWith("/SKILL.md")) &&
          !path.includes("node_modules/")
      );
    if (!wantedName) return blobs.slice(0, 10);
    const lower = wantedName.toLowerCase();
    const prioritized = blobs.filter((path) => {
      const parts = path.split("/");
      const folder =
        parts.length >= 2 ? parts[parts.length - 2]!.toLowerCase() : "";
      return folder === lower || lower.endsWith(folder);
    });
    return [
      ...prioritized,
      ...blobs.filter((p) => !prioritized.includes(p)),
    ].slice(0, 10);
  } catch {
    return [];
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof SkillDirectoryError) throw error;
    throw new SkillDirectoryError(
      error instanceof Error ? error.message : String(error),
      "upstream_error"
    );
  } finally {
    clearTimeout(timer);
  }
}

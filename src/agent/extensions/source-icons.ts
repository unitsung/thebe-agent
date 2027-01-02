/**
 * Publisher artwork for plugins and skills. The console's content security
 * policy only loads same-origin images, so Core fetches and caches them.
 */
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const NPM_RE = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;
const IMAGE_TYPE_RE = /^image\/(png|jpeg|gif|webp)\b/;
const MAX_BYTES = 262_144;
const TTL_MS = 24 * 3_600_000;
const FAILURE_TTL_MS = 10 * 60_000;
const CACHE_LIMIT = 500;

export type SourceIcon = { body: ArrayBuffer; type: string };

export function createSourceIcons(fetchImpl: typeof fetch = fetch) {
  const cache = new Map<
    string,
    { expiresAt: number; value: Promise<SourceIcon | undefined> }
  >();

  async function avatar(owner: string): Promise<SourceIcon | undefined> {
    const response = await fetchImpl(
      `https://github.com/${owner}.png?size=96`,
      {
        headers: { "user-agent": "Thebe" },
        signal: AbortSignal.timeout(8_000),
      }
    );
    const type = response.headers.get("content-type") ?? "";
    if (!response.ok || !IMAGE_TYPE_RE.test(type)) return undefined;
    const body = await response.arrayBuffer();
    return body.byteLength > MAX_BYTES ? undefined : { body, type };
  }

  async function npmOwner(name: string): Promise<string | undefined> {
    const response = await fetchImpl(
      `https://registry.npmjs.org/${encodeURIComponent(name)}/latest`,
      { signal: AbortSignal.timeout(8_000) }
    );
    if (!response.ok) return undefined;
    const { repository } = (await response.json()) as {
      repository?: string | { url?: string };
    };
    const url = typeof repository === "string" ? repository : repository?.url;
    return /github(?:\.com[/:]|:)([A-Za-z0-9-]+)\//.exec(url ?? "")?.[1];
  }

  async function load(source: string): Promise<SourceIcon | undefined> {
    const [kind, name = ""] = source.split(/:(.*)/s);
    if (kind === "github") {
      return OWNER_RE.test(name) ? avatar(name) : undefined;
    }
    if (kind === "npm" && NPM_RE.test(name)) {
      const owner = await npmOwner(name);
      return owner && OWNER_RE.test(owner) ? avatar(owner) : undefined;
    }
    return undefined;
  }

  return {
    get(source: string): Promise<SourceIcon | undefined> {
      const now = Date.now();
      const cached = cache.get(source);
      if (cached && cached.expiresAt > now) return cached.value;
      const entry = {
        expiresAt: now + TTL_MS,
        value: load(source).catch(() => undefined),
      };
      void entry.value.then((icon) => {
        if (!icon) entry.expiresAt = Date.now() + FAILURE_TTL_MS;
      });
      if (cache.size >= CACHE_LIMIT) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      cache.set(source, entry);
      return entry.value;
    },
  };
}

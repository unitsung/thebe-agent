/**
 * The package library published at pi.dev/packages. Only the first page of each
 * ordering is readable without a browser challenge, which is what we show.
 */
const ORIGIN = "https://pi.dev/packages";
const TTL_MS = 10 * 60_000;
const NAME_RE = /^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i;

export const PI_LIBRARY_VIEWS = [
  "popular",
  "rising",
  "latest",
  "official",
] as const;
export type PiLibraryView = (typeof PI_LIBRARY_VIEWS)[number];

export type PiPackage = {
  name: string;
  source: string;
  description: string;
  downloads?: number;
  kind?: string;
  author?: string;
  version?: string;
  updated?: string;
};

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  "#x27": "'",
};
const text = (html: string | undefined) =>
  (html ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(
      /&(amp|lt|gt|quot|#39|#x27);/g,
      (_, key: string) => ENTITIES[key] ?? ""
    )
    .trim();

function entry(html: string, linkClass: string): PiPackage | undefined {
  const name = text(
    new RegExp(`class="${linkClass}">([\\s\\S]*?)</a>`).exec(html)?.[1]
  );
  if (!NAME_RE.test(name)) return undefined;
  const downloads = /title="([\d,]+) downloads/.exec(html)?.[1];
  const meta = [
    ...(
      /class="package_rows_meta">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? ""
    ).matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g),
  ].map((match) => text(match[1]));
  const [kind, author, version, updated] = meta;
  return {
    name,
    source: "npm:" + name,
    description: text(
      /class="packages?_(?:index|rows_)[Dd]escription">([\s\S]*?)<\/p>/.exec(
        html
      )?.[1]
    ),
    ...(downloads ? { downloads: Number(downloads.replaceAll(",", "")) } : {}),
    ...(kind ? { kind } : {}),
    ...(author ? { author } : {}),
    ...(version ? { version: version.replace(/^v/, "") } : {}),
    ...(updated ? { updated } : {}),
  };
}

const entries = (html: string, marker: string, linkClass: string) =>
  html
    .split(marker)
    .slice(1)
    .map((chunk) => entry(chunk.split("</li>")[0]!, linkClass))
    .filter((row): row is PiPackage => Boolean(row));

/** Rows of the "All packages" list, in the order requested from pi.dev. */
export const parsePiRows = (html: string) =>
  entries(html, '<li class="package_rows_row">', "package_rows_name");

/** One of the ranked columns above the list, by its heading. */
export function parsePiColumn(html: string, title: string): PiPackage[] {
  const column = html
    .split('class="packages_indexColumn"')
    .find((chunk) => chunk.includes(`>${title}</h3>`));
  return column
    ? entries(column.split("</ol>")[0]!, "<li>", "packages_indexName")
    : [];
}

const cache = new Map<string, { expiresAt: number; html: string }>();

async function page(query: string, fetchImpl: typeof fetch): Promise<string> {
  const cached = cache.get(query);
  if (fetchImpl === fetch && cached && cached.expiresAt > Date.now()) {
    return cached.html;
  }
  const response = await fetchImpl(ORIGIN + query, {
    headers: { accept: "text/html", "user-agent": "Thebe" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`pi.dev returned HTTP ${response.status}`);
  const html = await response.text();
  if (cache.size >= 50) cache.clear();
  cache.set(query, { html, expiresAt: Date.now() + TTL_MS });
  return html;
}

export async function listPiPackages(
  options: {
    view?: PiLibraryView;
    query?: string;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<PiPackage[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const query = options.query?.trim().slice(0, 80);
  const view = options.view ?? "popular";
  let rows: PiPackage[];
  if (query) {
    rows = parsePiRows(
      await page("?q=" + encodeURIComponent(query), fetchImpl)
    );
  } else {
    const html = await page(
      view === "latest" ? "?sort=recent" : "?sort=downloads",
      fetchImpl
    );
    rows =
      view === "official"
        ? parsePiColumn(html, "Made by Earendil")
        : view === "rising"
          ? parsePiColumn(html, "Rising")
          : parsePiRows(html);
    if (!rows.length) throw new Error("pi.dev returned an unexpected page");
  }
  return rows;
}

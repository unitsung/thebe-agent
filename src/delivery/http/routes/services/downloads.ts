import { downloadInspectionSummaries } from "../../../../agent/capabilities/inspections/downloads.ts";
import {
  resolveDownloadServices,
  type ResolveDownloadServicesOptions,
  type ResolvedDownloadServices,
} from "../../../../app/services/downloads-service.ts";
import { quiescedWrite, type ThebeHttpContext } from "../../context.ts";
import { json, PRODUCT_HTTP_PATH, readJson } from "../../http-helpers.ts";
import { invalidBody } from "../../protocol/parsing.ts";

export type DownloadsRouteOptions = ResolveDownloadServicesOptions;

export async function handleDownloadsRoutes(
  context: ThebeHttpContext,
  options: DownloadsRouteOptions = {}
): Promise<Response | undefined> {
  const { path } = context;
  const isDownloads =
    path === PRODUCT_HTTP_PATH.downloads ||
    path.startsWith(`${PRODUCT_HTTP_PATH.downloads}/`);
  const isResources =
    path === PRODUCT_HTTP_PATH.resourceSearch ||
    path.startsWith("/v1/resources/sqmusic");

  if (!isDownloads && !isResources) {
    return undefined;
  }

  const resolved = resolveDownloadServices(options);

  if (isDownloads) {
    return handleDownloadQueue(context, resolved, options);
  }
  return handleResourceSearch(context, resolved);
}

async function handleDownloadQueue(
  context: ThebeHttpContext,
  resolved: ResolvedDownloadServices,
  options: DownloadsRouteOptions
): Promise<Response | undefined> {
  const { request, path, parts } = context;
  const { engines, hub, openList } = resolved;

  if (path === PRODUCT_HTTP_PATH.downloads && request.method === "GET") {
    if (!hub) {
      return json({
        downloads: [],
        engines,
        unreachable: [],
        configured: false,
      });
    }
    const filterParam = context.url.searchParams.get("filter") ?? "all";
    const filter = (
      ["all", "downloading", "completed", "paused", "errored"].includes(
        filterParam
      )
        ? filterParam
        : "all"
    ) as "all" | "downloading" | "completed" | "paused" | "errored";
    const engineParam =
      context.url.searchParams.get("engine")?.trim() || undefined;
    const category =
      context.url.searchParams.get("category")?.trim() || undefined;
    const rawLimit = Number(context.url.searchParams.get("limit"));
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(200, Math.floor(rawLimit))
        : 100;

    const inspecting = context.url.searchParams.get("view") === "inspection";
    try {
      if (inspecting && context.url.searchParams.get("format") === "summary") {
        if (engineParam || category || filterParam !== "all")
          return invalidBody("Summary requires an unfiltered queue");
        return json({
          configured: true,
          inspection: true,
          ...(await downloadInspectionSummaries(hub)),
        });
      }
      const query = {
        filter,
        engine: engineParam,
        category,
        ...(inspecting ? { inspection: true as const } : { limit }),
      };
      const { downloads, unreachable } = hub.listWithProblems
        ? await hub.listWithProblems(query)
        : { downloads: await hub.list(query), unreachable: [] };
      return json({
        ...(inspecting ? { inspection: true } : {}),
        downloads: inspecting
          ? downloads.map(({ name, engine, phase }) => ({
              name,
              engine,
              phase,
            }))
          : downloads,
        engines,
        unreachable: inspecting
          ? unreachable.map(
              (message) =>
                engines.find((name) => message.startsWith(name + ":")) ??
                "unknown"
            )
          : unreachable,
        configured: true,
      });
    } catch (error) {
      if (inspecting)
        return json(
          { ok: false, error: "Download inspection unavailable" },
          502
        );
      return json(
        {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
          downloads: [],
          engines,
          unreachable: [error instanceof Error ? error.message : String(error)],
          configured: true,
        },
        502
      );
    }
  }

  if (path === PRODUCT_HTTP_PATH.downloads && request.method === "POST") {
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    const body = await readJson(request);
    const urls = Array.isArray(body.urls)
      ? body.urls
          .map((u) => (typeof u === "string" ? u.trim() : ""))
          .filter(Boolean)
      : [];
    if (urls.length === 0) {
      return invalidBody("urls must be a non-empty array of download links");
    }
    const engine =
      typeof body.engine === "string" && body.engine.trim()
        ? body.engine.trim()
        : undefined;
    const savePath =
      typeof body.savePath === "string" && body.savePath.trim()
        ? body.savePath.trim()
        : undefined;
    const category =
      typeof body.category === "string" && body.category.trim()
        ? body.category.trim()
        : undefined;
    const paused = typeof body.paused === "boolean" ? body.paused : undefined;

    if (engine === "openlist") {
      if (!openList) {
        return json(
          { ok: false, error: "OpenList storage is not configured" },
          400
        );
      }
      try {
        const result = await addOpenListOfflineDownload(
          openList,
          {
            urls,
            path: savePath ?? "/",
            tool: typeof body.tool === "string" ? body.tool.trim() : undefined,
          },
          options.fetchImpl ?? fetch
        );
        return json(
          { ok: true, submitted: urls.length, engine: "openlist", ...result },
          201
        );
      } catch (error) {
        return json(
          {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          },
          502
        );
      }
    }

    if (!hub) {
      return json(
        {
          ok: false,
          error: "No download engine (qBittorrent/aria2) is configured",
        },
        400
      );
    }
    try {
      const result = await hub.add({
        urls,
        ...(engine ? { engine } : {}),
        ...(savePath ? { savePath } : {}),
        ...(category ? { category } : {}),
        ...(paused !== undefined ? { paused } : {}),
      });
      return json({ ok: true, ...result }, 201);
    } catch (error) {
      return json(
        {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        },
        502
      );
    }
  }

  // /v1/downloads/{hash}/pause | /resume | DELETE /v1/downloads/{hash}
  if (parts.length === 4 && (parts[3] === "pause" || parts[3] === "resume")) {
    if (request.method !== "POST") return undefined;
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    if (!hub) {
      return json({ ok: false, error: "No download engine configured" }, 400);
    }
    const hash = decodeURIComponent(parts[2] ?? "").trim();
    if (!hash) return invalidBody("download hash is required");
    try {
      if (parts[3] === "pause") {
        if (!hub.pause) {
          return json({ ok: false, error: "pause is not supported" }, 400);
        }
        await hub.pause([hash]);
      } else {
        if (!hub.resume) {
          return json({ ok: false, error: "resume is not supported" }, 400);
        }
        await hub.resume([hash]);
      }
      return json({ ok: true });
    } catch (error) {
      return json(
        {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        },
        502
      );
    }
  }

  if (parts.length === 3 && request.method === "DELETE") {
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    if (!hub) {
      return json({ ok: false, error: "No download engine configured" }, 400);
    }
    const hash = decodeURIComponent(parts[2] ?? "").trim();
    if (!hash) return invalidBody("download hash is required");
    const deleteFiles = context.url.searchParams.get("deleteFiles") === "true";
    try {
      if (!hub.remove) {
        return json({ ok: false, error: "remove is not supported" }, 400);
      }
      await hub.remove([hash], deleteFiles);
      return json({ ok: true });
    } catch (error) {
      return json(
        {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        },
        502
      );
    }
  }

  return undefined;
}

async function handleResourceSearch(
  context: ThebeHttpContext,
  resolved: ResolvedDownloadServices
): Promise<Response | undefined> {
  const { request, path } = context;
  const { prowlarr, sqmusic, cloudsaver } = resolved;

  if (path === "/v1/resources/sqmusic/plugins" && request.method === "GET") {
    if (!sqmusic) {
      return json({ configured: false, plugins: [] });
    }
    try {
      const result = await sqmusic.read({ action: "plugins" });
      return json({ configured: true, plugins: result });
    } catch (error) {
      return json(
        {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        },
        502
      );
    }
  }

  if (path === "/v1/resources/sqmusic/tasks" && request.method === "GET") {
    if (!sqmusic) {
      return json({ configured: false, tasks: [] });
    }
    try {
      const result = await sqmusic.read({ action: "tasks", limit: 30 });
      return json({ configured: true, ...(result as object) });
    } catch (error) {
      return json(
        {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        },
        502
      );
    }
  }

  if (path === "/v1/resources/sqmusic/download" && request.method === "POST") {
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    if (!sqmusic) {
      return json({ ok: false, error: "SQMusic is not configured" }, 400);
    }
    const body = await readJson(request);
    const plugin = typeof body.plugin === "string" ? body.plugin.trim() : "";
    const id = typeof body.id === "string" ? body.id.trim() : "";
    const query = typeof body.query === "string" ? body.query.trim() : "";
    const quality =
      typeof body.quality === "string" && body.quality.trim()
        ? body.quality.trim()
        : undefined;
    const kind =
      body.kind === "album" || body.kind === "song" ? body.kind : undefined;
    if (!plugin || !id || !query) {
      return invalidBody("plugin, id, and query are required");
    }
    try {
      const outcome = await sqmusic.download({
        plugin,
        id,
        query,
        ...(quality ? { quality } : {}),
        ...(kind ? { kind } : {}),
      });
      return json({ ok: true, result: outcome }, 201);
    } catch (error) {
      return json(
        {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        },
        502
      );
    }
  }

  if (path === PRODUCT_HTTP_PATH.resourceSearch && request.method === "GET") {
    const query = context.url.searchParams.get("q")?.trim() ?? "";
    const sourceParam = context.url.searchParams.get("source") ?? "all";
    const category = context.url.searchParams.get("category") ?? "any";
    const plugin = context.url.searchParams.get("plugin")?.trim() ?? "";
    const kind =
      context.url.searchParams.get("kind") === "album" ? "album" : "song";
    const rawLimit = Number(context.url.searchParams.get("limit"));
    const limit =
      Number.isFinite(rawLimit) && rawLimit > 0
        ? Math.min(30, Math.floor(rawLimit))
        : 20;

    const configured = {
      prowlarr: Boolean(prowlarr),
      cloudsaver: Boolean(cloudsaver),
      sqmusic: Boolean(sqmusic),
    };
    if (!query) {
      return json({
        configured,
        prowlarr: [],
        cloudsaver: [],
        sqmusic: [],
        errors: {},
      });
    }

    const errors: Record<string, string> = {};
    const wantProwlarr =
      (sourceParam === "all" || sourceParam === "prowlarr") &&
      Boolean(prowlarr);
    const wantCloudsaver =
      (sourceParam === "all" || sourceParam === "cloudsaver") &&
      Boolean(cloudsaver);
    const wantSqmusic =
      (sourceParam === "all" || sourceParam === "sqmusic") && Boolean(sqmusic);

    const [prowlarrRes, cloudsaverRes, sqmusicRes] = await Promise.all([
      wantProwlarr
        ? prowlarr!
            .search({
              query,
              type: (["movie", "tv", "music", "any"].includes(category)
                ? category
                : "any") as "movie" | "tv" | "music" | "any",
              limit,
            })
            .catch((e) => {
              errors.prowlarr = e instanceof Error ? e.message : String(e);
              return [];
            })
        : Promise.resolve([]),
      wantCloudsaver
        ? cloudsaver!
            .search(query)
            .then((page) => page.results)
            .catch((e) => {
              errors.cloudsaver = e instanceof Error ? e.message : String(e);
              return [];
            })
        : Promise.resolve([]),
      wantSqmusic
        ? (async () => {
            try {
              let targetPlugin = plugin;
              if (!targetPlugin) {
                const pluginsRes = (await sqmusic!.read({
                  action: "plugins",
                })) as { plugins?: Array<{ value?: string }> } | unknown[];
                const list = Array.isArray(pluginsRes)
                  ? pluginsRes
                  : Array.isArray(
                        (pluginsRes as { plugins?: unknown[] })?.plugins
                      )
                    ? (pluginsRes as { plugins: unknown[] }).plugins
                    : [];
                const first = list[0];
                targetPlugin =
                  typeof first === "string"
                    ? first
                    : typeof (first as { value?: unknown } | undefined)
                          ?.value === "string"
                      ? String((first as { value?: unknown }).value)
                      : "kw";
              }
              const res = await sqmusic!.read({
                action: "search",
                plugin: targetPlugin,
                query,
                kind,
                limit,
              });
              return { plugin: targetPlugin, items: res };
            } catch (e) {
              errors.sqmusic = e instanceof Error ? e.message : String(e);
              return { plugin: plugin || "", items: [] };
            }
          })()
        : Promise.resolve({ plugin: "", items: [] }),
    ]);

    return json({
      configured,
      prowlarr: prowlarrRes,
      cloudsaver: cloudsaverRes,
      sqmusic: sqmusicRes,
      errors,
    });
  }

  return undefined;
}

async function addOpenListOfflineDownload(
  openList: { baseUrl: string; token: string },
  input: { urls: string[]; path: string; tool?: string },
  fetchImpl: typeof fetch
): Promise<{ tasks?: unknown[] }> {
  const normalizedPath = input.path.startsWith("/")
    ? input.path
    : `/${input.path}`;
  const res = await fetchImpl(
    `${openList.baseUrl.replace(/\/+$/, "")}/api/fs/add_offline_download`,
    {
      method: "POST",
      headers: {
        authorization: openList.token,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        path: normalizedPath,
        urls: input.urls,
        ...(input.tool ? { tool: input.tool } : {}),
      }),
      signal: AbortSignal.timeout(20_000),
    }
  );
  if (!res.ok) {
    throw new Error(`OpenList HTTP ${res.status}`);
  }
  const envelope = (await res.json()) as {
    code?: number;
    message?: string;
    data?: { tasks?: unknown[] };
  };
  if (envelope.code !== undefined && envelope.code !== 200) {
    throw new Error(envelope.message || `OpenList error ${envelope.code}`);
  }
  return envelope.data ?? {};
}

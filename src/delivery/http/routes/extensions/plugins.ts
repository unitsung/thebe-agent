import {
  listPiPackages,
  PI_LIBRARY_VIEWS,
  type PiLibraryView,
} from "../../../../agent/extensions/pi-directory.ts";
import { PRODUCT_HTTP_PATH, json, readJson } from "../../http-helpers.ts";
import { quiescedWrite, type ThebeHttpContext } from "../../context.ts";

function badRequest(error: string): Response {
  return json({ ok: false, error }, 400);
}

export async function handlePluginRoutes(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  const base = PRODUCT_HTTP_PATH.plugins;
  if (context.path !== base && !context.path.startsWith(`${base}/`)) {
    return undefined;
  }
  const service = context.plugins;
  if (!service) {
    return json({ ok: false, error: "plugins service unavailable" }, 503);
  }

  if (context.path === base && context.request.method === "GET") {
    return json({ ok: true, ...(await service.overview()) });
  }

  if (
    context.path === `${base}/repo-meta` &&
    context.request.method === "GET"
  ) {
    const repo = context.url.searchParams.get("repo")?.trim() ?? "";
    const npm = context.url.searchParams.get("npm")?.trim() ?? "";
    try {
      const meta = await service.repoMeta({
        ...(repo ? { repo } : {}),
        ...(npm ? { npm } : {}),
      });
      return json({ ok: true, ...meta });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : String(error));
    }
  }

  if (context.path === `${base}/library` && context.request.method === "GET") {
    const view = (context.url.searchParams.get("view") ??
      "popular") as PiLibraryView;
    if (!PI_LIBRARY_VIEWS.includes(view)) {
      return badRequest("view must be popular, rising, latest or official");
    }
    const query = context.url.searchParams.get("q") ?? "";
    try {
      return json({
        ok: true,
        packages: await listPiPackages({ view, query }),
      });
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

  if (context.path === `${base}/search` && context.request.method === "GET") {
    const q = context.url.searchParams.get("q") ?? "";
    try {
      const results = await service.searchCommunityRegistry(q);
      return json({ ok: true, results });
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

  if (
    context.path.startsWith(`${base}/builtin/`) &&
    context.request.method === "PATCH"
  ) {
    const quiesced = quiescedWrite(context);
    if (quiesced) return quiesced;
    const id = decodeURIComponent(
      context.path.slice(`${base}/builtin/`.length)
    ).trim();
    if (!id) return badRequest("Missing plugin id");
    const body = await readJson(context.request);
    if (typeof body.enabled !== "boolean") {
      return badRequest("enabled must be a boolean");
    }
    try {
      const overview = await service.setBuiltinEnabled(id, body.enabled);
      return json({ ok: true, ...overview });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : String(error));
    }
  }

  if (
    context.path === `${base}/codemode-mode` &&
    context.request.method === "PATCH"
  ) {
    const quiesced = quiescedWrite(context);
    if (quiesced) return quiesced;
    const body = await readJson(context.request);
    const mode =
      body.mode === "only" ? "only" : body.mode === "on" ? "on" : null;
    if (!mode) return badRequest("mode must be 'on' or 'only'");
    const overview = await service.setCodemodeMode(mode);
    return json({ ok: true, ...overview });
  }

  if (context.path === `${base}/install` && context.request.method === "POST") {
    const quiesced = quiescedWrite(context);
    if (quiesced) return quiesced;
    const body = await readJson(context.request);
    if (typeof body.source !== "string" || !body.source.trim()) {
      return badRequest("source is required");
    }
    const scope = body.scope === "project" ? "project" : "user";
    try {
      const overview = await service.installPackage(body.source, scope);
      return json({ ok: true, ...overview });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : String(error));
    }
  }

  if (
    context.path === `${base}/packages` &&
    context.request.method === "DELETE"
  ) {
    const quiesced = quiescedWrite(context);
    if (quiesced) return quiesced;
    const body = await readJson(context.request);
    if (typeof body.source !== "string" || !body.source.trim()) {
      return badRequest("source is required");
    }
    const scope = body.scope === "project" ? "project" : "user";
    try {
      const overview = await service.removePackage(body.source, scope);
      return json({ ok: true, ...overview });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : String(error));
    }
  }

  if (context.path === `${base}/update` && context.request.method === "POST") {
    const quiesced = quiescedWrite(context);
    if (quiesced) return quiesced;
    const body = await readJson(context.request);
    const source =
      typeof body.source === "string" && body.source.trim()
        ? body.source.trim()
        : undefined;
    try {
      const overview = await service.updatePackages(source);
      return json({ ok: true, ...overview });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : String(error));
    }
  }

  return json({ ok: false, error: "Method not allowed" }, 405);
}

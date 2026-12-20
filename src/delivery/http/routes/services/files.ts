import { PRODUCT_HTTP_PATH, json, readJson } from "../../http-helpers.ts";
import { quiescedWrite, type ThebeHttpContext } from "../../context.ts";

function badRequest(error: string): Response {
  return json({ ok: false, error }, 400);
}

export async function handleFileRoutes(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  const base = PRODUCT_HTTP_PATH.files;
  if (context.path !== base && !context.path.startsWith(`${base}/`)) {
    return undefined;
  }
  const service = context.files;
  if (!service) {
    return json({ ok: false, error: "files service unavailable" }, 503);
  }

  if (
    context.path === `${base}/inspection` &&
    context.request.method === "GET"
  ) {
    const scope = context.url.searchParams.get("scope");
    if (scope !== "files" && scope !== "space")
      return badRequest("Invalid scope");
    return json(await service.inspect(scope));
  }

  if (context.path === `${base}/backends` && context.request.method === "GET") {
    return json({ ok: true, ...service.listBackends() });
  }

  if (context.path === `${base}/list` && context.request.method === "GET") {
    const backend = context.url.searchParams.get("backend") ?? undefined;
    const path = context.url.searchParams.get("path") ?? "/";
    const refresh = context.url.searchParams.get("refresh") === "1";
    const pageRaw = context.url.searchParams.get("page");
    const perPageRaw = context.url.searchParams.get("perPage");
    try {
      const result = await service.list({
        backend,
        path,
        refresh,
        ...(pageRaw ? { page: Number(pageRaw) } : {}),
        ...(perPageRaw ? { perPage: Number(perPageRaw) } : {}),
      });
      return json({ ok: true, ...result });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : String(error));
    }
  }

  if (context.path === `${base}/read` && context.request.method === "GET") {
    const backend = context.url.searchParams.get("backend") ?? undefined;
    const path = context.url.searchParams.get("path") ?? "";
    if (!path.trim()) return badRequest("path query parameter is required");
    try {
      const result = await service.readText({ backend, path });
      return json({ ok: true, ...result });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : String(error));
    }
  }

  if (context.path === `${base}/download` && context.request.method === "GET") {
    const backend = context.url.searchParams.get("backend") ?? undefined;
    const path = context.url.searchParams.get("path") ?? "";
    if (!path.trim()) return badRequest("path query parameter is required");
    try {
      const file = await service.readBinary({ backend, path });
      const encodedName = encodeURIComponent(file.name);
      return new Response(new Uint8Array(file.bytes), {
        status: 200,
        headers: {
          "content-type": file.mimeType,
          "content-length": String(file.bytes.length),
          "content-disposition": `attachment; filename*=UTF-8''${encodedName}`,
          "x-content-type-options": "nosniff",
        },
      });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : String(error));
    }
  }

  if (context.path === `${base}/mkdir` && context.request.method === "POST") {
    const quiesced = quiescedWrite(context);
    if (quiesced) return quiesced;
    const body = await readJson(context.request);
    if (typeof body.path !== "string" || !body.path.trim()) {
      return badRequest("path is required");
    }
    const backend = typeof body.backend === "string" ? body.backend : undefined;
    try {
      await service.mkdir({ backend, path: body.path });
      return json({ ok: true });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : String(error));
    }
  }

  if (context.path === base && context.request.method === "DELETE") {
    const quiesced = quiescedWrite(context);
    if (quiesced) return quiesced;
    const body = await readJson(context.request);
    const backend = typeof body.backend === "string" ? body.backend : undefined;
    const dir = typeof body.dir === "string" ? body.dir : "/";
    const names = Array.isArray(body.names)
      ? body.names.filter((n): n is string => typeof n === "string")
      : [];
    if (names.length === 0)
      return badRequest("names must be a non-empty array");
    const recursive = body.recursive === true;
    try {
      await service.remove({ backend, dir, names, recursive });
      return json({ ok: true });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : String(error));
    }
  }

  return json({ ok: false, error: "Method not allowed" }, 405);
}

import { PRODUCT_HTTP_PATH, json, readJson } from "../../http-helpers.ts";
import { quiescedWrite, type ThebeHttpContext } from "../../context.ts";

function badRequest(error: string): Response {
  return json({ ok: false, error }, 400);
}

function failure(error: unknown) {
  if (
    error instanceof Error &&
    "code" in error &&
    error.code === "file_changed"
  )
    return json({ ok: false, code: error.code, error: error.message }, 409);
  if (!(error instanceof Error) || "path" in error || "cause" in error)
    return badRequest(
      "File operation failed. Refresh the directory and check access."
    );
  return badRequest(error.message);
}

function validExpected(
  value: unknown
): value is { name: string; revision: string }[] {
  return (
    Array.isArray(value) &&
    value.every(
      (row) =>
        row &&
        typeof row.name === "string" &&
        typeof row.revision === "string" &&
        /^[a-f0-9]{64}$/.test(row.revision)
    )
  );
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
    if (
      [pageRaw, perPageRaw].some(
        (value) =>
          value !== null &&
          (!Number.isSafeInteger(Number(value)) || Number(value) < 1)
      )
    )
      return badRequest("Invalid file pagination");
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
      return failure(error);
    }
  }

  if (context.path === `${base}/read` && context.request.method === "GET") {
    const backend = context.url.searchParams.get("backend") ?? undefined;
    const path = context.url.searchParams.get("path") ?? "";
    if (!path.trim()) return badRequest("path query parameter is required");
    try {
      const revision = context.url.searchParams.get("revision") ?? undefined;
      const result = await service.readText({ backend, path, revision });
      return json({ ok: true, ...result }, 200, {
        "cache-control": "no-store",
      });
    } catch (error) {
      return failure(error);
    }
  }

  if (context.path === `${base}/download` && context.request.method === "GET") {
    const backend = context.url.searchParams.get("backend") ?? undefined;
    const path = context.url.searchParams.get("path") ?? "";
    if (!path.trim()) return badRequest("path query parameter is required");
    try {
      const revision = context.url.searchParams.get("revision") ?? undefined;
      const file = await service.readBinary({ backend, path, revision });
      const encodedName = encodeURIComponent(file.name).replace(
        /['()*]/g,
        (c) => "%" + c.charCodeAt(0).toString(16)
      );
      return new Response(new Uint8Array(file.bytes), {
        status: 200,
        headers: {
          "content-type": file.mimeType,
          "content-length": String(file.bytes.length),
          "content-disposition": `attachment; filename*=UTF-8''${encodedName}`,
          "x-content-type-options": "nosniff",
          "cache-control": "no-store",
          "content-security-policy": "sandbox; default-src 'none'",
        },
      });
    } catch (error) {
      return failure(error);
    }
  }

  if (context.path === `${base}/mkdir` && context.request.method === "POST") {
    const quiesced = quiescedWrite(context);
    if (quiesced) return quiesced;
    const body = await readJson(context.request);
    if (typeof body.path !== "string" || !body.path.trim()) {
      return badRequest("path is required");
    }
    const { backend } = body;
    if (backend !== undefined && typeof backend !== "string")
      return badRequest("Invalid backend");
    try {
      await service.mkdir({ backend, path: body.path });
      return json({ ok: true });
    } catch (error) {
      return failure(error);
    }
  }

  if (context.path === base && context.request.method === "DELETE") {
    const quiesced = quiescedWrite(context);
    if (quiesced) return quiesced;
    const body = await readJson(context.request);
    const {
      backend,
      dir = "/",
      names,
      recursive = false,
      expected,
      expectedModifiedAt,
    } = body;
    if (
      Object.keys(body).some(
        (key) =>
          ![
            "backend",
            "dir",
            "names",
            "recursive",
            "expected",
            "expectedModifiedAt",
          ].includes(key)
      ) ||
      (backend !== undefined && typeof backend !== "string") ||
      typeof dir !== "string" ||
      !dir.trim() ||
      typeof recursive !== "boolean" ||
      !Array.isArray(names) ||
      !names.length ||
      !names.every((name) => typeof name === "string") ||
      (expected !== undefined && !validExpected(expected)) ||
      (expectedModifiedAt !== undefined &&
        (typeof expectedModifiedAt !== "string" ||
          !Number.isFinite(Date.parse(expectedModifiedAt))))
    )
      return badRequest("Invalid file deletion request");
    try {
      await service.remove({
        backend,
        dir,
        names,
        recursive,
        expected,
        expectedModifiedAt,
      });
      return json({ ok: true, removed: names });
    } catch (error) {
      return failure(error);
    }
  }

  return json({ ok: false, error: "Method not allowed" }, 405);
}

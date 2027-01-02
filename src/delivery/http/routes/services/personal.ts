import type {
  ArrServiceKind,
  CloudSaverCloudType,
  CloudSaverShareFile,
} from "../../../../app/services/personal-service.ts";
import {
  resolvePersonalServices,
  type ResolvePersonalServicesOptions,
} from "../../../../app/services/personal-service.ts";
import {
  MediaryError,
  type MediaryAdapter,
} from "../../../../plugins/integrations/personal/mediary.ts";
import { redactToolOutput } from "../../../../agent/security/redaction.ts";
import { quiescedWrite, type ThebeHttpContext } from "../../context.ts";
import { json, PRODUCT_HTTP_PATH, readJson } from "../../http-helpers.ts";
import { invalidBody } from "../../protocol/parsing.ts";

export type PersonalRouteOptions = ResolvePersonalServicesOptions;

export async function handlePersonalRoutes(
  context: ThebeHttpContext,
  options: PersonalRouteOptions = {}
): Promise<Response | undefined> {
  const { path, request, parts } = context;
  if (!path.startsWith(PRODUCT_HTTP_PATH.personal)) {
    return undefined;
  }

  const {
    mediary,
    cloudsaver,
    autobangumi,
    qmediasync,
    quarkAutoSave,
    getArr,
  } = resolvePersonalServices(options);

  if (
    path === `${PRODUCT_HTTP_PATH.personal}/status` &&
    request.method === "GET"
  ) {
    return json({
      configured: {
        mediary: Boolean(mediary),
        cloudsaver: Boolean(cloudsaver),
        autobangumi: Boolean(autobangumi),
        qmediasync: Boolean(qmediasync),
        quarkAutoSave: Boolean(quarkAutoSave),
        radarr: Boolean(getArr("radarr")),
        sonarr: Boolean(getArr("sonarr")),
        seerr: Boolean(getArr("seerr")),
      },
    });
  }

  try {
    if (parts[2] === "mediary") {
      if (!mediary) return notConfigured("巡影");
      return await handleMediaryRoute(context, mediary);
    }

    // --- CloudSaver ---
    if (parts[2] === "cloudsaver") {
      if (!cloudsaver) return notConfigured("CloudSaver");
      if (
        parts.length === 4 &&
        parts[3] === "search" &&
        request.method === "GET"
      ) {
        const q = context.url.searchParams.get("q") ?? "";
        const lastMessageId =
          context.url.searchParams.get("lastMessageId") ?? undefined;
        return json(await cloudsaver.search(q, lastMessageId));
      }
      if (
        parts.length === 4 &&
        parts[3] === "douban" &&
        request.method === "GET"
      ) {
        const type = context.url.searchParams.get("type") ?? undefined;
        const category = context.url.searchParams.get("category") ?? undefined;
        const api = context.url.searchParams.get("api") ?? undefined;
        const rawLimit = Number(context.url.searchParams.get("limit"));
        const limit = Number.isFinite(rawLimit) ? rawLimit : undefined;
        const items = await cloudsaver.doubanHot({
          type,
          category,
          api,
          limit,
        });
        return json({ items });
      }
      if (
        parts.length === 4 &&
        parts[3] === "folders" &&
        request.method === "GET"
      ) {
        const cloudType = parseCloudType(
          context.url.searchParams.get("cloudType")
        );
        if (!cloudType) {
          return invalidBody("cloudType must be 115 or quark");
        }
        const parentCid = context.url.searchParams.get("parentCid") ?? "0";
        return json({
          folders: await cloudsaver.listFolders(cloudType, parentCid),
        });
      }
      if (
        parts.length === 4 &&
        parts[3] === "share-info" &&
        request.method === "POST"
      ) {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        const body = await readBody(request);
        if (!body.ok) return body.response;
        const cloudType = parseCloudType(body.value.cloudType);
        const shareCode =
          typeof body.value.shareCode === "string"
            ? body.value.shareCode.trim()
            : "";
        const receiveCode =
          typeof body.value.receiveCode === "string"
            ? body.value.receiveCode.trim()
            : "";
        if (!cloudType || !shareCode) {
          return invalidBody(
            "cloudType (115|quark) and shareCode are required"
          );
        }
        return json(
          await cloudsaver.shareInfo({ cloudType, shareCode, receiveCode })
        );
      }
      if (
        parts.length === 4 &&
        parts[3] === "save" &&
        request.method === "POST"
      ) {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        const body = await readBody(request);
        if (!body.ok) return body.response;
        const cloudType = parseCloudType(body.value.cloudType);
        const shareCode =
          typeof body.value.shareCode === "string"
            ? body.value.shareCode.trim()
            : "";
        const receiveCode =
          typeof body.value.receiveCode === "string"
            ? body.value.receiveCode.trim()
            : "";
        const folderId =
          typeof body.value.folderId === "string"
            ? body.value.folderId.trim()
            : "";
        const files = Array.isArray(body.value.files)
          ? (body.value.files as CloudSaverShareFile[])
          : [];
        if (!cloudType || !shareCode || !folderId || files.length === 0) {
          return invalidBody(
            "cloudType, shareCode, folderId, and files are required"
          );
        }
        return json(
          await cloudsaver.saveShare({
            cloudType,
            shareCode,
            receiveCode,
            folderId,
            files,
          })
        );
      }
    }

    // --- AutoBangumi ---
    if (parts[2] === "autobangumi") {
      if (!autobangumi) return notConfigured("AutoBangumi");
      if (
        parts.length === 4 &&
        parts[3] === "overview" &&
        request.method === "GET"
      ) {
        const [status, bangumi, feeds] = await Promise.all([
          autobangumi.status().catch(() => ({})),
          autobangumi.listBangumi(),
          autobangumi.listRss(),
        ]);
        return json({ status, bangumi, feeds });
      }
      if (
        parts.length === 4 &&
        parts[3] === "search" &&
        request.method === "GET"
      ) {
        const q = context.url.searchParams.get("q") ?? "";
        const site = context.url.searchParams.get("site") ?? "mikan";
        return json({ results: await autobangumi.searchBangumi(q, site) });
      }
      if (
        parts.length === 4 &&
        parts[3] === "rss" &&
        request.method === "POST"
      ) {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        const body = await readBody(request);
        if (!body.ok) return body.response;
        const url =
          typeof body.value.url === "string" ? body.value.url.trim() : "";
        if (!url) return invalidBody("url is required");
        return json(
          await autobangumi.addRss({
            url,
            name:
              typeof body.value.name === "string" ? body.value.name : undefined,
            parser:
              typeof body.value.parser === "string"
                ? body.value.parser
                : undefined,
          }),
          201
        );
      }
      if (
        parts.length === 6 &&
        parts[3] === "bangumi" &&
        parts[4] &&
        parts[5] === "toggle" &&
        request.method === "POST"
      ) {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        const id = Number(parts[4]);
        if (!Number.isInteger(id) || id <= 0) {
          return invalidBody("valid bangumi id is required");
        }
        const body = await readBody(request);
        if (!body.ok) return body.response;
        const archived = Boolean(body.value.archived);
        return json(await autobangumi.toggleBangumi(id, archived));
      }
      if (
        parts.length === 4 &&
        parts[3] === "refresh" &&
        request.method === "POST"
      ) {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        return json(await autobangumi.refreshAll());
      }
    }

    // --- QMediaSync ---
    if (parts[2] === "qmediasync") {
      if (!qmediasync) return notConfigured("QMediaSync");
      if (
        parts.length === 4 &&
        parts[3] === "overview" &&
        request.method === "GET"
      ) {
        const [accounts, paths, runs] = await Promise.all([
          qmediasync.listAccounts().catch(() => []),
          qmediasync.listSyncPaths(),
          qmediasync.recentRuns(15).catch(() => []),
        ]);
        return json({ accounts, paths, runs });
      }
      if (
        parts.length === 4 &&
        parts[3] === "sync" &&
        request.method === "POST"
      ) {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        const body = await readBody(request);
        if (!body.ok) return body.response;
        const pathId = Number(body.value.pathId);
        if (!Number.isInteger(pathId) || pathId <= 0) {
          return invalidBody("valid pathId is required");
        }
        return json({ ok: true, ...(await qmediasync.triggerSync(pathId)) });
      }
    }

    // --- Quark Auto Save ---
    if (parts[2] === "quark-autosave") {
      if (!quarkAutoSave) return notConfigured("Quark Auto Save");
      if (
        parts.length === 4 &&
        parts[3] === "tasks" &&
        request.method === "GET"
      ) {
        return json(await quarkAutoSave.listTasks());
      }
      if (
        parts.length === 4 &&
        parts[3] === "tasks" &&
        request.method === "POST"
      ) {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        const body = await readBody(request);
        if (!body.ok) return body.response;
        const taskname =
          typeof body.value.taskname === "string"
            ? body.value.taskname.trim()
            : "";
        const shareurl =
          typeof body.value.shareurl === "string"
            ? body.value.shareurl.trim()
            : "";
        const savepath =
          typeof body.value.savepath === "string"
            ? body.value.savepath.trim()
            : "";
        if (!taskname || !shareurl || !savepath) {
          return invalidBody("taskname, shareurl, and savepath are required");
        }
        return json(
          await quarkAutoSave.addTask({
            taskname,
            shareurl,
            savepath,
            ...(typeof body.value.pattern === "string"
              ? { pattern: body.value.pattern }
              : {}),
            ...(typeof body.value.replace === "string"
              ? { replace: body.value.replace }
              : {}),
          }),
          201
        );
      }
      if (
        parts.length === 4 &&
        parts[3] === "run" &&
        request.method === "POST"
      ) {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        return json(await quarkAutoSave.runTasks());
      }
    }

    // --- Arr / Seerr ---
    if (parts[2] === "arr") {
      const serviceParam = context.url.searchParams.get("service");
      if (
        parts.length === 4 &&
        parts[3] === "search" &&
        request.method === "GET"
      ) {
        const kind = parseArrKind(serviceParam);
        if (!kind) {
          return invalidBody("service must be radarr, sonarr, or seerr");
        }
        const adapter = getArr(kind);
        if (!adapter) return notConfigured(kind);
        const q = context.url.searchParams.get("q") ?? "";
        return json({ results: await adapter.search(q) });
      }
      if (
        parts.length === 4 &&
        parts[3] === "options" &&
        request.method === "GET"
      ) {
        const kind = parseArrKind(serviceParam);
        if (!kind || kind === "seerr") {
          return invalidBody("service must be radarr or sonarr");
        }
        const adapter = getArr(kind);
        if (!adapter) return notConfigured(kind);
        return json(await adapter.options());
      }
      if (
        parts.length === 4 &&
        parts[3] === "request" &&
        request.method === "POST"
      ) {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        const body = await readBody(request);
        if (!body.ok) return body.response;
        const kind = parseArrKind(body.value.service);
        if (!kind) {
          return invalidBody("service must be radarr, sonarr, or seerr");
        }
        const adapter = getArr(kind);
        if (!adapter) return notConfigured(kind);
        const mediaType = body.value.mediaType === "tv" ? "tv" : "movie";
        const item =
          body.value.item &&
          typeof body.value.item === "object" &&
          !Array.isArray(body.value.item)
            ? (body.value.item as Record<string, unknown>)
            : undefined;
        if (!item) return invalidBody("item object is required");
        const result = await adapter.submitRequest({
          mediaType,
          item,
          ...(typeof body.value.rootFolderPath === "string"
            ? { rootFolderPath: body.value.rootFolderPath }
            : {}),
          ...(typeof body.value.qualityProfileId === "number"
            ? { qualityProfileId: body.value.qualityProfileId }
            : {}),
        });
        return json({ ok: true, result }, 201);
      }
    }

    return undefined;
  } catch (error) {
    return json(
      {
        ok: false,
        error: redactToolOutput(
          error instanceof Error ? error.message : String(error)
        ),
      },
      502
    );
  }
}

async function readBody(
  request: Request
): Promise<
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; response: Response }
> {
  try {
    return { ok: true, value: await readJson(request) };
  } catch (error) {
    return {
      ok: false,
      response: invalidBody(
        error instanceof Error
          ? error.message
          : "Request body must be valid JSON"
      ),
    };
  }
}

function notConfigured(name: string): Response {
  return json(
    { ok: false, error: `${name} is not configured`, code: "unconfigured" },
    400
  );
}

function parseCloudType(value: unknown): CloudSaverCloudType | undefined {
  return value === "115" || value === "quark" ? value : undefined;
}

function parseArrKind(value: unknown): ArrServiceKind | undefined {
  return value === "radarr" || value === "sonarr" || value === "seerr"
    ? value
    : undefined;
}

async function handleMediaryRoute(
  context: ThebeHttpContext,
  mediary: MediaryAdapter
): Promise<Response> {
  const { request, parts } = context;
  const action = parts[3];
  try {
    if (request.method === "GET" && action === "search" && parts.length === 4) {
      const q = context.url.searchParams.get("q")?.trim() ?? "";
      if (!q || q.length > 200) return invalidBody("q is required");
      return json(await mediary.search(q));
    }
    if (
      request.method === "GET" &&
      action === "library" &&
      parts.length === 4
    ) {
      return json(await mediary.library());
    }
    if (request.method === "GET" && action === "poster" && parts.length === 6) {
      const image = await mediary.poster(parts[4]!, parts[5]!);
      return new Response(image.data, {
        headers: {
          "content-type": image.contentType,
          "cache-control": "private, max-age=604800",
          "x-content-type-options": "nosniff",
        },
      });
    }
    if (
      request.method === "POST" &&
      action === "acquire" &&
      parts.length === 4
    ) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const body = await readJson(request);
      const tmdbId = Number(body.tmdbId);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const season =
        body.season === undefined ? undefined : Number(body.season);
      if (
        !Number.isSafeInteger(tmdbId) ||
        tmdbId <= 0 ||
        !title ||
        title.length > 200 ||
        (body.type !== "movie" && body.type !== "tv") ||
        (season !== undefined && !(Number.isSafeInteger(season) && season > 0))
      ) {
        return invalidBody("tmdbId, type and title are required");
      }
      const result = await mediary.acquire({
        tmdbId,
        type: body.type,
        title,
        season,
      });
      return json({ ok: true, ...result });
    }
  } catch (error) {
    if (error instanceof MediaryError) {
      // A 401 here is the 巡影 credential, not the caller's Core session.
      return json(
        { ok: false, error: error.message },
        error.status === 401 ? 424 : error.status
      );
    }
    throw error;
  }
  return json({ ok: false, error: "not found" }, 404);
}

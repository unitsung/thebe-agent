import type {
  ArrServiceKind,
  CloudSaverCloudType,
  CloudSaverShareFile,
} from "../../../app/personal-service.ts";
import {
  resolvePersonalServices,
  type ResolvePersonalServicesOptions,
} from "../../../app/personal-service.ts";
import { quiescedWrite, type ThebeHttpContext } from "../context.ts";
import { json, PRODUCT_HTTP_PATH, readJson } from "../http-helpers.ts";
import { invalidBody } from "../parsing/parsing.ts";

export type PersonalRouteOptions = ResolvePersonalServicesOptions;

export async function handlePersonalRoutes(
  context: ThebeHttpContext,
  options: PersonalRouteOptions = {}
): Promise<Response | undefined> {
  const { path, request, parts } = context;
  if (!path.startsWith(PRODUCT_HTTP_PATH.personal)) {
    return undefined;
  }

  const { cloudsaver, autobangumi, qmediasync, quarkAutoSave, getArr } =
    resolvePersonalServices(options);

  if (
    path === `${PRODUCT_HTTP_PATH.personal}/status` &&
    request.method === "GET"
  ) {
    return json({
      configured: {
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
    // --- CloudSaver ---
    if (parts[2] === "cloudsaver") {
      if (!cloudsaver) return notConfigured("CloudSaver");
      if (parts[3] === "search" && request.method === "GET") {
        const q = context.url.searchParams.get("q") ?? "";
        const lastMessageId =
          context.url.searchParams.get("lastMessageId") ?? undefined;
        return json(await cloudsaver.search(q, lastMessageId));
      }
      if (parts[3] === "douban" && request.method === "GET") {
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
      if (parts[3] === "folders" && request.method === "GET") {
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
      if (parts[3] === "share-info" && request.method === "POST") {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        const body = await readJson(request);
        const cloudType = parseCloudType(body.cloudType);
        const shareCode =
          typeof body.shareCode === "string" ? body.shareCode.trim() : "";
        const receiveCode =
          typeof body.receiveCode === "string" ? body.receiveCode.trim() : "";
        if (!cloudType || !shareCode) {
          return invalidBody(
            "cloudType (115|quark) and shareCode are required"
          );
        }
        return json(
          await cloudsaver.shareInfo({ cloudType, shareCode, receiveCode })
        );
      }
      if (parts[3] === "save" && request.method === "POST") {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        const body = await readJson(request);
        const cloudType = parseCloudType(body.cloudType);
        const shareCode =
          typeof body.shareCode === "string" ? body.shareCode.trim() : "";
        const receiveCode =
          typeof body.receiveCode === "string" ? body.receiveCode.trim() : "";
        const folderId =
          typeof body.folderId === "string" ? body.folderId.trim() : "";
        const files = Array.isArray(body.files)
          ? (body.files as CloudSaverShareFile[])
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
      if (parts[3] === "overview" && request.method === "GET") {
        const [status, bangumi, feeds] = await Promise.all([
          autobangumi.status().catch(() => ({})),
          autobangumi.listBangumi(),
          autobangumi.listRss(),
        ]);
        return json({ status, bangumi, feeds });
      }
      if (parts[3] === "search" && request.method === "GET") {
        const q = context.url.searchParams.get("q") ?? "";
        const site = context.url.searchParams.get("site") ?? "mikan";
        return json({ results: await autobangumi.searchBangumi(q, site) });
      }
      if (parts[3] === "rss" && request.method === "POST") {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        const body = await readJson(request);
        const url = typeof body.url === "string" ? body.url.trim() : "";
        if (!url) return invalidBody("url is required");
        return json(
          await autobangumi.addRss({
            url,
            name: typeof body.name === "string" ? body.name : undefined,
            parser: typeof body.parser === "string" ? body.parser : undefined,
          }),
          201
        );
      }
      if (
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
        const body = await readJson(request);
        const archived = Boolean(body.archived);
        return json(await autobangumi.toggleBangumi(id, archived));
      }
      if (parts[3] === "refresh" && request.method === "POST") {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        return json(await autobangumi.refreshAll());
      }
    }

    // --- QMediaSync ---
    if (parts[2] === "qmediasync") {
      if (!qmediasync) return notConfigured("QMediaSync");
      if (parts[3] === "overview" && request.method === "GET") {
        const [accounts, paths, runs] = await Promise.all([
          qmediasync.listAccounts().catch(() => []),
          qmediasync.listSyncPaths(),
          qmediasync.recentRuns(15).catch(() => []),
        ]);
        return json({ accounts, paths, runs });
      }
      if (parts[3] === "sync" && request.method === "POST") {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        const body = await readJson(request);
        const pathId = Number(body.pathId);
        if (!Number.isInteger(pathId) || pathId <= 0) {
          return invalidBody("valid pathId is required");
        }
        return json({ ok: true, ...(await qmediasync.triggerSync(pathId)) });
      }
    }

    // --- Quark Auto Save ---
    if (parts[2] === "quark-autosave") {
      if (!quarkAutoSave) return notConfigured("Quark Auto Save");
      if (parts[3] === "tasks" && request.method === "GET") {
        return json(await quarkAutoSave.listTasks());
      }
      if (parts[3] === "tasks" && request.method === "POST") {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        const body = await readJson(request);
        const taskname =
          typeof body.taskname === "string" ? body.taskname.trim() : "";
        const shareurl =
          typeof body.shareurl === "string" ? body.shareurl.trim() : "";
        const savepath =
          typeof body.savepath === "string" ? body.savepath.trim() : "";
        if (!taskname || !shareurl || !savepath) {
          return invalidBody("taskname, shareurl, and savepath are required");
        }
        return json(
          await quarkAutoSave.addTask({
            taskname,
            shareurl,
            savepath,
            ...(typeof body.pattern === "string"
              ? { pattern: body.pattern }
              : {}),
            ...(typeof body.replace === "string"
              ? { replace: body.replace }
              : {}),
          }),
          201
        );
      }
      if (parts[3] === "run" && request.method === "POST") {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        return json(await quarkAutoSave.runTasks());
      }
    }

    // --- Arr / Seerr ---
    if (parts[2] === "arr") {
      const serviceParam = context.url.searchParams.get("service");
      if (parts[3] === "search" && request.method === "GET") {
        const kind = parseArrKind(serviceParam);
        if (!kind) {
          return invalidBody("service must be radarr, sonarr, or seerr");
        }
        const adapter = getArr(kind);
        if (!adapter) return notConfigured(kind);
        const q = context.url.searchParams.get("q") ?? "";
        return json({ results: await adapter.search(q) });
      }
      if (parts[3] === "options" && request.method === "GET") {
        const kind = parseArrKind(serviceParam);
        if (!kind || kind === "seerr") {
          return invalidBody("service must be radarr or sonarr");
        }
        const adapter = getArr(kind);
        if (!adapter) return notConfigured(kind);
        return json(await adapter.options());
      }
      if (parts[3] === "request" && request.method === "POST") {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        const body = await readJson(request);
        const kind = parseArrKind(body.service);
        if (!kind) {
          return invalidBody("service must be radarr, sonarr, or seerr");
        }
        const adapter = getArr(kind);
        if (!adapter) return notConfigured(kind);
        const mediaType = body.mediaType === "tv" ? "tv" : "movie";
        const item =
          body.item &&
          typeof body.item === "object" &&
          !Array.isArray(body.item)
            ? (body.item as Record<string, unknown>)
            : undefined;
        if (!item) return invalidBody("item object is required");
        const result = await adapter.submitRequest({
          mediaType,
          item,
          ...(typeof body.rootFolderPath === "string"
            ? { rootFolderPath: body.rootFolderPath }
            : {}),
          ...(typeof body.qualityProfileId === "number"
            ? { qualityProfileId: body.qualityProfileId }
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
        error: error instanceof Error ? error.message : String(error),
      },
      502
    );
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

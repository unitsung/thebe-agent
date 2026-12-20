import { containerInspectionSummary } from "../../../../agent/capabilities/inspections/containers.ts";
import { PRODUCT_HTTP_PATH, json, readJson } from "../../http-helpers.ts";
import { quiescedWrite, type ThebeHttpContext } from "../../context.ts";

function badRequest(error: string): Response {
  return json({ ok: false, error }, 400);
}

export async function handleHomelabRoutes(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  const base = PRODUCT_HTTP_PATH.homelab;
  if (context.path !== base && !context.path.startsWith(`${base}/`)) {
    return undefined;
  }
  const service = context.homelab;
  if (!service) {
    return json({ ok: false, error: "homelab service unavailable" }, 503);
  }

  if (
    context.path === `${base}/inspection` &&
    context.request.method === "GET"
  ) {
    const scope = context.url.searchParams.get("scope");
    if (
      scope !== "dns" &&
      scope !== "beszel" &&
      scope !== "proxmox" &&
      scope !== "media" &&
      scope !== "disks"
    )
      return badRequest("Unsupported inspection scope");
    return json({ checks: await service.inspectServices(scope) });
  }

  if (context.path === `${base}/overview` && context.request.method === "GET") {
    return json({ ok: true, ...(await service.overview()) });
  }

  if (
    context.path === `${base}/containers` &&
    context.request.method === "GET"
  ) {
    try {
      if (context.url.searchParams.get("view") === "inspection") {
        const rows = await service.inspectContainers();
        if (context.url.searchParams.get("format") === "summary") {
          return json({
            ok: true,
            inspection: true,
            summary: containerInspectionSummary(rows),
          });
        }
        return json({
          ok: true,
          inspection: true,
          containers: rows.map(({ name, state, health }) => ({
            name,
            state,
            health,
          })),
        });
      }
      return json({ ok: true, ...(await service.listContainers()) });
    } catch (error) {
      if (context.url.searchParams.get("view") === "inspection") {
        return json(
          { ok: false, error: "Container inspection unavailable" },
          502
        );
      }
      return badRequest(error instanceof Error ? error.message : String(error));
    }
  }

  if (
    context.path === `${base}/containers/prune-images` &&
    context.request.method === "POST"
  ) {
    const quiesced = quiescedWrite(context);
    if (quiesced) return quiesced;
    const body = await readJson(context.request);
    try {
      const result = await service.pruneImages(body.danglingOnly !== false);
      return json({ ok: true, ...result });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : String(error));
    }
  }

  const parts = context.parts;
  if (
    parts.length === 5 &&
    parts[0] === "v1" &&
    parts[1] === "homelab" &&
    parts[2] === "containers"
  ) {
    const containerId = decodeURIComponent(parts[3]!);
    if (parts[4] === "stats" && context.request.method === "GET") {
      try {
        return json({
          ok: true,
          stats: await service.containerStats(containerId),
        });
      } catch (error) {
        return badRequest(
          error instanceof Error ? error.message : String(error)
        );
      }
    }
    if (parts[4] === "logs" && context.request.method === "GET") {
      const tail = Number(context.url.searchParams.get("tail") ?? "100");
      try {
        const logs = await service.containerLogs(
          containerId,
          Number.isFinite(tail) ? tail : 100
        );
        return json({ ok: true, logs });
      } catch (error) {
        return badRequest(
          error instanceof Error ? error.message : String(error)
        );
      }
    }
    if (parts[4] === "action" && context.request.method === "POST") {
      const quiesced = quiescedWrite(context);
      if (quiesced) return quiesced;
      const body = await readJson(context.request);
      const action = body.action;
      if (action !== "start" && action !== "stop" && action !== "restart") {
        return badRequest("action must be start, stop, or restart");
      }
      try {
        await service.containerAction(containerId, action);
        return json({ ok: true, id: containerId, action });
      } catch (error) {
        return badRequest(
          error instanceof Error ? error.message : String(error)
        );
      }
    }
  }

  if (
    parts.length === 6 &&
    parts[0] === "v1" &&
    parts[1] === "homelab" &&
    parts[2] === "portainer" &&
    parts[3] === "stacks" &&
    parts[5] === "action" &&
    context.request.method === "POST"
  ) {
    const quiesced = quiescedWrite(context);
    if (quiesced) return quiesced;
    const idOrName = decodeURIComponent(parts[4]!);
    const body = await readJson(context.request);
    const action =
      body.action === "stop"
        ? "stop"
        : body.action === "start"
          ? "start"
          : null;
    if (!action) return badRequest("action must be start or stop");
    try {
      return json(await service.portainerStackAction(idOrName, action));
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : String(error));
    }
  }

  if (
    parts.length === 5 &&
    parts[0] === "v1" &&
    parts[1] === "homelab" &&
    parts[2] === "dns" &&
    parts[4] === "pause" &&
    context.request.method === "POST"
  ) {
    const quiesced = quiescedWrite(context);
    if (quiesced) return quiesced;
    const svc =
      parts[3] === "adguard"
        ? "adguard"
        : parts[3] === "pihole"
          ? "pihole"
          : null;
    if (!svc) return badRequest("service must be pihole or adguard");
    const body = await readJson(context.request);
    const durationSeconds = Number(body.durationSeconds ?? 300);
    if (!Number.isFinite(durationSeconds) || durationSeconds < 10) {
      return badRequest("durationSeconds must be at least 10");
    }
    try {
      return json({
        ok: true,
        status: await service.pauseDns(svc, durationSeconds),
      });
    } catch (error) {
      return badRequest(error instanceof Error ? error.message : String(error));
    }
  }

  return json({ ok: false, error: "Method not allowed" }, 405);
}

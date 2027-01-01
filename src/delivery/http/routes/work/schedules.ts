import type { ScheduleInput } from "../../../../agent/orchestration/schedules/types.ts";
import { repairTarget } from "../../../../agent/orchestration/schedules/incident-schema.ts";
import { inspectionIncidents } from "../../../../agent/orchestration/schedules/incident-history.ts";
import {
  agentUnavailable,
  quiescedWrite,
  type ThebeHttpContext,
} from "../../context.ts";
import { json, readJson } from "../../http-helpers.ts";
import {
  agentError,
  decodeSegment,
  invalidBody,
} from "../../protocol/parsing.ts";

export async function handleScheduleRoutes(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  const { parts, request, agent } = context;
  if (parts[0] !== "v1" || parts[1] !== "schedules") return undefined;
  if (!agent) return agentUnavailable();
  try {
    if (request.method === "GET" && parts.length === 2) {
      const kind = context.url.searchParams.get("kind");
      if (kind !== null && kind !== "recipe")
        return invalidBody("Unknown schedule kind");
      // Older clients decode a required goal string on every schedule.
      return json({
        schedules: (await agent.listSchedules()).filter(
          (row) => row.kind === (kind ?? undefined)
        ),
      });
    }
    const rawId = parts[2];
    const incidents = parts.length === 4 && parts[3] === "incidents";
    if (
      request.method === "GET" &&
      (parts.length === 3 || incidents) &&
      rawId
    ) {
      const decodedId = decodeSegment(rawId, "schedule id");
      if (!decodedId.ok) return decodedId.response;
      if (!decodedId.value) return undefined;
      const schedule = await agent.getSchedule(decodedId.value);
      if (!incidents) return json(schedule);
      if (schedule.kind !== "recipe")
        return json({ ok: false, error: "Inspection schedule not found" }, 404);
      return json(
        inspectionIncidents(
          schedule,
          await agent.listTickets(),
          await agent.listActivity()
        )
      );
    }
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    if (request.method === "POST" && parts.length === 2) {
      const { requestId, ...input } = await readJson(request);
      if (requestId !== undefined && typeof requestId !== "string")
        return invalidBody("Invalid schedule request ID");
      return json(
        await agent.createSchedule(input as ScheduleInput, requestId),
        201
      );
    }
    if (!rawId) return undefined;
    if (
      request.method === "POST" &&
      parts.length === 6 &&
      parts[3] === "incidents" &&
      (parts[5] === "request-restart" || parts[5] === "request-start")
    ) {
      const decoded = decodeSegment(rawId, "schedule id");
      if (!decoded.ok) return decoded.response;
      const ticketId = parts[4];
      if (!decoded.value || !ticketId || !/^[a-f0-9]{32}$/.test(ticketId))
        return invalidBody("Expected an inspection ticket ID");
      const raw = (await request.text()).trim();
      let target;
      try {
        target = repairTarget.safeParse(JSON.parse(raw || "{}"));
      } catch {
        return invalidBody("Expected a JSON object");
      }
      if (!target.success)
        return invalidBody("Expected an optional resource fingerprint");
      return json(
        await agent.requestInspectionRestart(
          decoded.value,
          ticketId,
          target.data.resource,
          parts[5] === "request-start"
        )
      );
    }
    const isScheduleAction =
      parts.length === 3 ||
      (request.method === "POST" && parts.length === 4 && parts[3] === "run");
    if (!isScheduleAction) return undefined;
    const decodedId = decodeSegment(rawId, "schedule id");
    if (!decodedId.ok) return decodedId.response;
    const id = decodedId.value;
    if (!id) return undefined;
    if (request.method === "PUT" && parts.length === 3)
      return json(
        await agent.updateSchedule(
          id,
          (await readJson(request)) as ScheduleInput
        )
      );
    if (request.method === "PATCH" && parts.length === 3) {
      const body = await readJson(request);
      if (typeof body.enabled !== "boolean")
        return invalidBody("enabled must be a boolean");
      return json(await agent.setScheduleEnabled(id, body.enabled));
    }
    if (request.method === "DELETE" && parts.length === 3) {
      await agent.deleteSchedule(id);
      return json({ ok: true });
    }
    if (request.method === "POST" && parts.length === 4 && parts[3] === "run") {
      const raw = (await request.text()).trim();
      let data;
      try {
        data = JSON.parse(raw || "{}") as Record<string, unknown>;
      } catch {
        return invalidBody("Expected a JSON object");
      }
      if (
        !data ||
        typeof data !== "object" ||
        Array.isArray(data) ||
        Object.keys(data).some(
          (key) => key !== "requestId" && key !== "expectedUpdatedAt"
        ) ||
        (data.requestId !== undefined && typeof data.requestId !== "string") ||
        (data.expectedUpdatedAt !== undefined &&
          typeof data.expectedUpdatedAt !== "string")
      )
        return invalidBody("Invalid schedule run");
      return json(
        await agent.runSchedule(id, data.requestId, data.expectedUpdatedAt)
      );
    }
    return undefined;
  } catch (error) {
    return agentError(error);
  }
}

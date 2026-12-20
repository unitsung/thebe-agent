import type { ScheduleInput } from "../../../../agent/orchestration/schedules/types.ts";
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
    if (request.method === "GET" && parts.length === 3 && rawId) {
      const decodedId = decodeSegment(rawId, "schedule id");
      if (!decodedId.ok) return decodedId.response;
      if (!decodedId.value) return undefined;
      return json(await agent.getSchedule(decodedId.value));
    }
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    if (request.method === "POST" && parts.length === 2)
      return json(
        await agent.createSchedule((await readJson(request)) as ScheduleInput),
        201
      );
    if (!rawId) return undefined;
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
    if (request.method === "POST" && parts.length === 4 && parts[3] === "run")
      return json(await agent.runSchedule(id));
    return undefined;
  } catch (error) {
    return agentError(error);
  }
}

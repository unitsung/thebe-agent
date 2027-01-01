import { parseMemoryOperations } from "../../../../agent/tools/memory-tool.ts";
import { MEMORY_CONFLICT } from "../../../../agent/conversation/memory/entries.ts";
import {
  agentUnavailable,
  quiescedWrite,
  type ThebeHttpContext,
} from "../../context.ts";
import { json, readJson } from "../../http-helpers.ts";
import { agentError, invalidBody, notFound } from "../../protocol/parsing.ts";
import { PRODUCT_HTTP_PATH } from "../../http-helpers.ts";

/** Thebe Memory for its owner: read it, and edit it without the approval the model's tool needs. */
export async function handleMemoryRoutes(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  const isRead = context.path === PRODUCT_HTTP_PATH.memory;
  const isEdit = context.path === `${PRODUCT_HTTP_PATH.memory}/operations`;
  if (!isRead && !isEdit) return undefined;
  if (!context.agent) return agentUnavailable();
  const { request, agent } = context;
  try {
    if (isRead) {
      return request.method === "GET" ? json(agent.getMemory()) : undefined;
    }
    if (request.method !== "POST") return undefined;
    const blocked = quiescedWrite(context);
    if (blocked) return blocked;
    if (!agent.getMemory().enabled)
      return notFound("memory is not enabled on this Core");
    const body = await readJson(request);
    const { ifRevision } = body;
    if (
      ifRevision !== undefined &&
      (typeof ifRevision !== "string" || !/^[0-9a-f]{64}$/.test(ifRevision))
    )
      return invalidBody("Invalid memory revision");
    const parsed = parseMemoryOperations(body);
    if (typeof parsed === "string") return invalidBody(parsed);
    const result = await agent.editMemory(
      parsed.target,
      ifRevision
        ? parsed.operations.map((op) => ({ ...op, ifRevision }))
        : parsed.operations
    );
    if (!result.ok && result.error === MEMORY_CONFLICT)
      return json(
        { ok: false, code: "memory_conflict", error: MEMORY_CONFLICT },
        409
      );
    if (!result.ok)
      return invalidBody(result.error ?? "the memory edit was refused");
    return json({ ok: true, memory: result.memory });
  } catch (error) {
    return agentError(error);
  }
}

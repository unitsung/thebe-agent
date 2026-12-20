import {
  agentUnavailable,
  quiescedWrite,
  type ThebeHttpContext,
} from "../../context.ts";
import { json, readJson } from "../../http-helpers.ts";
import { agentError } from "../../protocol/parsing.ts";

export async function handleWritePlans(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  const { parts, agent, request, caller } = context;
  if (parts[0] !== "v1" || parts[1] !== "write-plans") return;
  if (!caller)
    return json(
      { ok: false, code: "unauthorized", error: "Operator token required" },
      401
    );
  if (caller.scopes)
    return json(
      { ok: false, code: "token_scope", error: "Operator scope required" },
      403
    );
  if (!agent) return agentUnavailable();
  const headers = { "cache-control": "no-store" };
  try {
    if (request.method === "GET" && parts.length === 2)
      return json({ plans: agent.writePlans.list(caller) }, 200, headers);
    const id = parts[2];
    if (!id) return;
    if (request.method === "GET" && parts.length === 3)
      return json(agent.writePlans.read(id, caller), 200, headers);
    if (request.method === "POST" && parts.length === 4) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      if (parts[3] === "preview")
        return json(
          await agent.writePlans.preview(id, await readJson(request), caller),
          200,
          headers
        );
      if (parts[3] === "resolve")
        return json(
          await agent.writePlans.resolve(id, await readJson(request), caller),
          200,
          headers
        );
    }
  } catch (error) {
    return agentError(error);
  }
}

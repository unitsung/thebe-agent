import {
  agentUnavailable,
  quiescedWrite,
  type ThebeHttpContext,
} from "../../context.ts";
import {
  acceptsListingCards,
  json,
  promptListings,
  readJson,
} from "../../http-helpers.ts";
import { agentError, promptBodyError } from "../../protocol/parsing.ts";
import { readPromptBody } from "../../protocol/parsing.ts";
import { PRODUCT_HTTP_PATH, PRODUCT_HTTP_SEGMENT } from "../../http-helpers.ts";

export async function handleMainSessionRoutes(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  const base = PRODUCT_HTTP_PATH.mainSession;
  if (context.path !== base && !context.path.startsWith(`${base}/`)) {
    return undefined;
  }
  if (!context.agent) return agentUnavailable();
  const { request, agent } = context;

  try {
    if (context.path === `${base}/model`) {
      if (request.method === "GET")
        return json({ model: (await agent.getMainSessionModel()) ?? null });
      if (request.method !== "PUT") return methodNotAllowed();
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const { providerId, modelId } = await readJson(request);
      if (
        typeof providerId !== "string" ||
        !providerId.trim() ||
        typeof modelId !== "string" ||
        !modelId.trim()
      )
        return json({ error: "providerId and modelId required" }, 400);
      const model = { providerId: providerId.trim(), modelId: modelId.trim() };
      await agent.setMainSessionModel(model);
      return json({ model });
    }
    if (context.path === base) {
      if (request.method === "GET") {
        const session = await agent.getMainSession();
        return json({
          id: agent.mainSessionId,
          initialized: Boolean(session),
          ...(session ? { session } : {}),
        }, 200, { "X-Thebe-Chat-Threads": "1", "Cache-Control": "no-store" });
      }
      return methodNotAllowed();
    }
    if (
      context.path === `${base}/${PRODUCT_HTTP_SEGMENT.messages}` &&
      request.method === "GET"
    ) {
      const session = await agent.getMainSession();
      const transcript = session
        ? await agent.loadMessages(agent.mainSessionId)
        : [];
      const query = context.url.searchParams.get("q")?.trim().toLowerCase();
      const before = context.url.searchParams.get("before");
      const visible = transcript.filter(
        (m) =>
          (m.role === "user" || m.role === "assistant") &&
          m.text.trim() &&
          (!query || m.text.toLowerCase().includes(query))
      );
      const end =
        before === null
          ? visible.length
          : visible.findIndex((m) => m.id === before);
      if (end < 0)
        return json({ error: "History changed. Refresh and try again." }, 409);
      const messages = visible
        .slice(Math.max(0, end - 50), end)
        .map(({ id, role, text }) => ({ id, role, text }));
      return json(
        { messages, ...(end > 50 ? { before: messages[0]?.id } : {}) },
        200,
        { "cache-control": "no-store" }
      );
    }
    if (
      context.path === `${base}/${PRODUCT_HTTP_SEGMENT.messages}` &&
      request.method === "POST"
    ) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const parsed = await readPromptBody(request, {
        runtimeSelection: true,
        allowContext: true,
      });
      if (!parsed.ok) return promptBodyError(parsed);
      const conversationId = new URL(request.url).searchParams.get("conversation");
      if (conversationId !== null && !/^thebe-chat-[a-f0-9]{32}$/.test(conversationId))
        return json({ error: "Invalid conversation" },400);
      const result = await agent.askMainSession(
        { text: parsed.text, files: parsed.files },
        {
          ...(conversationId ? {conversationId} : {}),
          mode: parsed.mode,
          listingCards: acceptsListingCards(request),
          context: parsed.context,
          model: parsed.model,
          thinking: parsed.thinking,
        }
      );
      return json({
        text: result.text,
        tools: result.tools,
        thebeSessionId: result.thebeSessionId,
        ...promptListings(agent, result),
      });
    }
    if (
      context.path === `${base}/${PRODUCT_HTTP_SEGMENT.interrupt}` &&
      request.method === "POST"
    ) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      if (!(await agent.getMainSession())) {
        return json(
          {
            ok: false,
            error: "main Session is not initialized",
            code: "not_found",
          },
          404
        );
      }
      await agent.interrupt(agent.mainSessionId);
      return json({ ok: true });
    }
    if (
      context.path === `${base}/${PRODUCT_HTTP_SEGMENT.messages}` ||
      context.path === `${base}/${PRODUCT_HTTP_SEGMENT.interrupt}`
    ) {
      return methodNotAllowed();
    }
    return undefined;
  } catch (error) {
    return agentError(error);
  }
}

function methodNotAllowed(): Response {
  return json(
    { ok: false, error: "method not allowed", code: "method_not_allowed" },
    405
  );
}

import {
  agentUnavailable,
  quiescedWrite,
  type ThebeHttpContext,
} from "../../context.ts";
import {
  acceptsListingCards,
  json,
  promptListings,
} from "../../http-helpers.ts";
import { agentError, promptBodyError } from "../../protocol/parsing.ts";
import { readPromptBody } from "../../protocol/parsing.ts";
import { sessionLogStream } from "../../protocol/sse.ts";

/** POST /v1/messages — prompt body compatibility for older clients. */
export async function handleCompatibility(
  context: ThebeHttpContext
): Promise<Response> {
  const { request, agent } = context;
  if (!agent) {
    return agentUnavailable();
  }
  const blocked = quiescedWrite(context);
  if (blocked) return blocked;
  try {
    const parsed = await readPromptBody(request);
    if (!parsed.ok) {
      return promptBodyError(parsed);
    }
    let sessionId = parsed.sessionId;
    if (!sessionId) {
      sessionId = (await agent.createSession()).thebeSessionId;
    }
    const wantsStream =
      parsed.stream === true ||
      (request.headers.get("accept") ?? "").includes("text/event-stream");
    if (wantsStream) {
      if ((parsed.mode ?? "prompt") === "prompt" && agent.isBusy(sessionId)) {
        return json(
          {
            ok: false,
            error: "session is streaming; use steer or followUp",
            code: "session_running",
          },
          409
        );
      }
      const after = agent.events(sessionId).length;
      const stream = sessionLogStream(agent, sessionId, request, after, {
        closeOnTerminal: true,
      });
      void agent
        .prompt(
          { text: parsed.text, files: parsed.files },
          {
            thebeSessionId: sessionId,
            mode: parsed.mode,
            listingCards: acceptsListingCards(request),
            writePlanOwner: context.caller ?? null,
          }
        )
        .catch((error) => {
          const message =
            error instanceof Error ? error.message : String(error);
          agent.emitLog(sessionId, { type: "error", message });
          agent.emitLog(sessionId, { type: "session_end", text: "" });
        });
      return stream;
    }
    const result = await agent.prompt(
      { text: parsed.text, files: parsed.files },
      {
        thebeSessionId: sessionId,
        mode: parsed.mode,
        nonInteractive: true,
        listingCards: acceptsListingCards(request),
        writePlanOwner: context.caller ?? null,
      }
    );
    return json({
      ok: true,
      text: result.text,
      tools: result.tools,
      thebeSessionId: result.thebeSessionId,
      ...promptListings(agent, result),
    });
  } catch (error) {
    return agentError(error);
  }
}

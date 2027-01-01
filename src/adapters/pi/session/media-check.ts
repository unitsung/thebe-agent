import type {
  ExtensionAPI,
  ExtensionToolContext,
} from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import {
  checkMedia,
  episodeLookupFailure,
  mediaCheckParameters,
  mediaReads,
} from "../../../agent/orchestration/media-check.ts";
import { redactStructured } from "../../../agent/security/redaction.ts";
import { fenceToolOutput } from "../../../agent/security/session-policies.ts";
import { episodeReceipts } from "./episode-receipt.ts";
import { episodeReceiptTarget } from "./episode-title.ts";
import type { RuntimeMediaJournal } from "../../../agent/runtime/interface.ts";
import { submittedMediaRead } from "../../../agent/orchestration/media-progress.ts";

const mcpReply = z.object({
  structuredContent: z.unknown().optional(),
  isError: z.boolean().optional(),
});

function openStrmText(payload: unknown): unknown {
  const raw = z
    .object({
      content: z.tuple([
        z.object({
          type: z.literal("text"),
          text: z.string().max(65536),
        }),
      ]),
    })
    .parse(payload);
  return JSON.parse(raw.content[0].text);
}

const verifiedMovie = z.object({
  status: z.enum(["movie_found", "movie_indexed"]),
  results: z.object({
    movie: z.object({ stream: z.enum(["video_header_only", "unconfirmed"]) }),
    libraryCard: z
      .object({
        provider: z.literal("emby"),
        kind: z.literal("movie"),
        item_id: z.string().regex(/^[\w.:-]{1,256}$/),
        title: z
          .string()
          .max(128)
          .regex(/^[^\p{Cc}`/\\]+$/u),
        year: z.int().nonnegative().nullish(),
      })
      .strict(),
  }),
});

const movieChoices = z.object({
  status: z.literal("review_existing"),
  results: z.object({
    candidateCards: z
      .array(verifiedMovie.shape.results.shape.libraryCard)
      .min(2)
      .max(5),
  }),
});

function requestedMovie(prompt: string) {
  const direct =
    /^(?:请\s*)?(?:(?:帮我|给我)?播放(?:电影)?|(?:please\s+)?play\s+(?:movie\s+)?)\s*(?:《([^《》]+)》|([^《》，。！？?\n]+))[。！!]?$/iu.exec(
      prompt.trim()
    );
  if (direct) return (direct[1] ?? direct[2])?.trim();
  const title = /^[^《》]*《([^《》]+)》[^《》]*$/u.exec(prompt)?.[1]?.trim();
  if (
    !title ||
    !/(?:发我|给我|发给我|提供|返回|生成)[^。！？\n]{0,64}播放卡片/u.test(
      prompt
    ) ||
    /(?:不要|不用|别|无需|不必|禁止|不想|勿|不发|不需要)[^，。！？\n]*卡片/u.test(
      prompt
    )
  )
    return;
  return title;
}

function preserveMovieCard(pi: Pick<ExtensionAPI, "on">) {
  // Only a nested tool result can supply the card. Script output and model
  // prose can contain arbitrary JSON, including a fabricated success.
  let requested: string | undefined;
  let verified: { parent: string; cards: string[] } | undefined;
  pi.on("before_agent_start", (event) => {
    requested =
      event.messageType === "user" ? requestedMovie(event.prompt) : undefined;
    verified = undefined;
  });
  pi.on("tool_result", (event) => {
    if (!requested) return;
    if (
      event.toolName === "codemode" &&
      event.isError &&
      event.toolCallId === verified?.parent
    )
      verified = undefined;
    if (event.toolName !== "media_check") return;
    verified = undefined;
    if (
      event.isError ||
      !event.parentToolCallId ||
      event.input.query !== requested ||
      (event.input.intent !== "library" && event.input.intent !== "receipt") ||
      event.input.type !== "movie"
    )
      return;
    const result = verifiedMovie.safeParse(event.structuredContent);
    if (
      result.success &&
      result.data.results.libraryCard.title.toLowerCase() ===
        requested.toLowerCase() &&
      (result.data.status === "movie_found" || event.input.intent === "library")
    )
      verified = {
        parent: event.parentToolCallId,
        cards: [JSON.stringify(result.data.results.libraryCard)],
      };
    else if (event.input.intent === "library") {
      const choices = movieChoices.safeParse(event.structuredContent);
      if (choices.success)
        verified = {
          parent: event.parentToolCallId,
          cards: choices.data.results.candidateCards.map((card) =>
            JSON.stringify(card)
          ),
        };
    }
  });
  pi.on("message_end", ({ message }) => {
    if (
      !verified ||
      message.role !== "assistant" ||
      message.stopReason !== "stop"
    )
      return;
    const { cards } = verified;
    verified = undefined;
    const fence = cards
      .map((card) => "\n\n```thebe:library\n" + card + "\n```")
      .join("");
    const text = message.content
      .filter((p) => p.type === "text")
      .map((p) => p.text)
      .join("");
    if (text.includes("thebe:library")) {
      // Canonicalize a single model-written card against this exact tool
      // result, including an interrupted closing fence. Keep choices intact.
      if (cards.length !== 1 || text.split("thebe:library").length !== 2)
        return;
      const canonical = text.replace(
        /^```thebe:library[ \t]*\r?\n[\s\S]*?(?:\r?\n```[ \t]*(?=\r?\n|$)|(?![\s\S]))/m,
        () => fence.trim()
      );
      if (canonical === text) return;
      return {
        message: {
          ...message,
          content: [
            ...message.content.filter((p) => p.type !== "text"),
            { type: "text", text: canonical },
          ],
        },
      };
    }
    return {
      message: {
        ...message,
        content: [...message.content, { type: "text", text: fence }],
      },
    };
  });
  pi.on("agent_settled", () => {
    requested = undefined;
    verified = undefined;
  });
}

// A model can carry the previous turn's provider into a new lookup.
export function exclusiveLibrary(prompt: string) {
  const text = prompt.replace(/《[^《》]*》/gu, "");
  const match =
    /(?:(?<![不非])[只仅](?:查(?:询)?|看|用|搜(?:索)?|在)|(?<!not )\bonly\s+(?:check|use|search))\s*(emby|jellyfin)\b/iu.exec(
      text
    );
  if (!match) return;
  const library = match[1]!.toLowerCase() === "emby" ? "emby" : "jellyfin";
  if ((library === "emby" ? /jellyfin/i : /emby/i).test(text)) return;
  return library;
}

export function namedRecovery(prompt: string) {
  const text = prompt.replace(/《[^《》]*》/gu, "");
  const names = [
    ["openlist", /openlist/iu],
    ["openstrm", /openstrm/iu],
    ["mediary", /mediary|巡影|寻影|迅影/iu],
    ["episodes", /补集|补片|分集回执/iu],
    ["cue", /\bcue\b/iu],
    ["pipeline", /\bpipeline\b/iu],
  ] as const;
  const matches = names.filter(([, pattern]) => pattern.test(text));
  return matches.length === 1 ? matches[0]![0] : undefined;
}

export function mediaCheckExtension(
  pi: Pick<ExtensionAPI, "on"> & {
    registerTool(definition: unknown): unknown;
  },
  privateTitle?: (title: string) => string,
  journal?: () => RuntimeMediaJournal | undefined
) {
  preserveMovieCard(pi);
  episodeReceipts(pi, privateTitle);
  let exclusive: ReturnType<typeof exclusiveLibrary>;
  let recovery: ReturnType<typeof namedRecovery>;
  let receipt: ReturnType<typeof episodeReceiptTarget>;
  pi.on("before_agent_start", (event) => {
    receipt =
      event.messageType === "user"
        ? episodeReceiptTarget(event.prompt)
        : undefined;
    recovery =
      event.messageType === "user" ? namedRecovery(event.prompt) : undefined;
    exclusive =
      event.messageType === "user" ? exclusiveLibrary(event.prompt) : undefined;
  });
  pi.on("agent_settled", () => {
    exclusive = undefined;
    recovery = undefined;
    receipt = undefined;
  });
  pi.on("tool_result", (event) => {
    if (event.isError || !event.toolName.startsWith("mcp__")) return;
    const reply = mcpReply.safeParse(event.structuredContent).data;
    if (!reply || reply.isError) return;
    let data = reply.structuredContent;
    if (event.toolName === "mcp__openstrm__sync_start" && data === undefined) {
      try {
        data = openStrmText(event.structuredContent);
      } catch {
        return;
      }
    }
    const task = submittedMediaRead(event.toolName, event.input, data);
    if (task) journal?.()?.save(task);
  });
  pi.on("tool_call", ({ toolName }) => {
    if (!exclusive) return;
    const other = exclusive === "emby" ? "jellyfin" : "emby";
    if (
      toolName.startsWith(other + "_") ||
      toolName.startsWith("mcp__" + other + "__")
    )
      return {
        block: true,
        reason: "User limited this lookup to " + exclusive,
      };
  });
  pi.registerTool({
    name: "media_check",
    label: "Check media",
    description:
      "Read-only. Use library with query (title alone), type movie and known year/tmdbId or season and episode. For existing episode versions use one of sourceId, videoWidth, switchFrom or anyVerified, optionally requireExternalSubtitles. Copy libraryCard unchanged. Indexed means catalog only. Offer candidateCards for manual selection. Use missing for gaps, subtitles for tracks, sources for requested authorized searches, repair or alternate for explicit single-episode previews. Use progress with the original jobId, ref or runId, receipt or subtitle_receipt for a submitted work, resume with optional provider when the reference is missing. No writes or repeated submissions.",
    parameters: mediaCheckParameters,
    outputSchema: {
      type: "object",
      properties: {
        status: { type: "string" },
        checked: { type: "array", items: { type: "string" } },
        results: { type: "object" },
      },
      required: ["status"],
    },
    exposure: "codemode",
    reachesTools: () => mediaReads,
    executionMode: "sequential",
    async execute(
      _id: string,
      args: unknown,
      signal: AbortSignal | undefined,
      _update: unknown,
      ctx: ExtensionToolContext
    ) {
      if (typeof args === "object" && args && "intent" in args) {
        const provider =
          args.intent === "resume"
            ? recovery
            : args.intent === "library"
              ? exclusive
              : undefined;
        if (
          args.intent === "resume" &&
          receipt &&
          (!provider || provider === "episodes") &&
          Object.keys(args).every((k) => k === "intent" || k === "provider")
        )
          args = receipt;
        else if (provider) args = { ...args, provider };
      }
      const report = await checkMedia(
        args,
        new Set(ctx.tools.map((t) => t.name)),
        async (name, params) => {
          signal?.throwIfAborted();
          const { result, isError } = await ctx.executeTool(name, params);
          if (name.startsWith("mcp__")) {
            const reply = mcpReply.parse(result.structuredContent);
            if (
              name.startsWith("mcp__openstrm__") &&
              !isError &&
              !reply.isError &&
              reply.structuredContent === undefined
            ) {
              return openStrmText(result.structuredContent);
            }
            if (isError || reply.isError) {
              if (
                name === "mcp__episodes__subtitle_preview" ||
                name === "mcp__episodes__subtitle_status" ||
                name === "mcp__episodes__status" ||
                name === "mcp__episodes__preview"
              )
                return episodeLookupFailure.parse(reply.structuredContent);
              return z
                .object({
                  error: z.enum([
                    "unknown_task",
                    "unknown_run",
                    "results_changed_restart_search",
                  ]),
                })
                .parse(reply.structuredContent);
            }
            return reply.structuredContent;
          }
          if (isError) throw new Error("Media check stopped");
          if (result.structuredContent !== undefined)
            return result.structuredContent;
          // Core's normal tool wrapper fences even nested text results. Only decode a
          // complete JSON payload. A truncated response cannot prove an empty library.
          const block = result.content[0];
          if (block?.type !== "text") throw new Error("Missing media result");
          const prefix = '<tool_output tool="' + name + '">\n';
          const suffix = "\n</tool_output>";
          const raw = block.text;
          return JSON.parse(
            raw.startsWith(prefix) && raw.endsWith(suffix)
              ? raw.slice(prefix.length, -suffix.length)
              : raw
          );
        },
        signal,
        journal?.()
      );
      signal?.throwIfAborted();
      const data = redactStructured(report);
      return {
        content: [
          {
            type: "text",
            text: fenceToolOutput("media_check", JSON.stringify(data)),
          },
        ],
        structuredContent: data,
        details: {},
      };
    },
  });
}

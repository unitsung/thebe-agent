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
import type { MediaResume } from "../../../agent/orchestration/media-resume-contract.ts";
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
  status: z.literal("movie_found"),
  results: z.object({
    movie: z.object({ stream: z.literal("video_header_only") }),
    libraryCard: z
      .object({
        provider: z.literal("emby"),
        kind: z.literal("movie"),
        item_id: z.string().regex(/^[\w.:-]{1,256}$/),
      })
      .strict(),
  }),
});

function requestedMovie(prompt: string) {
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
  let verified: { parent: string; card: string } | undefined;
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
    if (result.success)
      verified = {
        parent: event.parentToolCallId,
        card: JSON.stringify(result.data.results.libraryCard),
      };
  });
  pi.on("message_end", ({ message }) => {
    if (
      !verified ||
      message.role !== "assistant" ||
      message.stopReason !== "stop"
    )
      return;
    const { card } = verified;
    verified = undefined;
    if (
      message.content.some(
        (p) => p.type === "text" && p.text.includes("thebe:library")
      )
    )
      return;
    return {
      message: {
        ...message,
        content: [
          ...message.content,
          { type: "text", text: "\n\n```thebe:library\n" + card + "\n```" },
        ],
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
  journal?: () => MediaResume | undefined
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
      "Read-only. To resume after a new session or restart use intent resume, with only an optional provider (mediary, openlist, openstrm, episodes, pipeline, cue). For progress use provider openstrm with optional executionId, openlist with path, or mediary with movie tmdbId. For a movie or series, automatically choose connected tools. Use library to check holdings. For an episode subtitle check use subtitles with query, season, episode and optional exact sourceId. Use compareTiming:true for a timing check against embedded cues, never with prepareSubtitle. Add searchSubtitles:true only to search Mediary when requested. For an explicit request to install a Chinese subtitle from sibling editions use prepareSubtitle:true instead and omit provider. To add subtitles after an explicitly requested new video, use receipt with prepareSubtitle:true, query, season and episode. After the subtitle write use subtitle_receipt with query, season, episode and exact sourceId to verify indexing and playback evidence. Never writes. For an existing movie_order use receipt with type movie, query, tmdbId and year only. After accepted or when checking an earlier episode submission use receipt with query, season and episode only. It waits for the same operation without previewing or resubmitting. Only for an explicit single-episode repair use intent repair with query, season and episode. This previews the exact files on a confirmed gap. Use intent alternate only for explicit requests to acquire an additional version of an existing episode, without provider. Preserve alternate:true on preview and apply. Use scanCandidates:true for repair or alternate to follow validated pages automatically unless limited to the first page. It never executes the plan. For a specific Emby episode pass query (title alone), season and episode. For a film pass type movie, query (title alone), known year and tmdbId with intent library to check Movie and Video records in Emby. Only movie_found, episode_found and source_ready supply results.libraryCard for a thebe:library fence. Single-episode reads check static stream headers. To watch existing versions use library with one optional selector: videoWidth for exact pixel width, sourceId for an exact choice, switchFrom for any other checked source excluding that ID, or anyVerified:true when any checked version will do. For a request to play a version with working external subtitles, use library with requireExternalSubtitles:true, optionally with one selector. Do not assume a language or sync. On no_external_subtitles or subtitle_unconfirmed explain results.subtitleSelectionIssues when present. unknown_duration means subtitles exist but video duration is missing. Never retry without the restriction or send a card, download or repair. Use sourceId from episode.versions, never a position. A stale or unverified selection gets no card. Never transfer on that result. Use missing for aired gaps, progress with exactly one original jobId (Core), ref (Cue) or runId (Mediary). Only use sources when asked to search authorized sources. Stop on partial results or existing matches. Never submits a task.",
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

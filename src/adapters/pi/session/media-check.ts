import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import {
  checkMedia,
  episodeLookupFailure,
  mediaCheckParameters,
  mediaReads,
} from "../../../agent/orchestration/media-check.ts";
import { redactStructured } from "../../../agent/security/redaction.ts";
import { fenceToolOutput } from "../../../agent/security/session-policies.ts";

const mcpReply = z.object({
  structuredContent: z.unknown().optional(),
  isError: z.boolean().optional(),
});

export function mediaCheckExtension(pi: {
  registerTool(definition: unknown): unknown;
}) {
  pi.registerTool({
    name: "media_check",
    label: "Check media",
    description:
      "Read-only. For a movie or series, automatically choose connected tools. Use library to check holdings. For an episode subtitle check use subtitles with query, season, episode and optional exact sourceId. Add searchSubtitles:true only to search Mediary when requested. For an explicit request to install a Chinese subtitle from sibling editions use prepareSubtitle:true instead and omit provider. Only previews, never writes. After accepted or when checking an earlier episode submission use receipt with query, season and episode only. It waits for the same operation without previewing or resubmitting. Only for an explicit single-episode repair use intent repair with query, season and episode. This previews the exact files on a confirmed gap. Use intent alternate only for explicit requests to acquire an additional version of an existing episode, without provider. Preserve alternate:true on preview and apply. It never executes the plan. For a specific Emby episode pass query (title alone), season and episode. For a film pass type movie, query (title alone), known year and tmdbId with intent library to check Movie and Video records in Emby. Only movie_found, episode_found and source_ready supply results.libraryCard for a thebe:library fence. Single-episode reads check static stream headers. To watch existing versions use library with one optional selector: videoWidth for exact pixel width, sourceId for an exact choice, switchFrom for any other checked source excluding that ID, or anyVerified:true when any checked version will do. Use sourceId from episode.versions, never a position. A stale or unverified selection gets no card. Never transfer on that result. Use missing for aired gaps, progress with exactly one original jobId (Core), ref (Cue) or runId (Mediary). Only use sources when asked to search authorized sources. Stop on partial results or existing matches. Never submits a task.",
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
              const raw = z
                .object({
                  content: z.tuple([
                    z.object({
                      type: z.literal("text"),
                      text: z.string().max(65536),
                    }),
                  ]),
                })
                .parse(result.structuredContent);
              return JSON.parse(raw.content[0].text);
            }
            if (isError || reply.isError) {
              if (
                name === "mcp__episodes__subtitle_preview" ||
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
        signal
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

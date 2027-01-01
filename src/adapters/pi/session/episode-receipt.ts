import { isDeepStrictEqual } from "node:util";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { z } from "zod";

const pair = z.object({
  status: z.enum(["episode_found", "source_ready"]),
  results: z.object({
    libraryCard: z.object({
      kind: z.literal("episode"),
      provider: z.enum(["openlist", "emby"]),
      item_id: z.string().min(1),
      source_id: z.string().min(1).optional(),
      episode: z.object({
        series: z.string().min(1),
        season: z.int().positive(),
        number: z.int().positive(),
      }),
    }),
    repair: z.object({
      cues: z.int().positive(),
      status: z.enum(["source_ready", "indexed"]),
      sourceId: z.string().min(1).optional(),
      pairedSubtitle: z
        .discriminatedUnion("status", [
          z.object({
            status: z.literal("indexed"),
            index: z.int().nonnegative(),
          }),
          z.object({ status: z.literal("unconfirmed") }),
        ])
        .optional(),
    }),
  }),
});

const subtitleRead = z.object({
  status: z.literal("episode_found"),
  results: z.object({
    libraryCard: pair.shape.results.shape.libraryCard,
    selectedSubtitles: z.object({
      groups: z.array(
        z.object({ indexes: z.array(z.number()), cues: z.number() })
      ),
    }),
  }),
});

const subtitledVersion = z.object({
  status: z.literal("episode_found"),
  results: z.object({
    libraryCard: pair.shape.results.shape.libraryCard,
    selectedSubtitles: z.object({
      sourceId: z.string().min(1),
      verifiedExternal: z.object({
        indexes: z.array(z.int().nonnegative()).min(1).max(12),
        cues: z.int().positive(),
        durationCheck: z.literal("within"),
      }),
    }),
  }),
});

type Receipt = z.infer<typeof pair> | z.infer<typeof subtitledVersion>;

export function receiptAfterRead(
  previous: Receipt | undefined,
  input: Record<string, unknown>,
  report: unknown
) {
  if (input.intent === "receipt" || input.intent === "resume")
    return pair.safeParse(report).data;
  if (input.intent === "library" && input.requireExternalSubtitles === true) {
    const choice = subtitledVersion.safeParse(report).data;
    if (!choice) return;
    const { libraryCard, selectedSubtitles } = choice.results;
    if (
      libraryCard.provider === "emby" &&
      libraryCard.source_id === selectedSubtitles.sourceId
    )
      return choice;
    return;
  }
  if (
    input.intent !== "subtitles" ||
    !previous ||
    !("repair" in previous.results)
  )
    return;
  const { repair, libraryCard } = previous.results;
  const track = repair.pairedSubtitle;
  const read = subtitleRead.safeParse(report).data?.results;
  // A single-version subtitle lookup omits source_id from its card.
  // Require an explicitly pinned read and fresh evidence for that track.
  if (
    read &&
    track?.status === "indexed" &&
    repair.sourceId &&
    input.sourceId === repair.sourceId &&
    isDeepStrictEqual(libraryCard, {
      ...read.libraryCard,
      source_id: read.libraryCard.source_id ?? input.sourceId,
    }) &&
    read.selectedSubtitles.groups.some(
      (g) => g.cues === repair.cues && g.indexes.includes(track.index)
    )
  )
    return previous;
}

function summary(report: Receipt, zh: boolean) {
  if ("selectedSubtitles" in report.results) {
    const { cues, indexes } = report.results.selectedSubtitles.verifiedExternal;
    return zh
      ? `外挂轨道 ${indexes.join("、")} · 字幕 ${cues} 条 · 时间在片长内`
      : `External subtitle track${indexes.length === 1 ? "" : "s"} ${indexes.join(", ")} · ${cues} cues within runtime`;
  }
  const { libraryCard: card, repair } = report.results;
  const cues = zh ? `SRT 字幕 ${repair.cues} 条` : `${repair.cues} SRT cues`;
  if (report.status === "source_ready") {
    if (card.provider !== "openlist" || repair.status !== "source_ready")
      return;
    return zh
      ? `OpenList 直连 · ${cues} · 等待 Emby 入库`
      : `OpenList direct link · ${cues} · Emby indexing pending`;
  }
  const track = repair.pairedSubtitle;
  if (
    card.provider !== "emby" ||
    repair.status !== "indexed" ||
    !card.source_id ||
    repair.sourceId !== card.source_id ||
    !track
  )
    return;
  if (track.status === "unconfirmed")
    return zh
      ? `Emby 视频已入库 · ${cues} · 外挂轨道待确认`
      : `Video indexed in Emby · ${cues} · sidecar track unconfirmed`;
  return zh
    ? `Emby 已入库 · ${cues} · 已核对外挂轨道 ${track.index}`
    : `Indexed in Emby · ${cues} · sidecar track ${track.index} verified`;
}

// Compare the complete card. A series can have multiple editions of the same episode.
export function attachReceipt(
  text: string,
  receipt: Receipt,
  zh: boolean,
  hide?: (title: string) => string
) {
  const line = summary(receipt, zh);
  if (!line || text.includes(line) || text.split("thebe:library").length !== 2)
    return text;
  const card = receipt.results.libraryCard;
  const match =
    /^```thebe:library[ \t]*\r?\n([\s\S]{1,2048}?)\r?\n```[ \t]*\r?$/m.exec(
      text
    );
  if (!match) return text;
  try {
    const displayed = JSON.parse(match[1]!);
    if (!isDeepStrictEqual(card, displayed)) {
      if (!hide) return text;
      const episode = { ...card.episode, series: hide(card.episode.series) };
      if (!isDeepStrictEqual({ ...card, episode }, displayed)) return text;
    }
  } catch {
    return text;
  }
  return text.slice(0, match.index) + line + "\n\n" + text.slice(match.index);
}

export function episodeReceipts(
  pi: Pick<ExtensionAPI, "on">,
  privateTitle?: (title: string) => string
) {
  let zh: boolean | undefined;
  let current:
    | { parent: string; report: Receipt; complete: boolean }
    | undefined;
  pi.on("before_agent_start", (event) => {
    current = undefined;
    zh =
      event.messageType === "user"
        ? /\p{Script=Han}/u.test(event.prompt.replace(/《[^《》]+》/gu, ""))
        : undefined;
  });
  pi.on("tool_result", (event) => {
    if (zh === undefined) return;
    if (event.isError) {
      current = undefined;
      return;
    }
    if (event.toolName === "media_check") {
      const parent = event.parentToolCallId;
      const prior =
        current?.complete || current?.parent === parent
          ? current?.report
          : undefined;
      const report = receiptAfterRead(
        prior,
        event.input,
        event.structuredContent
      );
      current =
        parent && report ? { parent, report, complete: false } : undefined;
    } else if (
      event.toolName === "codemode" &&
      current?.parent === event.toolCallId
    ) {
      // The script must finish successfully. Its printed text cannot supply proof.
      current.complete = true;
    }
  });
  pi.on("message_end", ({ message }) => {
    if (
      zh === undefined ||
      !current?.complete ||
      message.role !== "assistant" ||
      message.stopReason !== "stop"
    )
      return;
    const { report } = current;
    current = undefined;
    const blocks = message.content.filter(
      (v) => v.type === "text" && v.text.includes("thebe:library")
    );
    const block = blocks[0];
    if (blocks.length !== 1 || block?.type !== "text") return;
    const text = attachReceipt(block.text, report, zh, privateTitle);
    if (text === block.text) return;
    return {
      message: {
        ...message,
        content: message.content.map((v) =>
          v === block ? { ...block, text } : v
        ),
      },
    };
  });
  pi.on("agent_settled", () => {
    zh = undefined;
    current = undefined;
  });
}

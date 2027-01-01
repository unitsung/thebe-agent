import { randomBytes } from "node:crypto";
import {
  maskModelPayload,
  type PrivateTextScan,
} from "../../../agent/security/model-privacy.ts";

function quotedSeries(prompt: string) {
  if (
    !/(?:第\s*[一二三四五六七八九十百零两0-9]+\s*[集话季]|S\d+E\d+)/iu.test(
      prompt
    )
  )
    return;
  const title = /^[^《》]*《([^《》]+)》[^《》]*$/u.exec(prompt)?.[1]?.trim();
  if (title && /^[\p{L}\p{N} ·：！？，。,.!?()（）-]{2,80}$/u.test(title))
    return title;
}

// An explicit episode receipt can predate the first checkpoint on this Core.
export function episodeReceiptTarget(prompt: string) {
  const query = quotedSeries(prompt);
  if (!query) return;
  const text = prompt.replace(/《[^《》]+》/u, "");
  if (!/(?:补集|补片|分集|episode).*(?:回执|进度|receipt)/iu.test(text)) return;
  const matches = [
    ...text.matchAll(
      /第\s*(\d+|[一二三四五六七八九十])\s*季\s*第\s*(\d+|[一二三四五六七八九十])\s*[集话]|S(\d+)E(\d+)/giu
    ),
  ];
  const episodes = text.match(
    /第\s*[\d一二三四五六七八九十百零两]+\s*[集话]|S\d+E\d+/giu
  );
  if (matches.length !== 1 || episodes?.length !== 1) return;
  const [, s, e, season, episode] = matches[0]!;
  const value = (raw: string) =>
    Number(raw) || "一二三四五六七八九十".indexOf(raw) + 1;
  return {
    intent: "receipt",
    query,
    season: value((s ?? season)!),
    episode: value((e ?? episode)!),
  };
}

// Reconstruct the local display from this turn's original tool call and result.
// Pi's transcript stays unchanged, including after a session reload.
export function episodeDisplay(prompt: string) {
  const title = quotedSeries(prompt);
  if (!title) return;
  let reference: string | undefined;
  let confirmed = false;
  return {
    observe(args: unknown, output: string) {
      if (
        !args ||
        typeof args !== "object" ||
        !("code" in args) ||
        typeof args.code !== "string" ||
        !args.code.includes("media_check")
      )
        return;
      const names = new Set(args.code.match(/\bseries_[a-f0-9]{10}\b/g));
      if (names.size !== 1) return;
      const [name] = names;
      confirmed = (reference === name && confirmed) || output.includes(title);
      reference = name;
    },
    render(text: string) {
      if (!reference || (!confirmed && text.includes("thebe:library")))
        return text;
      return text.replaceAll(reference, title);
    },
  };
}

export async function episodeTitleReference(
  prompt: string,
  scan: PrivateTextScan
) {
  const title = quotedSeries(prompt);
  if (!title) return;
  if ((await maskModelPayload(title)) !== title) return;
  const masked = await maskModelPayload(title, scan);
  if (
    typeof masked !== "string" ||
    !masked.includes("[PRIVATE_PERSON]") ||
    masked.replaceAll("[PRIVATE_PERSON]", "").includes("[")
  )
    return;

  const alias = "series_" + randomBytes(5).toString("hex");
  return {
    hint:
      "For this user's single episode request the quoted series has a private local reference. Use query:'" +
      alias +
      "' with tools.media_check, season and episode. Return its JSON including results.emby. Use the same reference as title for mcp__episodes__preview, apply or status. This is not approval. Never guess a title. Preserve the reference in libraryCard. The client resolves it locally.",
    hide: (text: string) => text.replaceAll(title, alias),
    bind(name: string, args: Record<string, unknown>) {
      if (
        !Number.isSafeInteger(args.season) ||
        !Number.isSafeInteger(args.episode)
      )
        return;
      if (
        name === "media_check" &&
        args.query === alias &&
        (args.intent === "library" ||
          args.intent === "repair" ||
          args.intent === "receipt" ||
          args.intent === "subtitles" ||
          args.intent === "subtitle_receipt" ||
          args.intent === "alternate")
      ) {
        args.query = title;
      } else if (
        args.title === alias &&
        (name === "mcp__episodes__preview" ||
          name === "mcp__episodes__subtitle_preview" ||
          name === "mcp__episodes__subtitle_apply" ||
          name === "mcp__episodes__subtitle_status" ||
          name === "mcp__episodes__apply" ||
          name === "mcp__episodes__status")
      ) {
        args.title = title;
      }
    },
  };
}

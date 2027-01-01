import type { AdminApi } from "../../shared/types.ts";
import { isChat, mainId, sessionPath } from "./sessions/core.ts";

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function mainApproval(value: unknown, sessionId = mainId) {
  if (
    !record(value) ||
    (sessionId !== mainId && !isChat(sessionId)) ||
    value.sessionId !== sessionId ||
    typeof value.id !== "string" ||
    !/^[\w-]+$/.test(value.id) ||
    typeof value.toolName !== "string" ||
    !value.toolName.trim()
  )
    return;
  const { id, toolName, input } = value;
  const base = {
    id,
    toolName,
    highRisk: value.risk === "high",
    ...(sessionId !== mainId ? { sessionId } : {}),
  };
  if (toolName === "mcp_connect") {
    if (
      !record(input) ||
      typeof input.name !== "string" ||
      typeof input.url !== "string"
    )
      return;
    return {
      ...base,
      kind: "connect" as const,
      name: input.name,
      url: input.url,
    };
  }
  if (
    toolName === "mcp__mediary__acquire" ||
    toolName === "mcp__mediary__movie_order" ||
    toolName === "mcp__mediary__movie_resume"
  ) {
    if (
      !record(input) ||
      typeof input.query !== "string" ||
      !input.query.trim() ||
      input.query.length > 128 ||
      /https?:|magnet:|\p{Cc}|\p{Bidi_Control}/iu.test(input.query) ||
      typeof input.tmdbId !== "number" ||
      !Number.isSafeInteger(input.tmdbId) ||
      input.tmdbId <= 0 ||
      typeof input.drive !== "string" ||
      !/^[a-z0-9_-]{1,24}$/.test(input.drive) ||
      input.episode !== undefined
    )
      return;
    const work = {
      ...base,
      kind: "mediary" as const,
      drive: input.drive,
      query: input.query,
      tmdbId: input.tmdbId,
    };
    if (toolName !== "mcp__mediary__acquire") {
      const resume = toolName === "mcp__mediary__movie_resume";
      if (
        typeof input.year !== "number" ||
        !Number.isInteger(input.year) ||
        input.year < 1870 ||
        input.year > 9999 ||
        Object.keys(input).some(
          (k) =>
            !["query", "tmdbId", "drive", "year"].includes(k) &&
            !(k === "selection" && !resume)
        )
      )
        return;
      return { ...work, type: "movie" as const, year: input.year, resume };
    }
    if (input.type === "movie" && input.season === undefined)
      return { ...work, type: "movie" as const };
    if (
      input.type === "tv" &&
      typeof input.season === "number" &&
      Number.isSafeInteger(input.season) &&
      input.season > 0
    )
      return { ...work, type: "tv" as const, season: input.season };
    return;
  }
  if (toolName === "mcp__episodes__subtitle_apply") {
    if (
      !record(input) ||
      typeof input.title !== "string" ||
      typeof input.sourceId !== "string" ||
      !/^mediasource_[0-9]{1,20}$/.test(input.sourceId) ||
      ![input.season, input.episode, input.width, input.cues].every(
        (v) => typeof v === "number" && Number.isSafeInteger(v) && v > 0
      )
    )
      return;
    return {
      ...base,
      kind: "subtitle" as const,
      title: input.title,
      sourceId: input.sourceId,
      season: Number(input.season),
      episode: Number(input.episode),
      width: Number(input.width),
      cues: Number(input.cues),
    };
  }
  if (
    toolName === "mcp__episodes__apply" &&
    record(input) &&
    typeof input.title === "string" &&
    typeof input.season === "number" &&
    typeof input.episode === "number"
  ) {
    return {
      ...base,
      kind: "episode" as const,
      ...(input.alternate === true ? { alternate: true } : {}),
      title: input.title,
      season: input.season,
      episode: input.episode,
    };
  }
  // Only show the server's redacted summary. Never render tool arguments as Markdown.
  const summary =
    typeof value.argsSummary === "string" ? value.argsSummary : "";
  return { ...base, kind: "tool" as const, summary };
}

export type Approval = NonNullable<ReturnType<typeof mainApproval>>;

export function decisionFor(
  shown: Approval,
  pending: unknown,
  response: "allow" | "deny"
) {
  const current = mainApproval(pending, shown.sessionId);
  if (!current || JSON.stringify(current) !== JSON.stringify(shown)) {
    throw new Error(
      "The request changed or expired. Review the current request."
    );
  }
  return {
    path:
      sessionPath(current.sessionId ?? mainId) +
      "/permission/" +
      encodeURIComponent(current.id),
    body: { response, remember: false, rememberScope: "request" },
  };
}

export async function decideOnce(
  api: AdminApi,
  shown: Approval,
  response: "allow" | "deny"
) {
  const pending = await api("/v1/permissions/" + encodeURIComponent(shown.id));
  const { path, body } = decisionFor(shown, pending, response);
  const result = await api(path, "POST", body);
  if (result.ok !== true)
    throw new Error("Decision unconfirmed. Check the request before retrying.");
}

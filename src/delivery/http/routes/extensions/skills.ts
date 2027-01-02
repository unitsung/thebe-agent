import { toProductSkill } from "../../../../agent/extensions/product.ts";
import {
  fetchRemoteSkillContent,
  listSkillBoard,
  searchSkillDirectory,
  SKILL_BOARDS,
  SkillDirectoryError,
  type SkillBoard,
} from "../../../../agent/extensions/skill-directory.ts";
import {
  agentUnavailable,
  quiescedWrite,
  type ThebeHttpContext,
} from "../../context.ts";
import { json, readJson } from "../../http-helpers.ts";
import {
  agentError,
  decodeSegment,
  invalidBody,
  notFound,
} from "../../protocol/parsing.ts";
import { PRODUCT_HTTP_PATH } from "../../http-helpers.ts";

export async function handleSkillRoutes(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  if (!context.path.startsWith(PRODUCT_HTTP_PATH.skills)) {
    return undefined;
  }
  if (!context.agent) return agentUnavailable();
  const { request, parts, agent } = context;
  try {
    if (request.method === "POST" && parts.length === 2) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const body = await readJson(request);
      if (
        typeof body.content !== "string" ||
        !body.content.trim() ||
        Buffer.byteLength(body.content, "utf8") > 1_048_576
      ) {
        return invalidBody(
          "content must be non-empty SKILL.md text of at most 1 MB"
        );
      }
      try {
        return json(toProductSkill(await agent.importSkill(body.content)), 201);
      } catch (error) {
        return invalidBody(
          error instanceof Error ? error.message : "Skill import failed"
        );
      }
    }
    if (request.method === "GET" && parts.length === 2) {
      const skills = (await agent.listSkills()).map(toProductSkill);
      return json({ skills });
    }
    if (parts[2] === "directory") {
      if (request.method === "GET" && parts[3] === "board") {
        const board = context.url.searchParams.get("board") as SkillBoard;
        if (!SKILL_BOARDS.includes(board)) {
          return invalidBody("board must be popular, weekly or new");
        }
        try {
          return json({ hits: await listSkillBoard(board) });
        } catch (error) {
          return json(
            {
              ok: false,
              error: error instanceof Error ? error.message : String(error),
              code: "upstream_error",
            },
            502
          );
        }
      }
      if (request.method === "GET" && parts.length === 3) {
        const q = context.url.searchParams.get("q") ?? "";
        const rawLimit = context.url.searchParams.get("limit");
        const limit = rawLimit ? Number(rawLimit) : undefined;
        try {
          const hits = await searchSkillDirectory(q, {
            limit: Number.isFinite(limit) ? limit : undefined,
          });
          return json({ hits });
        } catch (error) {
          if (error instanceof SkillDirectoryError) {
            return json(
              { ok: false, error: error.message, code: error.code },
              error.code === "invalid_query" ? 400 : 502
            );
          }
          throw error;
        }
      }
      if (
        request.method === "POST" &&
        parts.length === 4 &&
        parts[3] === "install"
      ) {
        const blocked = quiescedWrite(context);
        if (blocked) return blocked;
        const body = await readJson(request);
        const source = typeof body.source === "string" ? body.source : "";
        const path = typeof body.path === "string" ? body.path : undefined;
        const skillName = typeof body.name === "string" ? body.name : undefined;
        if (!source.trim()) {
          return invalidBody("source is required (owner/repo)");
        }
        try {
          const remote = await fetchRemoteSkillContent({
            source,
            path,
            name: skillName,
          });
          const imported = await agent.importSkill(
            remote.content.replace(
              /^---\r?\n/,
              (opening) => opening + "thebe-source: " + remote.sourceUrl + "\n"
            )
          );
          return json(
            { ...toProductSkill(imported), sourceUrl: remote.sourceUrl },
            201
          );
        } catch (error) {
          if (error instanceof SkillDirectoryError) {
            const status =
              error.code === "invalid_source" || error.code === "too_large"
                ? 400
                : error.code === "not_found"
                  ? 404
                  : 502;
            return json(
              { ok: false, error: error.message, code: error.code },
              status
            );
          }
          return invalidBody(
            error instanceof Error ? error.message : "Skill install failed"
          );
        }
      }
      return undefined;
    }
    if (!parts[2]) return undefined;
    const decodedName = decodeSegment(parts[2], "skill name");
    if (!decodedName.ok) return decodedName.response;
    const name = decodedName.value;
    if (!name) return undefined;
    if (
      request.method === "GET" &&
      parts.length === 4 &&
      parts[3] === "content"
    ) {
      const skill = await agent.getSkill(name);
      if (!skill?.content) return notFound("skill content not found");
      return json({
        ...toProductSkill(skill),
        content: skill.content,
      });
    }
    if (request.method === "GET" && parts.length === 3) {
      const skill = await agent.getSkill(name);
      if (!skill) return notFound("skill not found");
      return json(toProductSkill(skill));
    }
    if (
      request.method === "PUT" &&
      parts.length === 4 &&
      parts[3] === "content"
    ) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const body = await readJson(request);
      if (
        typeof body.content !== "string" ||
        !body.content.trim() ||
        Buffer.byteLength(body.content, "utf8") > 1_048_576
      ) {
        return invalidBody(
          "content must be non-empty SKILL.md text of at most 1 MB"
        );
      }
      const skill = await agent.updateSkillContent(name, body.content);
      return json(toProductSkill(skill));
    }
    if (request.method === "PATCH" && parts.length === 3) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const body = await readJson(request);
      if (typeof body.enabled !== "boolean") {
        return invalidBody("enabled must be a boolean");
      }
      const existing = (await agent.listSkills()).find(
        (item) => item.name === name
      );
      if (!existing) return notFound("skill not found");
      if (body.enabled) await agent.enableSkill(name);
      else await agent.disableSkill(name);
      const skill = (await agent.listSkills()).find(
        (item) => item.name === name
      );
      return json(
        toProductSkill(skill ?? { ...existing, enabled: body.enabled })
      );
    }
    if (request.method === "DELETE" && parts.length === 3) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      await agent.removeSkill(name);
      return json({ ok: true });
    }
    return undefined;
  } catch (error) {
    return agentError(error);
  }
}

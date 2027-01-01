import {
  OCTOP_MBTI_PERSONAS,
  OCTOP_PROMPT_TEMPLATES,
} from "../../../../agent/settings/personas.ts";
import {
  deleteCustomSubagentProfile,
  getOctopExpertDetail,
  installOctopExpert,
  listOctopExperts,
  saveCustomSubagentProfile,
} from "../../../../agent/orchestration/subagents/expert-library.ts";
import {
  toProductSubagentProfile,
  toProductWorker,
} from "../../../../agent/orchestration/subagents/product.ts";
import {
  agentUnavailable,
  quiescedWrite,
  type ThebeHttpContext,
} from "../../context.ts";
import { json, readJson } from "../../http-helpers.ts";
import { agentError, invalidBody, notFound } from "../../protocol/parsing.ts";
import { PRODUCT_HTTP_PATH, PRODUCT_HTTP_SEGMENT } from "../../http-helpers.ts";
import { workerEventStream } from "../../protocol/sse.ts";
import { basename } from "node:path";
import { expertName, validExpertModel, validExpertLimit, validExpertTools } from "../../../../agent/orchestration/subagents/expert-settings.ts";

type Agent = NonNullable<ThebeHttpContext["agent"]>;

export async function handleSubagentRoutes(
  context: ThebeHttpContext,
  options: { homeDir?: string; fetchImpl?: typeof fetch } = {}
): Promise<Response | undefined> {
  if (!context.path.startsWith(PRODUCT_HTTP_PATH.subagents)) {
    return undefined;
  }
  if (
    context.request.method === "GET" &&
    context.path === `${PRODUCT_HTTP_PATH.subagents}/personas`
  ) {
    return json({
      mbti: OCTOP_MBTI_PERSONAS,
      templates: OCTOP_PROMPT_TEMPLATES,
    });
  }
  if (!context.agent) return agentUnavailable();
  const { request, parts, agent, url } = context;
  try {
    if (
      request.method === "GET" &&
      parts.length === 3 &&
      parts[2] === "library"
    ) {
      const source =
        url.searchParams.get("source") === "library" ? "library" : "market";
      const locale = url.searchParams.get("locale") === "en" ? "en" : "zh";
      const scene = url.searchParams.get("scene") ?? undefined;
      const query = url.searchParams.get("q") ?? undefined;
      const existing = await agent.listSubagentProfiles();
      const installedNames = new Set(existing.map((p) => p.name));
      const result = await listOctopExperts({
        source,
        locale,
        scene,
        query,
        installedNames,
        fetchImpl: options.fetchImpl,
      });
      return json(result);
    }
    if (
      request.method === "GET" &&
      parts.length === 4 &&
      parts[2] === "library" &&
      parts[3] === "detail"
    ) {
      const source =
        url.searchParams.get("source") === "library" ? "library" : "market";
      const locale = url.searchParams.get("locale") === "en" ? "en" : "zh";
      const id = url.searchParams.get("id")?.trim() ?? "";
      if (!id) return invalidBody("id is required");
      const existing = await agent.listSubagentProfiles();
      const installedNames = new Set(existing.map((p) => p.name));
      const detail = await getOctopExpertDetail({
        source,
        id,
        locale,
        installedNames,
        fetchImpl: options.fetchImpl,
      });
      return json({ ok: true, expert: detail });
    }
    if (
      request.method === "POST" &&
      parts.length === 4 &&
      parts[2] === "library" &&
      parts[3] === "install"
    ) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const body = await readJson(request);
      const source = body.source === "library" ? "library" : "market";
      const locale = body.locale === "en" ? "en" : "zh";
      const id = typeof body.id === "string" ? body.id.trim() : "";
      if (!id) return invalidBody("id is required");
      const tools = Array.isArray(body.tools)
        ? body.tools.filter((t): t is string => typeof t === "string")
        : undefined;
      const allowWrites =
        typeof body.allowWrites === "boolean" ? body.allowWrites : undefined;
      const maxTurns =
        typeof body.maxTurns === "number" ? body.maxTurns : undefined;
      const installed = await installOctopExpert({
        source,
        id,
        locale,
        homeDir: options.homeDir,
        tools,
        allowWrites,
        maxTurns,
        fetchImpl: options.fetchImpl,
      });
      return json(
        {
          ok: true,
          name: installed.detail.slug,
          expert: installed.detail,
          filePath: installed.filePath,
        },
        201
      );
    }
    if (
      request.method === "GET" &&
      parts.length === 3 &&
      parts[2] === PRODUCT_HTTP_SEGMENT.profiles
    ) {
      const profiles = (await agent.listSubagentProfiles()).map(
        toProductSubagentProfile
      );
      return json({ profiles, expertSettings: 1 });
    }
    if (request.method === "GET" && parts.length === 4 && parts[2] === PRODUCT_HTTP_SEGMENT.profiles) {
      const name = parts[3] ?? "";
      const profile = (await agent.listSubagentProfiles()).find(item => item.name === name);
      if (!profile || profile.scope !== "global" || basename(profile.filePath) !== name + ".md" || !expertName.test(name))
        return notFound("custom subagent profile not found");
      return json({ ...toProductSubagentProfile(profile), systemPrompt:profile.systemPrompt },200,{"cache-control":"no-store"});
    }
    if (
      request.method === "POST" &&
      parts.length === 3 &&
      parts[2] === PRODUCT_HTTP_SEGMENT.profiles
    ) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const body = await readJson(request);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      const description =
        typeof body.description === "string" ? body.description.trim() : "";
      const systemPrompt =
        typeof body.systemPrompt === "string" ? body.systemPrompt.trim() : "";
      if (!name || !systemPrompt) {
        return invalidBody("name and systemPrompt are required");
      }
      const {tools = [], allowWrites = false, maxTurns, maxTokens, model, createOnly = false} = body;
      if (typeof allowWrites !== "boolean" || typeof createOnly !== "boolean" ||
          !validExpertTools(tools, allowWrites) ||
          (maxTurns !== undefined && !validExpertLimit(maxTurns)) ||
          (maxTokens !== undefined && !validExpertLimit(maxTokens)) ||
          (model !== undefined && !validExpertModel(model)))
        return invalidBody("Invalid expert settings");
      const existing = (await agent.listSubagentProfiles()).find(item => item.name === name);
      if (existing && (createOnly || existing.scope !== "global" || basename(existing.filePath) !== name+".md"))
        return json({error:"Expert already exists"},409);
      if (model && !(await agent.listModels()).some(item => item.providerId === model.providerId && item.modelId === model.modelId && item.available !== false))
        return invalidBody("Expert model unavailable");
      const saved = await saveCustomSubagentProfile({
        name,
        description: description || name,
        systemPrompt,
        tools,
        allowWrites,
        maxTurns, maxTokens, model, createOnly,
        homeDir: options.homeDir,
      });
      return json({ ok: true, name:saved.name }, 201);
    }
    if (
      request.method === "DELETE" &&
      parts.length === 4 &&
      parts[2] === PRODUCT_HTTP_SEGMENT.profiles
    ) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const profileName = decodeURIComponent(parts[3] ?? "").trim();
      if (!profileName) return invalidBody("profile name is required");
      const removed = await deleteCustomSubagentProfile(
        profileName,
        options.homeDir
      );
      if (!removed) return notFound("custom subagent profile not found");
      return json({ ok: true, removed: profileName });
    }
    if (request.method === "GET" && parts.length === 2) {
      const parentSessionId =
        url.searchParams.get("parentSessionId") ?? undefined;
      const subagents = (await agent.listSubagents(parentSessionId)).map(
        toProductWorker
      );
      return json({ subagents });
    }
    if (request.method === "POST" && parts.length === 2) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const body = await readJson(request);
      const profileName =
        typeof body.profileName === "string" ? body.profileName.trim() : "";
      const task =
        (typeof body.task === "string" && body.task.trim()) ||
        (typeof body.taskPrompt === "string" && body.taskPrompt.trim()) ||
        "";
      const parentSessionId =
        typeof body.parentSessionId === "string"
          ? body.parentSessionId.trim()
          : "";
      if (!profileName || !task || !parentSessionId) {
        return invalidBody(
          "profileName, task, and parentSessionId are required"
        );
      }
      const run = await agent.spawnSubagent({
        profileName,
        taskPrompt: task,
        parentSessionId,
      });
      return json(toProductWorker(run), 201);
    }
    const runId = parts[2];
    if (!runId || parts.length < 3) return undefined;
    if (request.method === "GET" && parts.length === 3) {
      const run = await loadSubagent(agent, runId);
      if (!run) return notFound("subagent not found");
      return json(toProductWorker(run));
    }
    if (
      request.method === "GET" &&
      parts.length === 4 &&
      parts[3] === PRODUCT_HTTP_SEGMENT.log
    ) {
      const run = await loadSubagent(agent, runId);
      if (!run) return notFound("subagent not found");
      if ((request.headers.get("accept") ?? "").includes("text/event-stream")) {
        return workerEventStream(agent, runId, request);
      }
      return json({ activity: run.activity ?? [] });
    }
    if (
      request.method === "POST" &&
      parts.length === 4 &&
      parts[3] === PRODUCT_HTTP_SEGMENT.cancel
    ) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const loaded = await loadSubagent(agent, runId);
      if (!loaded) return notFound("subagent not found");
      await agent.cancelSubagent(runId);
      const run = await agent.waitSubagent(runId);
      return json(toProductWorker(run));
    }
    return undefined;
  } catch (error) {
    return agentError(error);
  }
}

async function loadSubagent(agent: Agent, runId: string) {
  const live = agent.getSubagent(runId);
  if (live) return live;
  await agent.listSubagents();
  return agent.getSubagent(runId);
}

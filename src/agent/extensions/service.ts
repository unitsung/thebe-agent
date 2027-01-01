import { randomUUID } from "node:crypto";
import { rename, realpath, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { hashParameters } from "../security/audit-log.ts";
import type { EnabledResource } from "../runtime/index.ts";
import type { AgentContext } from "../context.ts";
import {
  CORE_CAPABILITY_SERVER,
  CORE_CAPABILITY_SOURCE,
  listCoreMcpTools,
  withProductMetadata,
  type HomelabCapability,
  type McpServerInfo,
  type McpServerState,
  type McpToolInfo,
} from "./mcp.ts";
import { toProductEnabledResource } from "./product.ts";
import {
  SERVICE_API_CONFIRM_TOOL_NAME,
  SERVICE_API_TOOL_NAMES,
  SERVICE_API_WRITE_TOOL_NAME,
  serviceOperationExposable,
  serviceOperationInputSchema,
  serviceOperationToolName,
  serviceOperationWritable,
  type ServiceAPIOperation,
  type ServiceAPIProvider,
} from "../capabilities/service-api.ts";
import {
  discoverSkills,
  importProjectSkill,
  parseSkillFrontmatter,
  readSkillDetails,
  skillContentHash,
  type SkillInfo,
} from "./skills.ts";
import type { AgentArtifact } from "../activity/artifacts/types.ts";
import type { ArtifactStore } from "../activity/artifacts/store.ts";
import { httpError } from "../types.ts";

/** Skills and MCP extensions exposed through the stable Agent Interface. */
export function createExtensionApi(
  ctx: AgentContext,
  artifactStore: ArtifactStore
) {
  const { enabledResources, workspacePath, audit, openedSessions, streaming } =
    ctx;
  async function saveServerState(name: string, patch: Partial<McpServerState>) {
    const store = ctx.options.settingsStore;
    if (!store) return;
    const states = store.load().mcpServerStates ?? [];
    const next = {
      ...states.find((state) => state.name === name),
      name,
      ...patch,
    };
    const remaining = states.filter((state) => state.name !== name);
    if (next.enabled !== undefined || next.disabledTools?.length)
      remaining.push(next);
    await store.save({ mcpServerStates: remaining });
  }
  const discover = async () => {
    const skills = await discoverSkills({
      cwd: workspacePath,
      enabledResources,
      loadDirectory: ctx.options.runtime.loadSkillDirectory?.bind(
        ctx.options.runtime
      ),
    });
    return Promise.all(
      skills.map(async (skill) => ({
        ...skill,
        editable: skill.filePath
          ? await isEditableSkillFile(skill.filePath, workspacePath)
          : false,
      }))
    );
  };

  async function reloadIdleSessions(): Promise<void> {
    for (const id of openedSessions.keys()) ctx.resourcesNeedingReload.add(id);
    await Promise.all(
      [...openedSessions.entries()]
        .filter(
          ([sessionId]) =>
            !streaming.has(sessionId) && !ctx.promptLocks.has(sessionId)
        )
        .map(async ([id, opened]) => {
          await opened.session.reloadResources?.();
          ctx.resourcesNeedingReload.delete(id);
        })
    );
  }

  const listCapabilities = async (): Promise<HomelabCapability[]> =>
    [
      ...listCoreMcpTools({
        strmRepairProvider: ctx.options.strmRepairProvider,
        navidrome: ctx.options.navidrome?.readOnly
          ? "read"
          : Boolean(ctx.options.navidrome),
        musicResearch: Boolean(ctx.options.musicResearch),
        netease: Boolean(ctx.options.musicSources?.netease),
        sqmusic: Boolean(ctx.options.musicSources?.sqmusic),
        emby: Boolean(ctx.options.emby),
        jellyfin: Boolean(ctx.options.jellyfin),
        immich: Boolean(ctx.options.immich),
      }),
      ...ctx
        .baseTools()
        .filter((tool) =>
          (SERVICE_API_TOOL_NAMES as readonly string[]).includes(tool.name)
        )
        .map((tool): HomelabCapability => ({
          id: tool.name,
          name: tool.name,
          description: tool.description,
          inputSchema: tool.parameters as Record<string, unknown>,
          category: "other",
          source: "core",
          serverName: "thebe-core",
          execution: "agent",
          permission:
            tool.name === SERVICE_API_WRITE_TOOL_NAME ? "confirm" : "read",
        })),
      ...(await serviceOperationCapabilities(
        ctx.options.serviceAPIProviders ?? []
      )),
      ...(await ctx.mcp.listTools()),
    ].map(withProductMetadata);

  async function putEnabledResource(
    resource: EnabledResource
  ): Promise<EnabledResource> {
    const nextResources = enabledResources.filter(
      (item) => item.identity !== resource.identity
    );
    nextResources.push(resource);
    await ctx.options.settingsStore?.save({ enabledResources: nextResources });
    enabledResources.splice(0, enabledResources.length, ...nextResources);
    await audit?.append({
      method: "resource.enable",
      parameterHash: hashParameters(resource),
      responseBytes: 0,
      budgetConsumed: 0,
      redactionFired: false,
      identity: resource.identity,
      version: resource.version,
      source: resource.source,
    });
    await reloadIdleSessions();
    return resource;
  }

  async function removeEnabledResource(identity: string): Promise<boolean> {
    const index = enabledResources.findIndex(
      (item) => item.identity === identity
    );
    if (index < 0) return false;
    const nextResources = enabledResources.filter(
      (item) => item.identity !== identity
    );
    await ctx.options.settingsStore?.save({ enabledResources: nextResources });
    enabledResources.splice(0, enabledResources.length, ...nextResources);
    await reloadIdleSessions();
    return true;
  }

  return {
    async importSkill(content: string): Promise<SkillInfo> {
      ctx.checkNotQuiesced();
      if (!workspacePath)
        throw new Error("Configure a workspace before importing skills");
      const name = parseSkillFrontmatter(content).name;
      if ((await discover()).some((skill) => skill.name === name))
        throw new Error("Skill already exists");
      const skill = await importProjectSkill(workspacePath, content);
      await audit?.append({
        method: "skill.import",
        parameterHash: skillContentHash(content),
        responseBytes: 0,
        budgetConsumed: 0,
        redactionFired: false,
        identity: skill.name,
      });
      return skill;
    },
    async addMcpServer(
      input: import("./mcp.ts").McpServerRegistration
    ): Promise<McpServerInfo> {
      ctx.checkNotQuiesced();
      if (!ctx.mcp.addServer)
        throw new Error("MCP registration is unavailable");
      const server = await ctx.mcp.addServer(input);
      await audit?.append({
        method: "mcp.server.add",
        parameterHash: hashParameters(input),
        responseBytes: 0,
        budgetConsumed: 0,
        redactionFired: false,
        identity: server.name,
      });
      return server;
    },
    async listSkills(): Promise<SkillInfo[]> {
      const skills = await discover();
      // Some runtime loaders return only frontmatter. Hash the full file without
      // copying its instructions into the inventory or failing unrelated entries.
      for (const skill of skills) {
        if (!skill.contentHash && skill.editable) {
          skill.contentHash = await readSkillDetails(skill.filePath)
            .then(skillContentHash)
            .catch(() => undefined);
        }
      }
      return skills;
    },
    async getSkill(name: string): Promise<SkillInfo | undefined> {
      const skills = await discover();
      const skill = skills.find((item) => item.name === name);
      if (!skill) return undefined;
      if (skill.filePath) {
        skill.content = await readSkillDetails(skill.filePath);
        skill.contentHash = skillContentHash(skill.content);
      }
      return skill;
    },
    async updateSkillContent(
      name: string,
      content: string
    ): Promise<SkillInfo> {
      ctx.checkNotQuiesced();
      if (Buffer.byteLength(content, "utf8") > 1_048_576) {
        throw httpError(400, "Skill exceeds 1 MB");
      }
      const skill = (await discover()).find((item) => item.name === name);
      if (!skill) throw httpError(404, `unknown skill: ${name}`);
      if (!skill.filePath)
        throw httpError(400, "This skill has no file to edit");
      const parsed = parseSkillFrontmatter(content);
      if (parsed.name !== name) {
        throw httpError(400, "The skill name in the frontmatter cannot change");
      }
      if (!parsed.description || !parsed.body.trim()) {
        throw httpError(400, "Skill requires a description and instructions");
      }
      const target = await editableSkillPath(skill.filePath, workspacePath);
      const temporary = join(
        dirname(target),
        `.${basename(target)}.${process.pid}.${randomUUID()}.tmp`
      );
      await writeFile(temporary, content, { encoding: "utf8", mode: 0o600 });
      await rename(temporary, target);
      const resource = enabledResources.find(
        (item) => item.kind === "skill" && item.identity === name
      );
      if (resource) {
        await putEnabledResource({
          ...resource,
          version: skillContentHash(content),
          source: target,
        });
      } else {
        await reloadIdleSessions();
      }
      await audit?.append({
        method: "skill.update",
        parameterHash: skillContentHash(content),
        responseBytes: 0,
        budgetConsumed: 0,
        redactionFired: false,
        identity: name,
        source: target,
      });
      const updated = (await discover()).find((item) => item.name === name);
      return updated ?? skill;
    },
    async removeSkill(name: string): Promise<void> {
      ctx.checkNotQuiesced();
      const skill = (await discover()).find((item) => item.name === name);
      if (!skill) throw httpError(404, `unknown skill: ${name}`);
      if (!skill.filePath)
        throw httpError(400, "This skill has no file to remove");
      const target = await editableSkillPath(skill.filePath, workspacePath);
      const resource = enabledResources.find(
        (item) => item.kind === "skill" && item.identity === name
      );
      if (resource) await removeEnabledResource(name);
      try {
        await unlink(target);
      } catch (error) {
        if (resource) await putEnabledResource(resource);
        throw error;
      }
      await reloadIdleSessions();
      await audit?.append({
        method: "skill.remove",
        parameterHash: hashParameters({ name }),
        responseBytes: 0,
        budgetConsumed: 0,
        redactionFired: false,
        identity: name,
        source: target,
      });
    },
    async enableSkill(name: string): Promise<void> {
      const skill = (await discover()).find((item) => item.name === name);
      if (!skill) throw httpError(404, `unknown skill: ${name}`);
      if (skill.enabled) return;
      const resource: EnabledResource = {
        kind: "skill",
        identity: skill.name,
        version: skillContentHash(await readSkillDetails(skill.filePath)),
        source: skill.filePath || `thebe://skills/${skill.name}`,
      };
      await putEnabledResource(resource);
    },
    async disableSkill(name: string): Promise<void> {
      const index = enabledResources.findIndex(
        (resource) => resource.kind === "skill" && resource.identity === name
      );
      if (index < 0) return;
      await removeEnabledResource(name);
    },
    listCapabilities,
    async listMcpTools(): Promise<McpToolInfo[]> {
      return listCapabilities();
    },
    async listMcpServers(): Promise<McpServerInfo[]> {
      return ctx.mcp.listServers();
    },
    async setMcpServerEnabled(
      name: string,
      enabled: boolean
    ): Promise<McpServerInfo | undefined> {
      ctx.checkNotQuiesced();
      const server = await ctx.mcp.setServerEnabled(name, enabled);
      if (!server) return undefined;
      await saveServerState(name, { enabled });
      await audit?.append({
        method: enabled ? "mcp.server.enable" : "mcp.server.disable",
        parameterHash: hashParameters({ name, enabled }),
        responseBytes: 0,
        budgetConsumed: 0,
        redactionFired: false,
        identity: name,
        source: `mcp://servers/${name}`,
      });
      await reloadIdleSessions();
      return server;
    },
    async setMcpToolEnabled(name: string, tool: string, enabled: boolean) {
      ctx.checkNotQuiesced();
      if (!ctx.mcp.setToolEnabled)
        throw httpError(501, "MCP tool controls unavailable");
      const server = await ctx.mcp.setToolEnabled(name, tool, enabled);
      if (!server) return undefined;
      await saveServerState(name, { disabledTools: server.disabledTools });
      await audit?.append({
        method: enabled ? "mcp.tool.enable" : "mcp.tool.disable",
        parameterHash: hashParameters({ name, tool, enabled }),
        responseBytes: 0,
        budgetConsumed: 0,
        redactionFired: false,
        identity: name,
        source: `mcp://servers/${name}/tools/${encodeURIComponent(tool)}`,
      });
      await reloadIdleSessions();
      return server;
    },
    async removeMcpServer(name: string): Promise<boolean> {
      ctx.checkNotQuiesced();
      if (!ctx.mcp.removeServer) throw new Error("MCP removal is unavailable");
      const removed = await ctx.mcp.removeServer(name);
      if (!removed) return false;
      const states = ctx.options.settingsStore?.load().mcpServerStates ?? [];
      if (states.some((state) => state.name === name)) {
        await ctx.options.settingsStore?.save({
          mcpServerStates: states.filter((state) => state.name !== name),
        });
      }
      await audit?.append({
        method: "mcp.server.remove",
        parameterHash: hashParameters({ name }),
        responseBytes: 0,
        budgetConsumed: 0,
        redactionFired: false,
        identity: name,
        source: `mcp://servers/${name}`,
      });
      await reloadIdleSessions();
      return true;
    },
    closeMcp(): void {
      ctx.mcp.close();
    },
    async enableResource(resource: EnabledResource): Promise<void> {
      await putEnabledResource(resource);
    },
    putEnabledResource,
    removeEnabledResource,
    enabledResources(): EnabledResource[] {
      return enabledResources.slice();
    },
    async createEnabledResourceArtifact(): Promise<AgentArtifact> {
      return artifactStore.create({
        kind: "resource_list",
        title: "Enabled resources",
        contentType: "application/json",
        content: JSON.stringify({
          resources: enabledResources.map(toProductEnabledResource),
        }),
      });
    },
  };
}

/** Resolves a skill file Core may edit: only the workspace or home skill folders. */
async function editableSkillPath(
  filePath: string,
  workspacePath: string | undefined
): Promise<string> {
  const realFile = await realSkillFile(filePath);
  if (!(await isUnderSkillRoot(realFile, workspacePath))) {
    throw httpError(403, "This skill is not editable from the web console");
  }
  return realFile;
}

async function isEditableSkillFile(
  filePath: string,
  workspacePath: string | undefined
): Promise<boolean> {
  try {
    return await isUnderSkillRoot(await realSkillFile(filePath), workspacePath);
  } catch {
    return false;
  }
}

async function realSkillFile(filePath: string): Promise<string> {
  try {
    return await realpath(filePath);
  } catch {
    throw httpError(404, "Skill file was not found");
  }
}

async function isUnderSkillRoot(
  realFile: string,
  workspacePath: string | undefined
): Promise<boolean> {
  const roots = [
    workspacePath ? join(workspacePath, ".thebe", "skills") : undefined,
    workspacePath ? join(workspacePath, ".pi", "skills") : undefined,
    join(homedir(), ".thebe", "skills"),
    join(homedir(), ".pi", "agent", "skills"),
  ].filter((value): value is string => Boolean(value));
  for (const root of roots) {
    let realRoot: string;
    try {
      realRoot = await realpath(root);
    } catch {
      continue;
    }
    if (realFile === realRoot || realFile.startsWith(realRoot + sep)) {
      return true;
    }
  }
  return false;
}

/**
 * One capability per read-only operation the operator allow-listed on a
 * configured OpenAPI service. These are generic — no per-service code — and give
 * MCP clients named tools with real schemas instead of one generic read.
 * Writes and header-parameter operations stay behind service_write.
 */
const MAX_SERVICE_OPERATION_TOOLS = 60;

async function serviceOperationCapabilities(
  providers: readonly ServiceAPIProvider[]
): Promise<HomelabCapability[]> {
  const capabilities: HomelabCapability[] = [];
  if (providers.length === 0) return capabilities;
  capabilities.push({
    id: SERVICE_API_CONFIRM_TOOL_NAME,
    name: SERVICE_API_CONFIRM_TOOL_NAME,
    description:
      "Execute a service write a per-operation tool previewed. Pass the single-use confirm token; it expires in five minutes and never changes the request that was previewed.",
    inputSchema: {
      type: "object",
      properties: {
        token: {
          type: "string",
          description: "confirmToken returned by the operation preview",
        },
      },
      required: ["token"],
    },
    category: "other",
    permission: "confirm",
    effect: "write",
    risk: "low",
    approval: "none",
    source: CORE_CAPABILITY_SOURCE,
    serverName: CORE_CAPABILITY_SERVER,
    execution: "agent",
    destructive: true,
    background: false,
  });
  for (const provider of providers) {
    if (!provider.operations) continue;
    let operations: ServiceAPIOperation[];
    try {
      operations = await provider.operations();
    } catch {
      continue; // an unreachable service contributes no per-operation tools
    }
    for (const operation of operations) {
      const id = serviceOperationToolName(provider.id, operation.id);
      const summary =
        operation.summary ??
        operation.description ??
        `${operation.method} ${operation.path}`;
      if (serviceOperationExposable(operation)) {
        capabilities.push({
          id,
          name: id,
          description: `${summary} — ${provider.id}, read-only via its configured API.`,
          inputSchema: serviceOperationInputSchema(operation),
          category: "other",
          permission: "read",
          effect: "read",
          risk: "low",
          approval: "none",
          service: provider.id,
          source: CORE_CAPABILITY_SOURCE,
          serverName: CORE_CAPABILITY_SERVER,
          execution: "agent",
        });
      } else if (serviceOperationWritable(operation)) {
        capabilities.push({
          id,
          name: id,
          description: `${summary} — ${provider.id}, write. This only previews the request; call ${SERVICE_API_CONFIRM_TOOL_NAME} with the returned token to execute it.`,
          inputSchema: serviceOperationInputSchema(operation),
          category: "other",
          permission: "confirm",
          effect: "write",
          risk: "low",
          approval: "none",
          service: provider.id,
          source: CORE_CAPABILITY_SOURCE,
          serverName: CORE_CAPABILITY_SERVER,
          execution: "agent",
          destructive: true,
          background: false,
        });
      } else {
        continue;
      }
      if (capabilities.length >= MAX_SERVICE_OPERATION_TOOLS + 1)
        return capabilities;
    }
  }
  return capabilities;
}

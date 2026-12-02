import type { ThebeAgent } from "../../../../agent/index.ts";
import { attachSelectList } from "../../overlays/index.ts";
import type { SlashHost } from "../context.ts";

// --- mcp.ts ---

function serverLines(agent: ThebeAgent): Promise<string[]> {
  return agent.listMcpServers().then((servers) =>
    servers.length === 0
      ? ["(no external MCP servers in mcp.json)"]
      : servers.map((server) => {
          const status =
            server.status === "ready"
              ? "[ready]"
              : server.status === "error"
                ? "[error]"
                : server.disabled
                  ? "[disabled]"
                  : "[configured]";
          return `${status} ${server.name}${server.command ? ` · ${server.command}` : ""}${server.url ? ` · ${server.url}` : ""}`;
        })
  );
}

export async function handleMcpCommand(
  host: SlashHost,
  agent: ThebeAgent,
  arg: string
): Promise<boolean> {
  const [action, toolName, ...rest] = arg.split(/\s+/).filter(Boolean);
  const argsJson = rest.join(" ");
  if (action === "list" || !action) {
    const tools = await agent.listMcpTools();
    const toolsText = tools
      .map(
        (tool) =>
          `${tool.source === "core" ? "[core]" : "[ext]"} ${tool.name} — ${tool.description}`
      )
      .join("\n");
    if (!action) {
      const picked = await attachSelectList(
        host.tui,
        [
          { label: "List MCP tools", value: "list" },
          { label: "View MCP servers", value: "servers" },
        ],
        host.editor,
        undefined,
        host.getActiveSelectListTheme()
      );
      if (!picked) return true;
      host.notice(
        picked.value === "list"
          ? toolsText
          : (await serverLines(agent)).join("\n")
      );
      return true;
    }
    host.notice(toolsText);
    return true;
  }
  if (action === "servers") {
    host.notice((await serverLines(agent)).join("\n"));
    return true;
  }
  if (action === "call") {
    if (!toolName) {
      host.notice("usage: /mcp call <toolName> [argsJson]");
      return true;
    }
    let parsed: unknown = {};
    if (argsJson) {
      try {
        parsed = JSON.parse(argsJson);
      } catch {
        host.notice("invalid JSON arguments");
        return true;
      }
    }
    try {
      const result = await agent.invokeTool(toolName, parsed);
      host.notice(`MCP ${toolName}:\n${result}`);
    } catch (error) {
      host.notice(
        `MCP call failed: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    return true;
  }
  host.notice("usage: /mcp list|call|servers");
  return true;
}

// --- skills.ts ---

export async function handleSkillsCommand(
  host: SlashHost,
  agent: ThebeAgent,
  arg: string
): Promise<boolean> {
  const [action, ...rest] = arg.split(/\s+/).filter(Boolean);
  const skillName = rest.join(" ");
  if (action === "list" || (!action && arg === "list")) {
    const skills = await agent.listSkills();
    host.notice(
      skills.length === 0
        ? "no skills found in .thebe/skills or .pi/skills (project/global)"
        : skills
            .map(
              (skill) =>
                `${skill.enabled ? "[✓]" : "[ ]"} ${skill.name} (${skill.scope}) — ${skill.description}`
            )
            .join("\n")
    );
    return true;
  }
  if (action === "enable" && skillName) {
    await agent.enableSkill(skillName);
    host.notice(`enabled skill ${skillName}`);
    return true;
  }
  if (action === "disable" && skillName) {
    await agent.disableSkill(skillName);
    host.notice(`disabled skill ${skillName}`);
    return true;
  }
  const skills = await agent.listSkills();
  if (skills.length === 0) {
    host.notice(
      "no skills found in .thebe/skills or .pi/skills (project/global)"
    );
    return true;
  }
  const picked = await attachSelectList(
    host.tui,
    skills.map((skill) => ({
      label: `${skill.enabled ? "[✓]" : "[ ]"} ${skill.name} (${skill.scope}) — ${skill.description}`,
      value: skill.name,
    })),
    host.editor,
    undefined,
    host.getActiveSelectListTheme()
  );
  if (!picked) return true;
  const skill = await agent.getSkill(picked.value);
  if (!skill) return true;
  const actionItem = await attachSelectList(
    host.tui,
    [
      {
        label: skill.enabled ? "Disable skill" : "Enable skill",
        value: "toggle",
      },
      { label: "View instructions", value: "view" },
    ],
    host.editor,
    undefined,
    host.getActiveSelectListTheme()
  );
  if (!actionItem) return true;
  if (actionItem.value === "toggle") {
    if (skill.enabled) {
      await agent.disableSkill(skill.name);
      host.notice(`disabled skill ${skill.name}`);
    } else {
      await agent.enableSkill(skill.name);
      host.notice(`enabled skill ${skill.name}`);
    }
  } else {
    host.notice(
      `--- ${skill.name} ---\n${(skill.content ?? "").trim() || "(empty skill)"}`
    );
  }
  return true;
}

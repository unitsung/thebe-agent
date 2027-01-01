import type { EnabledResource } from "../runtime/index.ts";
import type { SkillInfo } from "./skills.ts";
import type { HomelabCapability, McpServerInfo } from "./mcp.ts";
import { withProductMetadata } from "./mcp.ts";

export type ProductSkill = {
  name: string;
  description: string;
  scope: SkillInfo["scope"];
  enabled: boolean;
  editable: boolean;
};

export function toProductSkill(skill: SkillInfo): ProductSkill {
  return {
    name: skill.name,
    description: skill.description,
    scope: skill.scope,
    enabled: skill.enabled,
    editable: skill.editable === true,
  };
}

export function toProductCapability(
  capability: HomelabCapability
): HomelabCapability {
  return withProductMetadata(capability);
}

// Credentials also occur in legacy file URLs and signed query strings.
function mcpDisplayUrl(value: string | undefined) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url.origin + url.pathname;
  } catch {
    return undefined;
  }
}

export function toProductMcpServer(server: McpServerInfo): McpServerInfo {
  return {
    name: server.name,
    configSource: server.configSource,
    removable: server.removable,
    command: server.command,
    url: mcpDisplayUrl(server.url),
    service: server.service,
    category: server.category,
    permission: server.permission,
    status: server.status,
    exposure: server.exposure,
    disabled: server.disabled,
    disabledTools: server.disabledTools,
  };
}

export function toProductEnabledResource(
  resource: EnabledResource
): EnabledResource {
  return {
    identity: resource.identity,
    version: resource.version,
    source: resource.source,
    kind: resource.kind,
  };
}

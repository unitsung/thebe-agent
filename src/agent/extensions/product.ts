import type { EnabledResource } from "../runtime/index.ts";
import type { SkillInfo } from "./skills.ts";
import type { HomelabCapability, McpServerInfo } from "./mcp.ts";
import { mainChatMcpExposure, withProductMetadata } from "./mcp.ts";

const sharedSkills = new Set([
  "library-lookup",
  "navidrome-recommend",
  "photo-find",
]);
const projectSkills = new Set([
  ...sharedSkills,
  "container-triage",
  "download-monitor",
  "media-acquire",
]);

export type ProductSkill = {
  name: string;
  description: string;
  scope: SkillInfo["scope"];
  enabled: boolean;
  editable: boolean;
  contentHash?: string;
  version?: string;
  sourceUrl?: string;
  title?: string;
  kind?: "expert";
  clientSync: {
    ios: "preview" | "unsupported";
    releaseVerification: "unverified";
  };
};

export function toProductSkill(skill: SkillInfo): ProductSkill {
  // A familiar path is a reference to upstream documentation, not proof of origin.
  const projectCopy =
    skill.scope === "project" &&
    projectSkills.has(skill.name) &&
    skill.filePath
      .replaceAll("\\", "/")
      .endsWith("/.thebe/skills/" + skill.name + "/SKILL.md");
  return {
    name: skill.name,
    description: skill.description,
    scope: skill.scope,
    enabled: skill.enabled,
    editable: skill.editable === true,
    contentHash: skill.contentHash,
    version: skill.contentHash ? "sha256:" + skill.contentHash : undefined,
    sourceUrl: projectCopy
      ? "https://github.com/unitsung/thebe-agent/blob/main/.thebe/skills/" +
        skill.name +
        "/SKILL.md"
      : skill.origin,
    title: skill.title,
    kind: skill.kind,
    clientSync: {
      ios:
        projectCopy && sharedSkills.has(skill.name) && skill.contentHash
          ? "preview"
          : "unsupported",
      releaseVerification: "unverified",
    },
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

function mcpAvailability(server: McpServerInfo) {
  if (server.disabled || server.status === "disabled")
    return { state: "unavailable", reason: "disabled" };
  if (server.exposure === "hidden")
    return { state: "unavailable", reason: "hidden" };
  const probe = server.discovery;
  if (!probe) return { state: "needs_connection", reason: "not_checked" };
  if (Date.now() - probe.checkedAt > 60_000)
    return { state: "needs_connection", reason: "stale" };
  if (probe.state === "failed")
    return { state: "needs_connection", reason: "discovery_failed" };
  if (probe.state !== "discovered")
    return { state: "unavailable", reason: probe.state };
  return {
    state: mainChatMcpExposure(server.exposure) ? "chat" : "background",
    reason: "discovered",
  };
}

export function toProductMcpServer(server: McpServerInfo) {
  return {
    availability: mcpAvailability(server),
    discovery: server.discovery && {
      checkedAt: server.discovery.checkedAt,
      state: server.discovery.state,
      toolCount: server.discovery.toolCount,
    },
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

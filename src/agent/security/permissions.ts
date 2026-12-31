import {
  PERMISSION_REMEMBER_SCOPES,
  type PermissionRememberScope,
  TOOLS_REQUIRING_APPROVAL,
  type PermissionRequest,
  type PermissionPreflightDecision,
} from "../runtime/interface.ts";
import { permissionRisk, summarizeArgs } from "./redaction.ts";
import type { PendingPermission } from "./permission-control.ts";
import { NETWORK_PERMISSION_TOOL } from "./network-policy.ts";
import { hashParameters } from "./audit-log.ts";
import { NAVIDROME_WRITE_TOOL_NAMES } from "../capabilities/navidrome.ts";
import { SERVICE_API_WRITE_TOOL_NAME } from "../capabilities/service-api.ts";
import { realpath } from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  relative,
  resolve,
  sep,
} from "node:path";

// --- pending-permission.ts ---

export type ProductPendingPermission = {
  id: string;
  sessionId: string;
  toolName: string;
  title: string;
  reason?: string;
  input?: unknown;
  argsSummary?: string;
  requestedAt: string;
  rememberScopes: PermissionRememberScope[];
  risk?: "high" | "standard";
};

export function toProductPendingPermission(
  pending: PendingPermission
): ProductPendingPermission {
  const request = pending.request;
  const argsSummary = request.argsSummary ?? summarizeArgs(request.args);
  let input: unknown;
  try {
    input = JSON.parse(argsSummary) as unknown;
  } catch {
    input = argsSummary;
  }
  const risk = request.risk ?? permissionRisk(request.toolName);
  const network = request.toolName === NETWORK_PERMISSION_TOOL;
  const host = networkHost(request.args) ?? argsSummary;
  return {
    id: request.permissionId,
    sessionId: pending.thebeSessionId ?? "",
    toolName: request.toolName,
    title: network ? `Allow ${host}` : `Approve ${request.toolName}`,
    reason: network
      ? "This sandboxed command wants a host that is not allowed yet. Remember keeps the host for later commands."
      : risk === "high"
        ? "High-risk tool requires confirmation"
        : undefined,
    input,
    argsSummary,
    requestedAt: pending.requestedAt,
    rememberScopes:
      request.oneShot || request.noRemember
        ? []
        : network
          ? ["request"]
          : [...PERMISSION_REMEMBER_SCOPES],
    risk,
  };
}

function networkHost(args: unknown): string | undefined {
  if (!args || typeof args !== "object") return undefined;
  const host = (args as { host?: unknown }).host;
  return typeof host === "string" && host.trim() ? host.trim() : undefined;
}

// --- remembered-permissions.ts ---

export function isHighRiskTool(
  toolName: string,
  risk?: PermissionRequest["risk"]
): boolean {
  return (
    risk === "high" ||
    (TOOLS_REQUIRING_APPROVAL as readonly string[]).includes(toolName) ||
    (NAVIDROME_WRITE_TOOL_NAMES as readonly string[]).includes(toolName) ||
    toolName === SERVICE_API_WRITE_TOOL_NAME
  );
}

/**
 * Persist key for a remember decision. High-risk tools (bash/write/edit)
 * are scoped to the argument hash for both allow and deny so one `ls`
 * allow cannot authorize `rm -rf`. A tool-wide key is only written when the
 * user explicitly chooses the session-wide option (or patches that metadata).
 * Conversation-wide decisions use `*` and are checked after exact and
 * tool-wide rules, so a narrower deny still wins.
 */
export function rememberedPermissionKey(
  request: Pick<PermissionRequest, "toolName" | "args" | "risk">,
  response: "allow" | "deny",
  scope: PermissionRememberScope = "request"
): string {
  if (scope === "conversation") {
    return "*";
  }
  if (scope === "tool") {
    return request.toolName;
  }
  if (isHighRiskTool(request.toolName, request.risk)) {
    return `${request.toolName}:${hashParameters(request.args ?? {})}`;
  }
  void response;
  return request.toolName;
}

export function rememberedDecision(
  map: Record<string, "allow" | "deny"> | undefined,
  request: Pick<PermissionRequest, "toolName" | "args" | "risk">
): "allow" | "deny" | undefined {
  if (!map) {
    return undefined;
  }
  // Native runtimes may ask approval without exposing arguments. For a
  // high-risk tool, `{}` is not an identity for a request, so a remembered
  // request-level decision must not become a tool-wide decision.
  const scoped =
    request.args === undefined && isHighRiskTool(request.toolName, request.risk)
      ? undefined
      : map[`${request.toolName}:${hashParameters(request.args ?? {})}`];
  if (scoped) {
    return scoped;
  }
  const wide = map[request.toolName];
  if (wide) {
    return wide;
  }
  const conversation = map["*"];
  if (conversation) {
    return conversation;
  }
  return undefined;
}

// --- workspace-policy.ts ---

/** Read-only Pi tools whose path arguments are governed by the workspace boundary. */
export const WORKSPACE_READ_TOOLS = ["read", "ls", "find", "grep"] as const;

function isWorkspaceReadTool(toolName: string): boolean {
  return (WORKSPACE_READ_TOOLS as readonly string[]).includes(toolName);
}

function requestPath(request: PermissionRequest): string | undefined {
  if (!request.args || typeof request.args !== "object") return undefined;
  const args = request.args as Record<string, unknown>;
  const value = args.path;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function isInside(candidate: string, root: string): boolean {
  const relativePath = relative(root, candidate);
  return (
    relativePath === "" ||
    (!relativePath.startsWith("..") && !isAbsolute(relativePath))
  );
}

/**
 * Whether a tool may change `rawPath` without asking under `acceptEdits`: it resolves, through
 * symlinks, to a place inside the workspace and not into `.git`, which Codex's workspace-write
 * sandbox also keeps read-only. A file that does not exist yet is judged by its nearest existing
 * parent.
 */
export async function isAutoEditablePath(
  workspacePath: string,
  rawPath: string
): Promise<boolean> {
  const root = await realpath(resolve(workspacePath)).catch(() =>
    resolve(workspacePath)
  );
  let existing = resolve(root, rawPath);
  const rest: string[] = [];
  for (;;) {
    const real = await realpath(existing).catch(() => undefined);
    if (real) {
      existing = real;
      break;
    }
    const parent = dirname(existing);
    if (parent === existing) return false;
    rest.unshift(basename(existing));
    existing = parent;
  }
  const target = resolve(existing, ...rest);
  if (!isInside(target, root)) return false;
  return !relative(root, target).split(sep).includes(".git");
}

export function createWorkspaceAccessPolicy(workspacePath: string): {
  workspacePath: string;
  preflight(request: PermissionRequest): Promise<PermissionPreflightDecision>;
} {
  const root = resolve(workspacePath);

  return {
    workspacePath: root,
    async preflight(request): Promise<PermissionPreflightDecision> {
      if (!isWorkspaceReadTool(request.toolName)) return "ask";
      if (
        !request.args ||
        typeof request.args !== "object" ||
        Array.isArray(request.args)
      ) {
        return "ask";
      }

      const rawPath = requestPath(request);
      if (request.toolName === "read" && rawPath === undefined) return "ask";
      const canonicalRoot = await realpath(root).catch(() => root);
      const candidate = resolve(canonicalRoot, rawPath ?? ".");
      // Resolve existing symlinks so a path that looks in-workspace cannot
      // silently jump outside the configured boundary.
      const canonical = await realpath(candidate).catch(() => candidate);
      if (!isInside(canonical, canonicalRoot)) return "ask";

      return "allow";
    },
  };
}

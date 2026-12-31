import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import type { CreateThebeAgentOptions } from "../interface.ts";
import type { createPromptTurns } from "../conversation/prompt-runner.ts";
import type {
  SessionState,
  OpenedSession,
} from "../conversation/sessions/state.ts";
import type {
  EnabledResource,
  PermissionMode,
  PermissionPreflightDecision,
  PermissionRequest,
} from "../runtime/index.ts";
import type { TicketMandate } from "../orchestration/tickets/types.ts";
import {
  isUnattended,
  mandateAllows,
  mandateRefusal,
} from "../orchestration/tickets/mandate.ts";
import {
  serviceCallContext,
  SERVICE_API_OPERATION_PREFIX,
  SERVICE_API_WRITE_TOOL_NAME,
} from "../capabilities/service-api.ts";
import { hashParameters, type createAuditLog } from "./audit-log.ts";
import { commandGuardPreflight } from "./commands/command-risk.ts";
import { reviewEvidence, reviewPermission } from "./permission-review.ts";
import type { createTokenUsage } from "../observability/usage/tokens.ts";
import { buildIsolationReport } from "./isolation.ts";
import { resolveHostSecurity } from "./host-security.ts";
import { createPermissionControl } from "./permission-control.ts";
import {
  createWorkspaceAccessPolicy,
  toProductPendingPermission,
  WORKSPACE_READ_TOOLS,
} from "./permissions.ts";
import {
  acceptEditsApproves,
  fullAccessPresetAllowed,
  remoteBashAllowed as remoteBashHostAllowed,
  mcpWritesAllowed as mcpWritesHostAllowed,
  mcpWritesNeedApproval as mcpWritesHostNeedApproval,
} from "./session-policies.ts";

function createCommandPolicy(
  workspacePath: string | undefined,
  runtimeId: string,
  enabledResources: readonly EnabledResource[]
) {
  const workspaceAccess = workspacePath
    ? createWorkspaceAccessPolicy(workspacePath)
    : undefined;
  const hostSecurity = resolveHostSecurity();
  const guard = {
    workspacePath,
    allowGlobalEscapes: hostSecurity.workspaceEscapes,
    dockerGuard: hostSecurity.dockerGuard,
  };
  let sandboxChecked: { at: number; enforced: boolean } | undefined;
  function sandboxEnforced(): boolean {
    if (resolveHostSecurity().sandboxMode !== "os") return false;
    const now = Date.now();
    if (!sandboxChecked || now - sandboxChecked.at > 60_000) {
      const { sandbox } = buildIsolationReport({
        workspacePath,
        runtimeId,
      });
      sandboxChecked = {
        at: now,
        enforced: sandbox.enforced && !sandbox.fallback,
      };
    }
    return sandboxChecked.enforced;
  }

  const preflight = async (
    request: PermissionRequest,
    fullAccess = false
  ): Promise<PermissionPreflightDecision> => {
    if (
      request.toolName === "read" &&
      request.args &&
      typeof request.args === "object"
    ) {
      const path = (request.args as { path?: unknown }).path;
      if (typeof path === "string") {
        const candidate = await realpath(
          resolve(workspacePath ?? process.cwd(), path)
        ).catch(() => undefined);
        for (const resource of enabledResources) {
          if (resource.kind !== "skill") continue;
          const selected = await realpath(resource.source).catch(
            () => undefined
          );
          if (candidate && candidate === selected) return "allow";
        }
      }
    }
    if (hostSecurity.commandGuard && !fullAccess) {
      const guarded = commandGuardPreflight(
        request.toolName,
        request.args,
        guard
      );
      if (guarded) return guarded;
    }
    return workspaceAccess ? workspaceAccess.preflight(request) : "ask";
  };
  return {
    preflight,
    needsHuman: (request: PermissionRequest) =>
      hostSecurity.commandGuard &&
      commandGuardPreflight(request.toolName, request.args, guard) !==
        undefined,
    autoApprove: (request: PermissionRequest) =>
      acceptEditsApproves(request, {
        workspacePath,
        sandboxEnforced,
        commandGuard: hostSecurity.commandGuard,
        guard,
      }),
    // A remote command has no interactive prompt. Refuse even when the guard would ask.
    remoteCommandDecision: (command: string): "allow" | "deny" =>
      commandGuardPreflight("bash", { command }, guard) ? "deny" : "allow",
  };
}

export function createSessionPermissions(input: {
  options: Pick<
    CreateThebeAgentOptions,
    | "runtime"
    | "permissionMode"
    | "serviceAPIProviders"
    | "remoteBashAllowed"
    | "mcpWritesAllowed"
    | "mcpWritesApproval"
  >;
  runtimeId: string;
  tokenUsage: ReturnType<typeof createTokenUsage>;
  workspacePath?: string;
  enabledResources: readonly EnabledResource[];
  state: SessionState;
  turns: Pick<
    ReturnType<typeof createPromptTurns>,
    "inspectionTurns" | "interactiveTurns"
  >;
  audit?: Pick<ReturnType<typeof createAuditLog>, "append">;
  active(): OpenedSession | undefined;
  checkNotQuiesced(): void;
}) {
  const {
    options,
    state,
    turns: { interactiveTurns, inspectionTurns },
    audit,
    checkNotQuiesced,
  } = input;
  const commands = createCommandPolicy(
    input.workspacePath,
    input.runtimeId,
    input.enabledResources
  );
  const remoteBashAllowed =
    options.remoteBashAllowed ?? remoteBashHostAllowed();
  const mcpWritesAllowed = options.mcpWritesAllowed ?? mcpWritesHostAllowed();
  // THEBE_MCP_WRITES=approval: each /mcp write waits for a person at /v1/mcp-approvals.
  const mcpWritesApproval =
    mcpWritesAllowed &&
    (options.mcpWritesApproval ?? mcpWritesHostNeedApproval());
  // Before the Ticket store is bound, no Mandate covers a write.
  let mandateLookup:
    | ((thebeSessionId: string) => Promise<TicketMandate | undefined>)
    | undefined;
  function sessionModeOf(thebeSessionId?: string): PermissionMode | undefined {
    if (!thebeSessionId) return undefined;
    const meta = state.memory.get(thebeSessionId);
    return (
      meta?.permissionMode ??
      (meta?.fullAccess === true ? "bypassPermissions" : undefined)
    );
  }

  async function lookupRemembered(
    thebeSessionId: string
  ): Promise<Record<string, "allow" | "deny"> | undefined> {
    try {
      return (await state.lookup(thebeSessionId)).rememberedPermissions;
    } catch {
      return undefined;
    }
  }

  /**
   * The same classification context the `/mcp` gate resolves for a service call: the operation's
   * method and the operator's mark. A provider tool keeps its server's own hint, which the runtime
   * applies to it; a Mandate does not cover it by name.
   */
  async function mandateCallContext(request: PermissionRequest) {
    const { toolName } = request;
    if (
      toolName !== SERVICE_API_WRITE_TOOL_NAME &&
      !toolName.startsWith(SERVICE_API_OPERATION_PREFIX)
    ) {
      return undefined;
    }
    const args =
      request.args &&
      typeof request.args === "object" &&
      !Array.isArray(request.args)
        ? (request.args as Record<string, unknown>)
        : {};
    return serviceCallContext(
      options.serviceAPIProviders ?? [],
      toolName,
      args
    );
  }

  const permissions = createPermissionControl({
    initialMode: options.permissionMode,
    onPending(pending) {
      if (!pending.thebeSessionId) return;
      const turn = interactiveTurns.get(pending.thebeSessionId);
      if (turn?.signal?.aborted) {
        permissions.rejectPendingPermission(pending.request.permissionId);
        return;
      }
      turn?.onPermissionPending?.(
        toProductPendingPermission(pending),
        pending.request.toolCallId
      );
    },
    async recordDecision(pending, result) {
      const { permissionId, toolName } = pending.request;
      await audit
        ?.append({
          method: "runtime.approval_resolved",
          subjectId: permissionId,
          sessionId: pending.thebeSessionId,
          parameterHash: hashParameters({ permissionId }),
          summary: toolName,
          source: result,
          responseBytes: 0,
          budgetConsumed: 0,
          redactionFired: false,
          result: result === "allow" ? "ok" : "denied",
        })
        .catch(() => {});
    },
    sessionMode: sessionModeOf,
    async review(sessionId, request) {
      const turn = interactiveTurns.get(sessionId);
      const intent = turn?.intent;
      const model = state.openedSessions
        .get(sessionId)
        ?.session.currentModel?.();
      if (!turn || !intent || !model || commands.needsHuman(request))
        return "ask";
      const evidence = reviewEvidence(intent, request);
      if (!evidence) return "ask";
      const verdict = await reviewPermission({
        runtime: options.runtime,
        tokenUsage: input.tokenUsage,
        model,
        evidence,
        signal: turn.signal,
      });
      if (
        interactiveTurns.get(sessionId) !== turn ||
        turn.signal?.aborted ||
        state.abortRequested.has(sessionId)
      )
        return "deny";
      if (
        turn.intent !== intent ||
        reviewEvidence(intent, request) !== evidence
      )
        return "ask";
      await audit
        ?.append({
          method: "runtime.permission_review",
          subjectId: request.permissionId,
          sessionId,
          parameterHash: hashParameters(request.args),
          summary: request.toolName,
          source: verdict,
          responseBytes: 0,
          budgetConsumed: 0,
          redactionFired: false,
          result: verdict === "deny" ? "denied" : "ok",
        })
        .catch(() => {});
      return verdict;
    },
    autoApprove: commands.autoApprove,
    mandateAllows: async (thebeSessionId, request) =>
      mandateAllows(
        await mandateLookup?.(thebeSessionId),
        request.toolName,
        request.args,
        await mandateCallContext(request)
      ),
    unattended: async (thebeSessionId) =>
      isUnattended(await mandateLookup?.(thebeSessionId)),
    mandateRefusal: async (thebeSessionId, request) =>
      mandateRefusal(
        await mandateLookup?.(thebeSessionId),
        request.toolName,
        request.args,
        await mandateCallContext(request)
      ),
    preflight: commands.preflight,
    workspaceReadTools: WORKSPACE_READ_TOOLS,
    lookupRemembered,
    active: input.active,
    openedSessions: state.openedSessions,
    lookup: state.lookup,
    persist: state.persist,
    updateMeta: state.updateMeta,
    touchMeta: state.touchMeta,
  });
  function setPermissionMode(value: PermissionMode): void {
    permissions.setPermissionMode(value);
    for (const turn of inspectionTurns.values()) turn.clear();
  }

  /**
   * Set the permission mode of one session, or return it to the host's default with `undefined`.
   * The mode belongs to the single session and never changes the host default, so schedules,
   * background goals, subagents and `/mcp` callers are unaffected.
   */
  async function setSessionPermissionMode(
    thebeSessionId: string,
    mode: PermissionMode | undefined
  ): Promise<{
    thebeSessionId: string;
    mode: PermissionMode;
  }> {
    checkNotQuiesced();
    await state.updateMeta(thebeSessionId, (current) =>
      state.touchMeta({
        ...current,
        permissionMode: mode,
        fullAccess: undefined,
      })
    );
    inspectionTurns.get(thebeSessionId)?.clear();
    return { thebeSessionId, mode: mode ?? permissions.permissionMode() };
  }

  async function sessionPermissionMode(thebeSessionId: string): Promise<{
    thebeSessionId: string;
    mode: PermissionMode;
    inherited: boolean;
  }> {
    const meta = await state.lookup(thebeSessionId);
    state.memory.set(thebeSessionId, meta);
    const own = sessionModeOf(thebeSessionId);
    return {
      thebeSessionId,
      mode: own ?? permissions.permissionMode(),
      inherited: own === undefined,
    };
  }

  /** The older on/off switch for `bypassPermissions`; kept for clients that still send it. */
  async function setSessionFullAccess(
    thebeSessionId: string,
    enabled: boolean
  ): Promise<{ thebeSessionId: string; fullAccess: boolean }> {
    await setSessionPermissionMode(
      thebeSessionId,
      enabled ? "bypassPermissions" : undefined
    );
    return { thebeSessionId, fullAccess: enabled };
  }

  return {
    ...permissions,
    setPermissionMode,
    getFullAccessSupport: () => ({ allowed: fullAccessPresetAllowed() }),
    remoteBashAllowed,
    mcpWritesAllowed,
    mcpWritesApproval,
    remoteCommandDecision: commands.remoteCommandDecision,
    setSessionFullAccess,
    setSessionPermissionMode,
    sessionPermissionMode,
    setMandateLookup(lookup: NonNullable<typeof mandateLookup>) {
      mandateLookup = lookup;
    },
  };
}

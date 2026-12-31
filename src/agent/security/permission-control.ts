import type {
  PermissionPreflightDecision,
  PermissionRequest,
  PermissionMode,
} from "../runtime/index.ts";
import { rememberedDecision, rememberedPermissionKey } from "./permissions.ts";
import type { AgentSessionMeta } from "../store.ts";
import type { OpenedSession } from "../conversation/sessions/state.ts";
import { httpError, type MandateDenial } from "../types.ts";
import {
  NETWORK_PERMISSION_TOOL,
  rememberNetworkHost,
} from "./network-policy.ts";

const PERMISSION_TTL_MS = 10 * 60 * 1000;

export type PendingPermission = {
  request: PermissionRequest;
  thebeSessionId?: string;
  requestedAt: string;
  resolve: (decision: "allow" | "deny") => void;
  timer?: ReturnType<typeof setTimeout>;
};

/** Owns approval policy, remembered decisions, expiry, and pending requests. */
export function createPermissionControl(input: {
  initialMode?: PermissionMode;
  preflight(
    request: PermissionRequest,
    fullAccess?: boolean
  ): PermissionPreflightDecision | Promise<PermissionPreflightDecision>;
  workspaceReadTools: readonly string[];
  /** The mode one session has set for itself (or that the host default grants it), if any. */
  sessionMode?(thebeSessionId?: string): PermissionMode | undefined;
  /**
   * Whether `acceptEdits` may run this request without asking: the caller decides from what the
   * request does (a file write inside the workspace, a command the sandbox contains).
   */
  autoApprove?(request: PermissionRequest): Promise<boolean>;
  review?(
    sessionId: string,
    request: PermissionRequest
  ): Promise<"allow" | "ask" | "deny">;
  /**
   * Whether the Ticket this session carries out authorises the request without asking: the write is
   * inside its Mandate. A session with no Ticket, or a write outside the scope, is not allowed here and
   * falls through to the normal asking (and, for an unattended run, to an immediate refusal).
   */
  mandateAllows?(
    thebeSessionId: string,
    request: PermissionRequest
  ): Promise<boolean>;
  /**
   * Whether nobody is there to answer this session's questions: a Ticket Eval accepted on its own is
   * carried out with no person watching. Such a session is refused at once what it may not do, so the
   * work fails fast instead of waiting for an answer that will not come.
   */
  unattended?(thebeSessionId: string): Promise<boolean>;
  /**
   * Why the Ticket's Mandate refuses this call. Consulted only for an unattended session, so the
   * refusal can end the executor as blocked instead of disappearing as a tool error.
   */
  mandateRefusal?(
    thebeSessionId: string,
    request: PermissionRequest
  ): Promise<string | undefined>;
  lookupRemembered(
    thebeSessionId: string
  ): Promise<Record<string, "allow" | "deny"> | undefined>;
  active(): OpenedSession | undefined;
  openedSessions: Map<string, OpenedSession>;
  lookup(thebeSessionId: string): Promise<AgentSessionMeta>;
  persist(meta: AgentSessionMeta): Promise<void>;
  updateMeta?(
    thebeSessionId: string,
    mutator: (meta: AgentSessionMeta) => AgentSessionMeta
  ): Promise<AgentSessionMeta>;
  touchMeta(meta: AgentSessionMeta): AgentSessionMeta;
  onPending?(pending: PendingPermission): void;
  recordDecision?(
    pending: PendingPermission,
    result: "allow" | "deny" | "expired" | "cancelled"
  ): Promise<void>;
}) {
  let mode: PermissionMode = input.initialMode ?? "manual";
  const nonInteractiveRuns = new Set<string>();
  const pendingPermissions = new Map<string, PendingPermission>();
  const mandateDenials = new Map<string, MandateDenial>();

  async function noOneIsThere(
    thebeSessionId: string | undefined
  ): Promise<boolean> {
    if (!thebeSessionId) return false;
    if (nonInteractiveRuns.has(thebeSessionId)) return true;
    return (await input.unattended?.(thebeSessionId)) === true;
  }

  /**
   * A bypass the person granted their own session does not follow the work into a turn nobody is
   * watching: an unattended Ticket executor, or a background run, may still do only what its Mandate
   * covers. Without that, a host-level bypass would hand automatic work authority over every service.
   */
  async function bypassLeavesTheMandate(
    thebeSessionId: string | undefined,
    request: PermissionRequest
  ): Promise<boolean> {
    if (!thebeSessionId) return false;
    if (!(await noOneIsThere(thebeSessionId))) return false;
    const allowed = await input
      .mandateAllows?.(thebeSessionId, request)
      .catch(() => false);
    return allowed !== true;
  }

  function permissionMode(): PermissionMode {
    return mode;
  }
  function setPermissionMode(value: PermissionMode): void {
    mode = value;
  }

  function hasPendingFor(thebeSessionId: string): boolean {
    return [...pendingPermissions.values()].some(
      (pending) => pending.thebeSessionId === thebeSessionId
    );
  }

  function rejectPendingPermission(permissionId: string): boolean {
    const pending = pendingPermissions.get(permissionId);
    if (!pending) return false;
    pendingPermissions.delete(permissionId);
    if (pending.timer) clearTimeout(pending.timer);
    pending.resolve("deny");
    void input.recordDecision?.(pending, "cancelled");
    return true;
  }

  function rejectPendingFor(thebeSessionId: string): void {
    for (const [permissionId, pending] of pendingPermissions) {
      if (pending.thebeSessionId !== thebeSessionId) continue;
      rejectPendingPermission(permissionId);
    }
  }

  async function deny(
    thebeSessionId: string | undefined,
    request: PermissionRequest
  ): Promise<"deny"> {
    if (
      thebeSessionId &&
      (await input.unattended?.(thebeSessionId)) === true &&
      !mandateDenials.has(thebeSessionId)
    ) {
      const detail = await input
        .mandateRefusal?.(thebeSessionId, request)
        .catch(() => undefined);
      mandateDenials.set(thebeSessionId, {
        toolName: request.toolName,
        ...(request.toolCallId ? { toolCallId: request.toolCallId } : {}),
        detail:
          detail ?? `${request.toolName} is outside this Ticket's Mandate.`,
      });
    }
    return "deny";
  }

  function takeMandateDenial(
    thebeSessionId: string
  ): MandateDenial | undefined {
    const denial = mandateDenials.get(thebeSessionId);
    mandateDenials.delete(thebeSessionId);
    return denial;
  }

  /**
   * The mode a session runs in: its own when it has one, else the host's. A background, scheduled
   * or subagent turn on the same session does not take the session's own mode, only the host's.
   */
  function modeFor(thebeSessionId?: string): PermissionMode {
    if (thebeSessionId && nonInteractiveRuns.has(thebeSessionId)) return mode;
    return input.sessionMode?.(thebeSessionId) ?? mode;
  }

  /**
   * `explicitSessionId` is the session approvals are filed under. `modeScope` names the session whose
   * mode applies, which differs for a subagent: it asks under its parent but is not given the parent's mode.
   */
  function permissionHandler(
    explicitSessionId?: string,
    modeScope?: () => string | undefined
  ) {
    const sessionOf = () =>
      explicitSessionId ?? input.active()?.meta.thebeSessionId;
    const scopeOf = () => (modeScope ? modeScope() : sessionOf());
    const modeOf = () => modeFor(scopeOf());
    const rememberedFor = async (
      thebeSessionId: string | undefined,
      request: PermissionRequest
    ): Promise<"allow" | "deny" | undefined> => {
      const map = thebeSessionId
        ? await input.lookupRemembered(thebeSessionId)
        : input.active()?.meta.rememberedPermissions;
      const decision = rememberedDecision(map, request);
      const scopeId = scopeOf();
      const isSubagentScope =
        scopeId !== undefined &&
        thebeSessionId !== undefined &&
        scopeId !== thebeSessionId;
      // Subagents ask under their parent session so approvals reach the parent UI,
      // but never inherit parent-remembered allows.
      if (decision === "allow" && (isSubagentScope || request.noRemember))
        return undefined;
      return decision;
    };
    return {
      async preflight(
        request: PermissionRequest
      ): Promise<PermissionPreflightDecision> {
        const thebeSessionId = sessionOf();
        const effective = modeOf();
        const bypass = effective === "bypassPermissions";
        const policy = await input.preflight(request, bypass);
        if (policy === "deny") return deny(thebeSessionId, request);
        const remembered = await rememberedFor(thebeSessionId, request);
        if (remembered === "deny") return deny(thebeSessionId, request);
        if (request.oneShot) {
          return effective === "plan" || (await noOneIsThere(thebeSessionId))
            ? deny(thebeSessionId, request)
            : "ask";
        }
        // Bypass lifts the command guard and the sandbox; an explicit remembered
        // denial and the workspace boundary still win, and a turn nobody is watching
        // is still held to its Ticket's Mandate.
        if (bypass) {
          if (await bypassLeavesTheMandate(thebeSessionId, request))
            return deny(thebeSessionId, request);
          return "allow";
        }
        if (
          effective === "plan" &&
          !input.workspaceReadTools.includes(request.toolName)
        )
          return deny(thebeSessionId, request);
        if (policy === "allow") return "allow";
        if (remembered === "allow") {
          if (await bypassLeavesTheMandate(thebeSessionId, request))
            return deny(thebeSessionId, request);
          return "allow";
        }
        const covered =
          thebeSessionId &&
          (await input.mandateAllows?.(thebeSessionId, request)) === true;
        if (covered && effective !== "auto") return "allow";
        if (
          effective === "acceptEdits" &&
          (await input.autoApprove?.(request)) === true
        )
          return "allow";
        const unattended = await noOneIsThere(thebeSessionId);
        if (unattended && !covered) return deny(thebeSessionId, request);
        if (
          effective === "auto" &&
          thebeSessionId &&
          scopeOf() === thebeSessionId
        ) {
          const verdict = await input
            .review?.(thebeSessionId, request)
            .catch(() => "ask");
          if (
            verdict === "deny" ||
            modeOf() !== "auto" ||
            (await rememberedFor(thebeSessionId, request)) === "deny" ||
            (await bypassLeavesTheMandate(thebeSessionId, request))
          )
            return deny(thebeSessionId, request);
          if (verdict === "allow") return "allow";
        }
        if (unattended) return deny(thebeSessionId, request);
        return "ask";
      },
      async request(request: PermissionRequest): Promise<"allow" | "deny"> {
        const thebeSessionId = sessionOf();
        const effective = modeOf();
        const remembered = await rememberedFor(thebeSessionId, request);
        if (remembered === "deny") return deny(thebeSessionId, request);
        if (!request.oneShot && effective === "bypassPermissions") {
          if (await bypassLeavesTheMandate(thebeSessionId, request))
            return deny(thebeSessionId, request);
          return "allow";
        }
        if (
          effective === "plan" &&
          !input.workspaceReadTools.includes(request.toolName)
        ) {
          return deny(thebeSessionId, request);
        }
        if (!request.oneShot && remembered === "allow") {
          if (await bypassLeavesTheMandate(thebeSessionId, request))
            return deny(thebeSessionId, request);
          return "allow";
        }
        if (await noOneIsThere(thebeSessionId))
          return deny(thebeSessionId, request);
        return new Promise<"allow" | "deny">((resolve) => {
          const timer = setTimeout(() => {
            const pending = pendingPermissions.get(request.permissionId);
            if (!pending) return;
            pendingPermissions.delete(request.permissionId);
            pending.resolve("deny");
            void input.recordDecision?.(pending, "expired");
          }, PERMISSION_TTL_MS);
          timer.unref?.();
          const pending = {
            request,
            thebeSessionId,
            requestedAt: new Date().toISOString(),
            resolve,
            timer,
          };
          pendingPermissions.set(request.permissionId, pending);
          input.onPending?.(pending);
        });
      },
    };
  }

  async function resolvePermission(
    thebeSessionId: string,
    permissionId: string,
    decision: {
      response: "allow" | "deny";
      remember?: boolean;
      rememberScope?: Parameters<typeof rememberedPermissionKey>[2];
    }
  ): Promise<void> {
    const pending = pendingPermissions.get(permissionId);
    if (!pending || pending.thebeSessionId !== thebeSessionId) {
      throw httpError(404, `unknown permission: ${permissionId}`);
    }
    pendingPermissions.delete(permissionId);
    if (pending.timer) clearTimeout(pending.timer);
    if (pending.request.toolName === NETWORK_PERMISSION_TOOL) {
      if (decision.remember) {
        const host = networkHost(pending.request.args);
        if (host) {
          try {
            await rememberNetworkHost(host, decision.response);
          } catch {
            // The decision still applies to this connection if remembering fails.
          }
        }
      }
      pending.resolve(decision.response);
      await input.recordDecision?.(pending, decision.response);
      return;
    }
    if (
      decision.remember &&
      !pending.request.oneShot &&
      !pending.request.noRemember
    ) {
      const key = rememberedPermissionKey(
        pending.request,
        decision.response,
        decision.rememberScope ?? "request"
      );
      if (input.updateMeta) {
        await input.updateMeta(thebeSessionId, (meta) =>
          input.touchMeta({
            ...meta,
            rememberedPermissions: {
              ...meta.rememberedPermissions,
              [key]: decision.response,
            },
          })
        );
      } else {
        const meta = await input.lookup(thebeSessionId);
        const updated = input.touchMeta({
          ...meta,
          rememberedPermissions: {
            ...meta.rememberedPermissions,
            [key]: decision.response,
          },
        });
        await input.persist(updated);
        const opened = input.openedSessions.get(thebeSessionId);
        if (opened) opened.meta = updated;
      }
    }
    pending.resolve(decision.response);
    await input.recordDecision?.(pending, decision.response);
  }

  return {
    nonInteractiveRuns,
    pendingPermissions,
    permissionMode,
    setPermissionMode,
    modeFor,
    permissionHandler,
    hasPendingFor,
    rejectPendingFor,
    rejectPendingPermission,
    resolvePermission,
    takeMandateDenial,
  };
}

export type PermissionControl = ReturnType<typeof createPermissionControl>;

function networkHost(args: unknown): string | undefined {
  if (!args || typeof args !== "object") return undefined;
  const host = (args as { host?: unknown }).host;
  return typeof host === "string" ? host : undefined;
}

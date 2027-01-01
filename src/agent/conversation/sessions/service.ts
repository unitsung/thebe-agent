import { randomUUID } from "node:crypto";
import type {
  ForkSessionOptions,
  RuntimeModelRef,
  RuntimeThinkingInfo,
  ThinkingLevel,
  PermissionRememberScope,
} from "../../runtime/index.ts";
import { httpError, type SessionRunStatus } from "../../types.ts";
import type { AgentSessionMeta } from "../../store.ts";
import type { AgentContext } from "../../context.ts";
import type { CreateSessionInput, SessionFork, SessionPatch } from "../../interface.ts";
import { isAssistantSession, isIndependentChat, MAIN_SESSION_ID } from "../main-session/identity.ts";
import {
  toProductPendingPermission,
  type ProductPendingPermission,
} from "../../security/permissions.ts";

export function createSessionApi(
  ctx: AgentContext,
  restoreSessionState?: (thebeSessionId: string) => Promise<void>,
) {
  const {
    options,
    checkNotQuiesced,
    sessionOptions,
    touchMeta,
    persist,
    updateMeta,
    lookup,
    openSession,
    listMetas,
    withRunState,
    stamp,
    streaming,
    appendEvent,
    pendingPermissions,
    memory,
    logs,
    store,
    cancelSubagentsForParent,
    resolvePermission,
  } = ctx;
  const ensureFlights = new Map<
    string,
    Promise<{ created: boolean; meta: AgentSessionMeta }>
  >();
  const managing = new Set<string>();

  async function whileIdle<T>(
    id: string,
    operation: () => Promise<T>
  ): Promise<T> {
    if (
      streaming.has(id) ||
      ctx.promptLocks.has(id) ||
      ensureFlights.has(id) ||
      ctx.hasPendingFor(id)
    )
      throw httpError(
        409,
        "Session is busy or awaiting confirmation",
        "session_running"
      );
    // Keep a prompt from entering during the asynchronous runtime write.
    ctx.promptLocks.add(id);
    managing.add(id);
    try {
      return await operation();
    } finally {
      managing.delete(id);
      ctx.promptLocks.delete(id);
    }
  }

  async function forkChat(
    id: string,
    atEntryId?: string
  ): Promise<AgentSessionMeta> {
    if (id !== MAIN_SESSION_ID && !isIndependentChat(id))
      throw httpError(
        400,
        "Only main and independent chats can be copied",
        "invalid_body"
      );
    return whileIdle(id, async () => {
      const source = await lookup(id);
      if (source.runtimeId !== options.runtime.runtimeId)
        throw httpError(
          409,
          "Chat runtime unavailable",
          "session_runtime_mismatch"
        );
      if (!(await ctx.readMessages(id)).length)
        throw httpError(409, "Cannot fork an empty chat");
      const childId = "thebe-chat-" + randomUUID().replaceAll("-", "");
      const child = await options.runtime.forkSession(
        source.runtimeSessionId,
        sessionOptions(childId, { builtinTools: [] }, source.model),
        { mode: "new_session", atEntryId }
      );
      if (child.runtimeSessionId === source.runtimeSessionId)
        throw httpError(409, "Runtime did not create a separate chat");
      const meta = stamp({
        thebeSessionId: childId,
        runtimeId: source.runtimeId,
        runtimeSessionId: child.runtimeSessionId,
        parentThebeSessionId: id,
        title: source.title,
        model: source.model,
        labels: { kind: "chat" },
        builtinTools: [],
      });
      try {
        await persist(meta);
      } catch (error) {
        child.dispose();
        await options.runtime
          .deleteSession(child.runtimeSessionId)
          .catch(() => {});
        throw error;
      }
      ctx.registerSession({ meta, session: child }, false);
      return meta;
    });
  }

  async function createSessionAt(
    thebeSessionId: string,
    init?: CreateSessionInput,
  ): Promise<AgentSessionMeta> {
    checkNotQuiesced();
    const effectiveModel = init?.model ?? options.model;
    const session = await options.runtime.createSession(
      sessionOptions(thebeSessionId, init, effectiveModel),
    );
    const meta = touchMeta({
      thebeSessionId,
      runtimeId: options.runtime.runtimeId,
      runtimeSessionId: session.runtimeSessionId,
      acpWorkspaceId: init?.acpWorkspaceId,
      title: init?.title,
      labels: init?.labels,
      selectedContext: init?.selectedContext,
      builtinTools: init?.builtinTools ? [...init.builtinTools] : undefined,
      model: effectiveModel
        ? {
            providerId: effectiveModel.providerId,
            modelId: effectiveModel.modelId,
          }
        : undefined,
    });
    await persist(meta);
    if (init?.setActive === false) {
      ctx.nonActiveSessions.add(thebeSessionId);
      ctx.registerSession({ meta, session }, false);
    } else {
      ctx.nonActiveSessions.delete(thebeSessionId);
      ctx.active = { meta, session };
    }
    if (effectiveModel) {
      try {
        await session.setModel(effectiveModel);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("unknown model")) {
          throw err;
        }
      }
    }
    return meta;
  }

  return {
    async createSession(init?: CreateSessionInput): Promise<AgentSessionMeta> {
      return createSessionAt(randomUUID(), init);
    },
    async ensureSession(
      thebeSessionId: string,
      init?: CreateSessionInput,
    ): Promise<{ created: boolean; meta: AgentSessionMeta }> {
      if (managing.has(thebeSessionId))
        throw httpError(409, "Session is busy", "session_running");
      const pending = ensureFlights.get(thebeSessionId);
      if (pending) return pending;
      const flight = (async () => {
        checkNotQuiesced();
        try {
          await lookup(thebeSessionId);
        } catch (error) {
          if ((error as { status?: unknown }).status !== 404) throw error;
          return {
            created: true,
            meta: await createSessionAt(thebeSessionId, init),
          };
        }
        const opened = await openSession(thebeSessionId);
        await restoreSessionState?.(thebeSessionId);
        return { created: false, meta: opened.meta };
      })();
      ensureFlights.set(thebeSessionId, flight);
      try {
        return await flight;
      } finally {
        ensureFlights.delete(thebeSessionId);
      }
    },
    async listSessions(query?: {
      status?: string;
      hostId?: string;
      environmentId?: string;
    }): Promise<
      Array<AgentSessionMeta & { status: SessionRunStatus; streaming: boolean }>
    > {
      const rows = await listMetas();
      let mapped = rows
        .filter((row) => !row.inPlace)
        .map((row) => withRunState(row));
      if (query?.status) {
        mapped = mapped.filter((row) => row.status === query.status);
      }
      if (query?.hostId) {
        mapped = mapped.filter(
          (row) =>
            (row.selectedContext?.hostId ?? row.selectedContext?.host) ===
            query.hostId,
        );
      }
      if (query?.environmentId) {
        mapped = mapped.filter(
          (row) =>
            (row.selectedContext?.environmentId ??
              row.selectedContext?.environment) === query.environmentId,
        );
      }
      return mapped;
    },
    async getSession(
      thebeSessionId: string,
    ): Promise<
      AgentSessionMeta & { status: SessionRunStatus; streaming: boolean }
    > {
      // The app checks this after a dropped prompt to wait for Core to
      // finish; the same run state as the list must be on the single item.
      return withRunState(await lookup(thebeSessionId));
    },
    async patchSession(
      thebeSessionId: string,
      patch: SessionPatch
    ): Promise<AgentSessionMeta> {
      checkNotQuiesced();
      const chat = isIndependentChat(thebeSessionId);
      if (
        !chat &&
        (patch.pinned !== undefined ||
          patch.archived !== undefined ||
          (isAssistantSession(thebeSessionId) && patch.title !== undefined))
      )
        throw httpError(
          400,
          "Only independent chats can be managed",
          "invalid_body"
        );
      const title = chat ? patch.title?.trim() : patch.title;
      if (
        chat &&
        title !== undefined &&
        (!title ||
          Array.from(title).length > 80 ||
          /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(title))
      )
        throw httpError(
          400,
          "Enter a single-line title of 1–80 characters",
          "invalid_body"
        );
      const apply = () =>
        updateMeta(thebeSessionId, (current) =>
          touchMeta({
            ...current,
            title: title ?? current.title,
            ...(patch.pinned !== undefined && { pinned: patch.pinned }),
            ...(patch.archived !== undefined && { archived: patch.archived }),
            labels: patch.labels ?? current.labels,
            selectedContext: patch.selectedContext ?? current.selectedContext,
            shareMetadata: patch.shareMetadata ?? current.shareMetadata,
            rememberedPermissions:
              patch.rememberedPermissions !== undefined
                ? patch.rememberedPermissions
                : current.rememberedPermissions,
          })
        );
      const meta =
        chat &&
        (title !== undefined ||
          patch.pinned !== undefined ||
          patch.archived !== undefined)
          ? await whileIdle(thebeSessionId, apply)
          : await apply();
      if (ctx.active?.meta.thebeSessionId === thebeSessionId) {
        ctx.active.meta = meta;
      }
      return meta;
    },
    /** Removes both the runtime transcript and the Thebe metadata mapping. */
    async deleteSession(thebeSessionId: string): Promise<void> {
      checkNotQuiesced();
      if (
        isAssistantSession(thebeSessionId) &&
        !isIndependentChat(thebeSessionId)
      )
        throw httpError(409, "This conversation is protected");
      return whileIdle(thebeSessionId, async () => {
        const meta = await lookup(thebeSessionId);
        if (
          meta.inPlace &&
          meta.parentThebeSessionId &&
          isAssistantSession(meta.parentThebeSessionId)
        )
          throw httpError(409, "Cannot delete a shared chat transcript");
        await cancelSubagentsForParent(thebeSessionId);
        const opened = ctx.openedSessions.get(thebeSessionId);
        if (opened) {
          ctx.cancelAutoSummary(thebeSessionId);
          opened.session.dispose();
          ctx.openedSessions.delete(thebeSessionId);
        }
        if (ctx.active?.meta.thebeSessionId === thebeSessionId) {
          ctx.active = undefined;
        }
        ctx.nonActiveSessions.delete(thebeSessionId);
        memory.delete(thebeSessionId);
        logs.delete(thebeSessionId);
        ctx.listingCards.clear(thebeSessionId);
        await options.runtime.deleteSession(meta.runtimeSessionId);
        await store.delete(thebeSessionId);
      });
    },
    /** Whether this host permits the session-scoped full-access preset. */
    getFullAccessSupport(): { allowed: boolean } {
      return ctx.getFullAccessSupport();
    },
    /**
     * Enable or disable bypass for one session. Subagents, schedules, background
     * goals and `/mcp` callers are unaffected.
     */
    setSessionFullAccess(
      thebeSessionId: string,
      enabled: boolean,
    ): Promise<{ thebeSessionId: string; fullAccess: boolean }> {
      return ctx.setSessionFullAccess(thebeSessionId, enabled);
    },
    /** Set (or with `undefined`, clear) the permission mode of one session. */
    setSessionPermissionMode(
      thebeSessionId: string,
      mode: import("../../runtime/interface.ts").PermissionMode | undefined,
    ) {
      return ctx.setSessionPermissionMode(thebeSessionId, mode);
    },
    /** The permission mode a session runs in now. */
    sessionPermissionMode(thebeSessionId: string) {
      return ctx.sessionPermissionMode(thebeSessionId);
    },
    async sessionStatus(): Promise<
      Array<AgentSessionMeta & { status: SessionRunStatus; streaming: boolean }>
    > {
      const rows = await listMetas();
      return rows.filter((row) => !row.inPlace).map((row) => withRunState(row));
    },
    async resume(thebeSessionId: string): Promise<AgentSessionMeta> {
      checkNotQuiesced();
      const opened = await openSession(thebeSessionId);
      await restoreSessionState?.(thebeSessionId);
      return opened.meta;
    },
    async fork(
      thebeSessionId?: string,
      optionsOrEntryId?: string | SessionFork
    ): Promise<AgentSessionMeta> {
      checkNotQuiesced();
      const id = thebeSessionId ?? ctx.active?.meta.thebeSessionId;
      if (
        typeof optionsOrEntryId === "object" &&
        optionsOrEntryId.mode === "chat"
      )
        return forkChat(id ?? "");
      const forkOpts: ForkSessionOptions =
        typeof optionsOrEntryId === "string"
          ? { atEntryId: optionsOrEntryId }
          : (optionsOrEntryId ?? {});
      if (id && isAssistantSession(id)) {
        if (forkOpts.mode === "branch_in_place")
          throw httpError(409, "Assistant chats require a separate transcript");
        return forkChat(id, forkOpts.atEntryId);
      }
      const source = thebeSessionId
        ? await lookup(thebeSessionId)
        : ctx.active?.meta;
      if (!source) {
        throw httpError(404, "no session to fork");
      }
      const childThebeId = randomUUID();
      const child = await options.runtime.forkSession(
        source.runtimeSessionId,
        sessionOptions(childThebeId, { builtinTools: source.builtinTools }),
        forkOpts,
      );
      const inPlace = forkOpts.mode === "branch_in_place";
      const meta = stamp({
        thebeSessionId: childThebeId,
        runtimeId: options.runtime.runtimeId,
        runtimeSessionId: child.runtimeSessionId,
        parentThebeSessionId: source.thebeSessionId,
        selectedContext: source.selectedContext,
        labels: source.labels,
        shareMetadata: source.shareMetadata,
        title: source.title,
        builtinTools: source.builtinTools ? [...source.builtinTools] : undefined,
        inPlace: inPlace || undefined,
        leafId: child.getLeafId?.() ?? forkOpts.atEntryId,
      });
      await persist(meta);
      ctx.active = { meta, session: child };
      return meta;
    },
    async children(
      thebeSessionId: string,
    ): Promise<
      Array<
        AgentSessionMeta & { status: SessionRunStatus; streaming: boolean }
      >
    > {
      const rows = await listMetas();
      return rows
        .filter((row) => row.parentThebeSessionId === thebeSessionId)
        .map((row) => withRunState(row));
    },
    async getForkMessages(thebeSessionId?: string): Promise<Array<{ entryId: string; text: string }>> {
      const opened = await openSession(thebeSessionId);
      if (typeof opened.session.getForkMessages === "function") {
        return opened.session.getForkMessages();
      }
      return opened.session.messages()
        .filter((message) => message.role === "user" && message.text)
        .map((message) => ({ entryId: message.id, text: message.text ?? "" }));
    },
    async compact(
      thebeSessionId?: string,
      customInstructions?: string,
    ): Promise<void> {
      checkNotQuiesced();
      const opened = await openSession(thebeSessionId);
      const id = opened.meta.thebeSessionId;
      const unsub = opened.session.subscribe((event) => {
        appendEvent(id, event);
      });
      try {
        await opened.session.compact(customInstructions);
      } finally {
        unsub();
      }
    },
    async setAutoCompactionEnabled(
      thebeSessionId: string | undefined,
      enabled: boolean,
    ): Promise<void> {
      ctx.setAutoCompact(enabled);
      const opened = await openSession(thebeSessionId);
      opened.session.setAutoCompactionEnabled?.(enabled);
    },
    async setAutoSummaryEnabled(enabled: boolean): Promise<void> {
      ctx.setAutoSummaryEnabled(enabled);
    },
    autoSummaryEnabled(): boolean {
      return ctx.autoSummaryEnabled();
    },
    async setAutoSummaryDelayMs(delayMs: number): Promise<void> {
      ctx.setAutoSummaryDelayMs(delayMs);
    },
    autoSummaryDelayMs(): number {
      return ctx.autoSummaryDelayMs();
    },
    async interrupt(thebeSessionId?: string): Promise<void> {
      await ctx.interruptSession(await openSession(thebeSessionId));
    },
    /**
     * History-only revert to the last user turn. External side effects
     * (bash runs, file writes, container changes) are NOT rolled back;
     * clients must not present this as undoing what the agent did.
     */
    async revert(thebeSessionId?: string): Promise<void> {
      checkNotQuiesced();
      const opened = await openSession(thebeSessionId);
      await opened.session.revert();
    },
    async unrevert(thebeSessionId?: string): Promise<void> {
      checkNotQuiesced();
      const opened = await openSession(thebeSessionId);
      await opened.session.unrevert();
    },
    /**
     * Resolves one pending approval. `remember` persists the decision for
     * this tool on this session only (no TTL, no cross-session sharing).
     * `rememberScope: "request"` hashes high-risk arguments; `"tool"` is an
     * explicit session-wide decision for the named tool; `"conversation"`
     * applies to every approval-gated tool in this saved conversation;
     * pending entries are in-memory, so a restart turns them into
     * `unknown permission` 404s and the client should re-prompt. Resolving
     * twice is a deterministic 404, not silent success.
     */
    async resolvePermission(
      thebeSessionId: string,
      permissionId: string,
      decision: {
        response: "allow" | "deny";
        remember?: boolean;
        rememberScope?: PermissionRememberScope;
      },
    ): Promise<void> {
      await resolvePermission(thebeSessionId, permissionId, decision);
    },
    pendingPermissionIds(): string[] {
      return [...pendingPermissions.keys()];
    },
    listPendingPermissions(): ProductPendingPermission[] {
      return [...pendingPermissions.values()].map(toProductPendingPermission);
    },
    getPendingPermission(id: string): ProductPendingPermission | undefined {
      const pending = pendingPermissions.get(id);
      return pending ? toProductPendingPermission(pending) : undefined;
    },
    async resolvePendingPermission(
      id: string,
      decision: {
        response: "allow" | "deny";
        remember?: boolean;
        rememberScope?: PermissionRememberScope;
      },
    ): Promise<void> {
      const pending = pendingPermissions.get(id);
      if (!pending?.thebeSessionId) {
        throw httpError(404, `unknown permission: ${id}`);
      }
      await resolvePermission(pending.thebeSessionId, id, decision);
    },
    async setModel(
      thebeSessionId: string,
      model: RuntimeModelRef,
    ): Promise<void> {
      checkNotQuiesced();
      if (streaming.has(thebeSessionId)) {
        throw httpError(409, "session is streaming; switch model when idle");
      }
      const opened = await openSession(thebeSessionId);
      await opened.session.setModel(model);
      opened.meta = await updateMeta(thebeSessionId, (current) =>
        touchMeta({
          ...current,
          model: { providerId: model.providerId, modelId: model.modelId },
        })
      );
    },
    async setThinkingLevel(
      thebeSessionId: string,
      level: ThinkingLevel,
    ): Promise<RuntimeThinkingInfo> {
      checkNotQuiesced();
      if (streaming.has(thebeSessionId)) {
        throw httpError(
          409,
          "session is streaming; switch thinking level when idle",
        );
      }
      const opened = await openSession(thebeSessionId);
      await opened.session.setThinkingLevel(level);
      return opened.session.getThinkingInfo();
    },
    async getThinkingInfo(
      thebeSessionId: string,
    ): Promise<RuntimeThinkingInfo> {
      const opened = await openSession(thebeSessionId);
      return opened.session.getThinkingInfo();
    },
  };
}

import { randomUUID } from "node:crypto";
import type { AgentRuntime, RuntimeMessage } from "../../runtime/index.ts";
import type { AgentSessionMeta } from "../../store.ts";
import { httpError } from "../../types.ts";
import type { SessionState, OpenedSession } from "./state.ts";

export const DEFAULT_SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

/** Owns active-session selection, runtime handles, resume, and idle reaping. */
export function createSessionRegistry(input: {
  runtime: AgentRuntime;
  state: SessionState;
  lookup(thebeSessionId: string): Promise<AgentSessionMeta>;
  persist(meta: AgentSessionMeta): Promise<void>;
  stamp(meta: AgentSessionMeta): AgentSessionMeta;
  createSessionOptions(
    explicitSessionId: string,
    session?: Pick<AgentSessionMeta, "builtinTools" | "acpWorkspaceId">
  ): Parameters<AgentRuntime["createSession"]>[0];
  cancelAutoSummary(thebeSessionId: string): void;
  removeEventLog(thebeSessionId: string): void;
  hasPending(thebeSessionId: string): boolean;
  /** Reads a Session owned by a different runtime without resuming it here. */
  foreignMessages?: (
    meta: AgentSessionMeta
  ) => Promise<RuntimeMessage[] | undefined>;
  idleTimeoutMs: number;
}) {
  let lastActiveId: string | undefined;
  const inFlightOpens = new Map<string, Promise<OpenedSession>>();
  const inFlightReads = new Map<string, Promise<RuntimeMessage[]>>();

  function getActive(): OpenedSession | undefined {
    return lastActiveId
      ? input.state.openedSessions.get(lastActiveId)
      : undefined;
  }

  function registerSession(value: OpenedSession, activate = true): void {
    input.state.openedSessions.set(value.meta.thebeSessionId, value);
    if (
      activate &&
      !input.state.nonActiveSessions.has(value.meta.thebeSessionId)
    ) {
      lastActiveId = value.meta.thebeSessionId;
    }
    input.runtime.registerSessionLiveness?.(
      value.session.runtimeSessionId,
      () => input.state.openedSessions.has(value.meta.thebeSessionId)
    );
  }

  function setActive(value: OpenedSession | undefined): void {
    if (!value) {
      lastActiveId = undefined;
      return;
    }
    registerSession(value, true);
  }

  async function openSession(thebeSessionId?: string): Promise<OpenedSession> {
    if (thebeSessionId) {
      const activate = !input.state.nonActiveSessions.has(thebeSessionId);
      const cached = input.state.openedSessions.get(thebeSessionId);
      if (cached) {
        if (activate) lastActiveId = thebeSessionId;
        if (cached.meta.leafId && cached.session.navigateTo) {
          await cached.session.navigateTo(cached.meta.leafId);
        }
        return cached;
      }
      const inflight = inFlightOpens.get(thebeSessionId);
      if (inflight) {
        const opened = await inflight;
        if (activate) lastActiveId = thebeSessionId;
        return opened;
      }
      const openPromise = (async () => {
        await inFlightReads.get(thebeSessionId)?.catch(() => {});
        const already = input.state.openedSessions.get(thebeSessionId);
        if (already) {
          if (activate) lastActiveId = thebeSessionId;
          if (already.meta.leafId && already.session.navigateTo) {
            await already.session.navigateTo(already.meta.leafId);
          }
          return already;
        }
        const meta = await input.lookup(thebeSessionId);
        if (meta.runtimeId !== input.runtime.runtimeId) {
          throw foreignSessionError(meta, input.runtime.runtimeId);
        }
        const session = await input.runtime.resumeSession(
          meta.runtimeSessionId,
          input.createSessionOptions(meta.thebeSessionId, meta)
        );
        if (meta.leafId && session.navigateTo)
          await session.navigateTo(meta.leafId);
        // A session the runtime never wrote (no prompt yet) comes back on the default model; keep the pin.
        if (meta.model) {
          const now = session.currentModel?.();
          if (
            !now ||
            now.providerId !== meta.model.providerId ||
            now.modelId !== meta.model.modelId
          ) {
            await session.setModel(meta.model).catch(() => {});
          }
        }
        const opened = { meta, session };
        registerSession(opened, activate);
        return opened;
      })();
      inFlightOpens.set(thebeSessionId, openPromise);
      try {
        return await openPromise;
      } finally {
        inFlightOpens.delete(thebeSessionId);
      }
    }
    const current = getActive();
    if (current) return current;
    const newSessionId = randomUUID();
    const session = await input.runtime.createSession(
      input.createSessionOptions(newSessionId)
    );
    const meta = input.stamp({
      thebeSessionId: newSessionId,
      runtimeId: input.runtime.runtimeId,
      runtimeSessionId: session.runtimeSessionId,
    });
    await input.persist(meta);
    const opened = { meta, session };
    setActive(opened);
    return opened;
  }

  /**
   * Reads a transcript without making that Session the active conversation.
   * Recall must not redirect subsequent unscoped work just because it inspected history.
   */
  async function readMessages(
    thebeSessionId: string
  ): Promise<RuntimeMessage[]> {
    const cached = input.state.openedSessions.get(thebeSessionId);
    if (cached) return cached.session.messages();
    const opening = inFlightOpens.get(thebeSessionId);
    if (opening) return (await opening).session.messages();
    const existingRead = inFlightReads.get(thebeSessionId);
    if (existingRead) return existingRead;

    const readPromise = (async () => {
      const live = input.state.openedSessions.get(thebeSessionId);
      if (live) return live.session.messages();
      const meta = await input.lookup(thebeSessionId);
      if (meta.runtimeId !== input.runtime.runtimeId) {
        const messages = await input.foreignMessages?.(meta);
        if (messages) return messages;
        throw foreignSessionError(meta, input.runtime.runtimeId);
      }
      const session = await input.runtime.resumeSession(meta.runtimeSessionId, {
        customTools: [],
        builtinTools: [],
      });
      try {
        if (meta.leafId && session.navigateTo) {
          await session.navigateTo(meta.leafId);
        }
        // Keep the pin applied even for a read: the runtime may have reopened on
        // its default model after a restart.
        if (meta.model) {
          const now = session.currentModel?.();
          if (
            !now ||
            now.providerId !== meta.model.providerId ||
            now.modelId !== meta.model.modelId
          ) {
            await session.setModel(meta.model).catch(() => {});
          }
        }
        return session.messages();
      } finally {
        session.dispose();
      }
    })();
    inFlightReads.set(thebeSessionId, readPromise);
    try {
      return await readPromise;
    } finally {
      inFlightReads.delete(thebeSessionId);
    }
  }

  async function reapIdleSessions(
    idleMs = input.idleTimeoutMs
  ): Promise<number> {
    if (idleMs <= 0) return 0;
    const cutoff = Date.now() - idleMs;
    let reaped = 0;
    for (const [id, opened] of input.state.openedSessions.entries()) {
      if (
        input.state.streaming.has(id) ||
        input.state.promptLocks.has(id) ||
        inFlightOpens.has(id) ||
        input.hasPending(id)
      )
        continue;
      const last = Date.parse(opened.meta.lastActiveAt ?? "");
      if (!Number.isFinite(last) || last > cutoff) continue;
      opened.session.dispose();
      input.state.openedSessions.delete(id);
      input.cancelAutoSummary(id);
      input.removeEventLog(id);
      if (lastActiveId === id) lastActiveId = undefined;
      reaped += 1;
    }
    input.runtime.reapInactiveSessions?.();
    return reaped;
  }

  let reapInterval: ReturnType<typeof setInterval> | undefined;

  function startReaper(): void {
    if (input.idleTimeoutMs <= 0 || reapInterval) return;
    reapInterval = setInterval(
      () => void reapIdleSessions(),
      Math.min(input.idleTimeoutMs, 60_000)
    );
    reapInterval.unref?.();
  }

  function stopReaper(): void {
    if (!reapInterval) return;
    clearInterval(reapInterval);
    reapInterval = undefined;
  }

  startReaper();

  return {
    get active(): OpenedSession | undefined {
      return getActive();
    },
    set active(value: OpenedSession | undefined) {
      setActive(value);
    },
    openSession,
    registerSession,
    readMessages,
    reapIdleSessions,
    startReaper,
    stopReaper,
  };
}

function foreignSessionError(meta: AgentSessionMeta, runtimeId: string): Error {
  return httpError(
    409,
    `Session ${meta.thebeSessionId} belongs to the ${meta.runtimeId} runtime; the active runtime is ${runtimeId}. Switch the runtime to continue it.`,
    "session_runtime_mismatch"
  );
}

export type SessionRegistry = ReturnType<typeof createSessionRegistry>;

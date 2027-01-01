import {
  PI_RUNTIME_ID,
  type AgentRuntime,
  type RuntimeSession,
} from "../../runtime/index.ts";
import type { AgentSessionMeta } from "../../store.ts";
import { createChatTurns } from "../chat-turns.ts";
import { httpError, type SessionRunStatus } from "../../types.ts";

export type OpenedSession = {
  meta: AgentSessionMeta;
  session: RuntimeSession;
};

/**
 * Mutable agent-side state. Runtime transcript and branch data remain on
 * RuntimeSession; this module stores only metadata and lifecycle indexes.
 */
export function createSessionState(input: {
  runtime: AgentRuntime;
  now: () => Date;
  save(meta: AgentSessionMeta): Promise<void>;
  load(thebeSessionId: string): Promise<AgentSessionMeta>;
  listStored(): Promise<AgentSessionMeta[]>;
  hasPending(thebeSessionId: string): boolean;
}) {
  const memory = new Map<string, AgentSessionMeta>();
  const openedSessions = new Map<string, OpenedSession>();
  const streaming = new Set<string>();
  const abortRequested = new Set<string>();
  const promptLocks = new Set<string>();
  const nonActiveSessions = new Set<string>();
  const metaChains = new Map<string, Promise<unknown>>();

  function serializeMeta<T>(
    thebeSessionId: string,
    operation: () => Promise<T>
  ): Promise<T> {
    const prev = metaChains.get(thebeSessionId) ?? Promise.resolve();
    const result = prev.then(operation, operation);
    const settled = result.then(
      () => {
        if (metaChains.get(thebeSessionId) === settled) {
          metaChains.delete(thebeSessionId);
        }
      },
      () => {
        if (metaChains.get(thebeSessionId) === settled) {
          metaChains.delete(thebeSessionId);
        }
      }
    );
    metaChains.set(thebeSessionId, settled);
    return result;
  }

  function commitMeta(meta: AgentSessionMeta): void {
    memory.set(meta.thebeSessionId, meta);
    const opened = openedSessions.get(meta.thebeSessionId);
    if (opened) opened.meta = meta;
  }

  function stamp(meta: AgentSessionMeta): AgentSessionMeta {
    const ts = input.now().toISOString();
    return { ...meta, createdAt: meta.createdAt ?? ts, lastActiveAt: ts };
  }

  function touchMeta(meta: AgentSessionMeta): AgentSessionMeta {
    const ts = input.now().toISOString();
    return {
      ...meta,
      createdAt: meta.createdAt ?? ts,
      updatedAt: ts,
      lastActiveAt: ts,
    };
  }

  async function persist(meta: AgentSessionMeta): Promise<void> {
    return serializeMeta(meta.thebeSessionId, async () => {
      await input.save(meta);
      commitMeta(meta);
    });
  }

  async function updateMeta(
    thebeSessionId: string,
    mutator: (
      current: AgentSessionMeta
    ) => AgentSessionMeta | Promise<AgentSessionMeta>
  ): Promise<AgentSessionMeta> {
    return serializeMeta(thebeSessionId, async () => {
      const current = await lookup(thebeSessionId);
      const next = await mutator(structuredClone(current));
      await input.save(next);
      commitMeta(next);
      return next;
    });
  }

  // Retired mappings cannot be resumed. Treat them as absent so a fixed ID
  // such as the main chat can be reused on the first write, never on a read.
  function retired(meta: AgentSessionMeta) {
    return (
      input.runtime.runtimeId === PI_RUNTIME_ID &&
      meta.runtimeId === "deepseek-harness"
    );
  }

  async function lookup(thebeSessionId: string): Promise<AgentSessionMeta> {
    const cached = memory.get(thebeSessionId);
    if (cached) return cached;
    const loaded = await input.load(thebeSessionId).catch((error) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw httpError(404, `unknown session: ${thebeSessionId}`);
      }
      throw error;
    });
    if (retired(loaded))
      throw httpError(404, "unknown session: " + thebeSessionId);
    memory.set(thebeSessionId, loaded);
    return loaded;
  }

  async function listMetas(): Promise<AgentSessionMeta[]> {
    const stored = (await input.listStored()).filter((meta) => !retired(meta));
    return stored.length > 0 ? stored : [...memory.values()];
  }

  function withRunState(
    meta: AgentSessionMeta
  ): AgentSessionMeta & { status: SessionRunStatus; streaming: boolean } {
    const isStreaming = streaming.has(meta.thebeSessionId);
    return {
      ...meta,
      streaming: isStreaming,
      status: !isStreaming
        ? "idle"
        : input.hasPending(meta.thebeSessionId)
          ? "awaiting_permission"
          : "running",
    };
  }

  return {
    memory,
    chatTurns:createChatTurns(),
    openedSessions,
    streaming,
    abortRequested,
    promptLocks,
    nonActiveSessions,
    stamp,
    touchMeta,
    persist,
    updateMeta,
    lookup,
    listMetas,
    withRunState,
  };
}

export type SessionState = ReturnType<typeof createSessionState>;

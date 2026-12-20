import { thebeUserConfigPath } from "../../agent/settings/user-config.ts";
import type { CreateThebeAgentOptions } from "../../agent/interface.ts";
import {
  DSH_RUNTIME_ID,
  PI_RUNTIME_ID,
  type AgentRuntime,
  type RuntimeMessage,
} from "../../agent/runtime/interface.ts";

export type ForeignSessionReadOptions = {
  activeRuntimeId: string;
  workspacePath: string;
  /** Pi transcript directory (`~/.thebe/sessions`). */
  sessionDir: string;
  /** Pi agent directory holding `models.json` and `auth.json`. */
  agentDir: string;
  /** DSH session root (`~/.thebe/agent/dsh-sessions`). */
  dshSessionRoot: string;
  dshProvider: string;
  dshModel: string;
};

/**
 * Reads history for Sessions created by the other supported runtime, without
 * making that runtime active. Each runtime still owns its own transcript
 * format; the reader only borrows it for a bounded read.
 */
export function createForeignSessionReader(
  options: ForeignSessionReadOptions
): NonNullable<CreateThebeAgentOptions["foreignSessionMessages"]> {
  const runtimes = new Map<string, Promise<AgentRuntime>>();
  const inFlight = new Map<string, Promise<RuntimeMessage[] | undefined>>();

  function runtimeFor(runtimeId: string): Promise<AgentRuntime> | undefined {
    const existing = runtimes.get(runtimeId);
    if (existing) return existing;
    let created: Promise<AgentRuntime>;
    if (runtimeId === PI_RUNTIME_ID) {
      created = import("../../adapters/pi/runtime.ts").then(
        ({ createPiCodingAgentRuntime }) =>
          createPiCodingAgentRuntime({
            userConfigPath: thebeUserConfigPath(),
            cwd: options.workspacePath,
            sessionDir: options.sessionDir,
            agentDir: options.agentDir,
          })
      );
    } else if (runtimeId === DSH_RUNTIME_ID) {
      created = import("../../adapters/dsh/runtime.ts").then(
        ({ createDeepSeekHarnessRuntime }) =>
          createDeepSeekHarnessRuntime({
            cwd: options.workspacePath,
            sessionRoot: options.dshSessionRoot,
            provider: options.dshProvider,
            model: options.dshModel,
          })
      );
    } else {
      return undefined;
    }
    runtimes.set(runtimeId, created);
    created.catch(() => runtimes.delete(runtimeId));
    return created;
  }

  return async (meta) => {
    if (meta.runtimeId === options.activeRuntimeId) return undefined;
    const key = `${meta.runtimeId}:${meta.runtimeSessionId}`;
    const existing = inFlight.get(key);
    if (existing) return existing;

    const reading = (async () => {
      const runtime = await runtimeFor(meta.runtimeId);
      if (!runtime) return undefined;
      // Never let a resume create a transcript for an id the runtime does not have.
      const known = await runtime.listSessions().catch(() => []);
      if (
        !known.some((row) => row.runtimeSessionId === meta.runtimeSessionId)
      ) {
        return undefined;
      }
      const session = await runtime.resumeSession(meta.runtimeSessionId, {
        customTools: [],
        builtinTools: [],
      });
      try {
        return session.messages();
      } finally {
        session.dispose();
      }
    })();
    inFlight.set(key, reading);
    try {
      return await reading;
    } finally {
      inFlight.delete(key);
    }
  };
}

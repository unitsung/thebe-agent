import { randomUUID } from "node:crypto";
import type { ArtifactStore } from "../activity/artifacts/store.ts";
import { redactToolOutput } from "../security/redaction.ts";
import {
  CAPABILITY_INVOKE_TYPE_RESULT,
  CAPABILITY_INVOKE_TYPE_RUN,
  CAPABILITY_RUN_STATUS_FAILED,
  CAPABILITY_RUN_STATUS_RUNNING,
  CAPABILITY_RUN_STATUS_SUCCEEDED,
  parseCapabilityResult,
  type CapabilityInvokeResult,
  type CapabilityRun,
} from "./invoke.ts";
import { redactNavidromeQueueForStorage } from "./navidrome.ts";
import { createCapabilityRunStore } from "./runs.ts";

export function createCapabilityExecution({
  dir,
  now,
  artifactStore,
  invokeTool,
}: {
  dir?: string;
  now: () => Date;
  artifactStore?: ArtifactStore;
  invokeTool: (name: string, args: unknown) => Promise<string>;
}) {
  const capabilityRuns = new Map<string, CapabilityRun>();
  const capabilityRunListeners = new Map<
    string,
    Set<(run: CapabilityRun) => void>
  >();
  const capabilityRunStore = createCapabilityRunStore({
    dir,
    now,
    ownerId: randomUUID(),
  });
  let capabilityRunsLoaded = false;
  let capabilityRunsLoadPromise: Promise<void> | undefined;

  async function ensureCapabilityRunsLoaded(): Promise<void> {
    if (capabilityRunsLoaded) return;
    capabilityRunsLoadPromise ??= (async () => {
      for (const run of await capabilityRunStore.list()) {
        capabilityRuns.set(run.runId, run);
      }
      capabilityRunsLoaded = true;
    })();
    await capabilityRunsLoadPromise;
  }

  async function updateCapabilityRun(
    runId: string,
    patch: Partial<
      Pick<
        CapabilityRun,
        "status" | "finishedAt" | "result" | "error" | "artifactId"
      >
    >
  ): Promise<void> {
    const current = capabilityRuns.get(runId);
    if (!current) return;
    const updated: CapabilityRun = {
      ...current,
      ...patch,
      updatedAt: now().toISOString(),
    };
    await capabilityRunStore.save(updated);
    capabilityRuns.set(runId, updated);
    notifyCapabilityRun(updated);
  }

  function notifyCapabilityRun(run: CapabilityRun): void {
    const listeners = capabilityRunListeners.get(run.runId);
    if (!listeners) return;
    for (const listener of listeners) {
      try {
        listener({ ...run });
      } catch {
        // A disconnected product client must not affect run persistence.
      }
    }
  }

  return {
    async startCapabilityRun(
      capabilityId: string,
      invocationArgs: unknown,
      resource?: Record<string, unknown>
    ): Promise<CapabilityInvokeResult> {
      const runId = randomUUID();
      const createdAt = now().toISOString();
      const run: CapabilityRun = {
        runId,
        capabilityId,
        status: CAPABILITY_RUN_STATUS_RUNNING,
        createdAt,
        updatedAt: createdAt,
        resource,
      };
      await ensureCapabilityRunsLoaded();
      capabilityRuns.set(runId, run);
      try {
        await capabilityRunStore.save(run);
      } catch (error) {
        capabilityRuns.delete(runId);
        throw error;
      }
      notifyCapabilityRun(run);
      void (async () => {
        try {
          const text = await invokeTool(capabilityId, invocationArgs);
          const result = parseCapabilityResult(text);
          const artifact = artifactStore
            ? await artifactStore.create({
                kind: "report",
                title: `Capability report: ${capabilityId}`,
                runId,
                resource: resourceRef(resource),
                contentType: "application/json",
                content: JSON.stringify({
                  version: 1,
                  runId,
                  capabilityId,
                  result,
                }),
              })
            : undefined;
          await updateCapabilityRun(runId, {
            status: CAPABILITY_RUN_STATUS_SUCCEEDED,
            result,
            artifactId: artifact?.artifactId,
            finishedAt: now().toISOString(),
          });
        } catch (error) {
          const errorMessage = redactToolOutput(
            error instanceof Error ? error.message : String(error)
          );
          let artifactId: string | undefined;
          try {
            const artifact = artifactStore
              ? await artifactStore.create({
                  kind: "report",
                  title: `Capability report: ${capabilityId}`,
                  runId,
                  resource: resourceRef(resource),
                  contentType: "application/json",
                  content: JSON.stringify({
                    version: 1,
                    runId,
                    capabilityId,
                    status: CAPABILITY_RUN_STATUS_FAILED,
                    error: errorMessage,
                  }),
                })
              : undefined;
            artifactId = artifact?.artifactId;
          } catch {
            // A report persistence failure must not hide the failed run.
          }
          await updateCapabilityRun(runId, {
            status: CAPABILITY_RUN_STATUS_FAILED,
            error: errorMessage,
            artifactId,
            finishedAt: now().toISOString(),
          }).catch(() => {});
        }
      })();
      return { type: CAPABILITY_INVOKE_TYPE_RUN, runId };
    },
    async invokeCapabilityDirect(
      capabilityId: string,
      invocationArgs: unknown,
      resource?: Record<string, unknown>
    ): Promise<CapabilityInvokeResult> {
      const text = await invokeTool(capabilityId, invocationArgs);
      const result = parseCapabilityResult(text);
      const artifactResult =
        capabilityId === "navidrome_queue"
          ? redactNavidromeQueueForStorage(result)
          : result;
      const artifact = artifactStore
        ? await artifactStore.create({
            kind: "report",
            title: `Capability report: ${capabilityId}`,
            resource: resourceRef(resource),
            contentType: "application/json",
            content: JSON.stringify({
              version: 1,
              capabilityId,
              result: artifactResult,
            }),
          })
        : undefined;
      return {
        type: CAPABILITY_INVOKE_TYPE_RESULT,
        result,
        artifactId: artifact?.artifactId,
      };
    },
    async getCapabilityRun(runId: string): Promise<CapabilityRun | undefined> {
      await ensureCapabilityRunsLoaded();
      const run = capabilityRuns.get(runId);
      return run ? { ...run } : undefined;
    },
    async listCapabilityRuns(): Promise<CapabilityRun[]> {
      await ensureCapabilityRunsLoaded();
      return [...capabilityRuns.values()]
        .sort((left, right) => {
          const a = left.updatedAt ?? left.createdAt;
          const b = right.updatedAt ?? right.createdAt;
          return a < b ? 1 : a > b ? -1 : 0;
        })
        .map((run) => ({ ...run }));
    },
    subscribeCapabilityRun(
      runId: string,
      listener: (run: CapabilityRun) => void
    ): () => void {
      const listeners = capabilityRunListeners.get(runId) ?? new Set();
      listeners.add(listener);
      capabilityRunListeners.set(runId, listeners);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) capabilityRunListeners.delete(runId);
      };
    },
  };
}

function resourceRef(
  resource: Record<string, unknown> | undefined
): { kind: string; id: string } | undefined {
  if (
    !resource ||
    typeof resource.kind !== "string" ||
    typeof resource.id !== "string" ||
    !resource.kind.trim() ||
    !resource.id.trim()
  ) {
    return undefined;
  }
  return { kind: resource.kind, id: resource.id };
}

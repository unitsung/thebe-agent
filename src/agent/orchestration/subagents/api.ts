import { RESERVED_SUBAGENT_TOOLS } from "./profiles.ts";
import { reviewerCorrection } from "../executors/runner.ts";
import type { RuntimeSession } from "../../runtime/interface.ts";
import type { PublishListing } from "../../capabilities/inspections/listing-cards.ts";
import {
  GOAL_REPORT_TOOL_NAME,
  type GoalReportInbox,
} from "../executors/report.ts";
import { createPolicyEngine } from "../../security/policy-engine.ts";
import type { SubagentRun, SubagentUpdate } from "../../types.ts";
import type { AgentContext } from "../../context.ts";
import { discoverSubagentProfiles, type SubagentProfile } from "./catalog.ts";
import { createSubagentRunManager } from "./service.ts";
import type { ArtifactStore } from "../../activity/artifacts/store.ts";
import { httpError } from "../../types.ts";
import type { BackgroundBudgetService } from "../../observability/usage/budget.ts";

const SUBAGENT_WRITE_TOOLS = new Set(["edit", "write"]);
const READ_ONLY_EXCLUDED_TOOLS = new Set(["edit", "write", "bash"]);

function serverMcpPrefix(name: string): string {
  return `mcp__${name.replace(/[^A-Za-z0-9_]/g, "_")}__`;
}

function readOnlyMcpOptions(
  base: NonNullable<
    Parameters<AgentContext["options"]["runtime"]["createSession"]>[0]["mcp"]
  >
): NonNullable<
  Parameters<AgentContext["options"]["runtime"]["createSession"]>[0]["mcp"]
> {
  return {
    ...base,
    async beforeCall(call) {
      const server = base
        .servers()
        .find((entry) => call.toolName.startsWith(serverMcpPrefix(entry.name)));
      if (server) {
        const prefix = serverMcpPrefix(server.name);
        const toolName = call.toolName.slice(prefix.length);
        const readAllowed =
          server.permission === "read" ||
          server.readTools?.includes(toolName) === true;
        if (!readAllowed) {
          return {
            block:
              "read-only subagent cannot invoke mutating external MCP tools",
          };
        }
      }
      return base.beforeCall(call);
    },
  };
}

export function createSubagentApi(
  ctx: AgentContext,
  artifactStore?: ArtifactStore,
  reportInbox?: GoalReportInbox,
  backgroundBudget?: BackgroundBudgetService
) {
  const {
    options,
    checkNotQuiesced,
    sessionOptions,
    workerSystemPrompt,
    now,
    rejectPendingPermission,
    takeMandateDenial,
    registerSubagentParentCanceller,
    workspacePath,
    lookup,
    updateMeta,
    touchMeta,
  } = ctx;
  const subagentPersistence = new Map<string, Promise<void>>();

  async function persistSubagentSnapshot(run: SubagentRun): Promise<void> {
    const previous =
      subagentPersistence.get(run.parentSessionId) ?? Promise.resolve();
    const current = previous.then(async () => {
      try {
        await updateMeta(run.parentSessionId, (meta) => {
          const previousRuns = meta.subagentRuns ?? [];
          const next = [
            ...previousRuns.filter((item) => item.runId !== run.runId),
            run,
          ].slice(-100);
          return touchMeta({ ...meta, subagentRuns: next });
        });
      } catch {
        // Persistence is best-effort; the in-memory task record remains usable.
      }
    });
    subagentPersistence.set(run.parentSessionId, current);
    await current;
    if (subagentPersistence.get(run.parentSessionId) === current) {
      subagentPersistence.delete(run.parentSessionId);
    }
  }

  async function waitForSubagentPersistence(
    parentSessionId: string
  ): Promise<void> {
    while (true) {
      const pending = subagentPersistence.get(parentSessionId);
      if (!pending) return;
      await pending;
      if (subagentPersistence.get(parentSessionId) === pending) return;
    }
  }

  const subagentRuns = createSubagentRunManager({
    now,
    maxConcurrent: options.maxSubagentConcurrency,
    maxPerParent: options.maxSubagentsPerParent,
    createSession: async ({
      background,
      canContinue,
      runId,
      parentSessionId,
      profile,
      publishListing,
    }) => {
      const parent = await ctx.openSession(parentSessionId);
      const childModel = profile.model ?? parent.session.currentModel?.();
      const custom = profile.scope !== "builtin";
      const readOnly =
        profile.readOnly || ctx.modeFor(parentSessionId) === "plan";
      // Scheduled built-in workers have their own Goal or Ticket mandate.
      // Interactive launches (including built-ins) stay within the caller's tools.
      const parentTools =
        background && !custom ? undefined : new Set(parent.session.toolNames());
      const wantsAllHomeTools =
        parentTools?.size !== 0 && (profile.tools ?? []).includes("*");
      const childTools = (profile.tools ?? []).filter(
        (name) =>
          name !== "*" &&
          (!parentTools || parentTools.has(name)) &&
          !RESERVED_SUBAGENT_TOOLS.has(name) &&
          (readOnly
            ? !READ_ONLY_EXCLUDED_TOOLS.has(name)
            : profile.allowWrites || !SUBAGENT_WRITE_TOOLS.has(name))
      );
      const childPolicy = createPolicyEngine({
        now,
        maxToolCalls: options.maxToolCalls,
        maxBlocks: options.maxBlocks,
      });
      childPolicy.beginRun(runId);
      let stopChild: (() => Promise<void>) | undefined;
      const childOptions = sessionOptions(
        runId,
        { builtinTools: childTools },
        childModel,
        parentSessionId,
        runId,
        childPolicy,
        `${ctx.callerId}:subagent:${runId}`,
        () => stopChild?.(),
        wantsAllHomeTools,
        publishListing
      );
      // `*` is every home tool the session has; a read-only profile leaves out the ones that change something.
      // Either way the permission layer still decides each write.
      const asksApproval = new Set(childOptions.toolsRequiringApproval ?? []);
      const homeTools = childOptions.customTools
        .filter(
          (tool) =>
            !["memory", "session_search", "recall"].includes(tool.name) &&
            (!parentTools || parentTools.has(tool.name)) &&
            (wantsAllHomeTools || childTools.includes(tool.name)) &&
            (!readOnly || !asksApproval.has(tool.name))
        )
        .map((tool) =>
          profile.directTools ? { ...tool, exposure: "direct" as const } : tool
        );
      // The tools the session has are the ones it may call.
      childPolicy.registerTools([
        ...childTools,
        ...homeTools.map((tool) => tool.name),
      ]);
      const reviewer =
        profile.name === "goal-reviewer" || profile.name === "ticket-reviewer";
      const session: RuntimeSession = await options.runtime.createSession({
        ...childOptions,
        recallMethods: undefined,
        requestFinalCorrection: reviewer
          ? async (answer) => {
              const correction = reviewerCorrection(answer);
              if (!correction || !canContinue()) return;
              if (backgroundBudget) {
                const { sessionStats } = await session.getContextUsage();
                if (!sessionStats) return;
                const { input, output, cacheWrite } = sessionStats.tokens;
                const { budget } = await backgroundBudget.summary();
                if (
                  budget.paused ||
                  input + output + cacheWrite >= budget.remainingTokens
                )
                  return;
              }
              return canContinue() ? correction : undefined;
            }
          : undefined,
        ...(readOnly && childOptions.mcp
          ? { mcp: readOnlyMcpOptions(childOptions.mcp) }
          : {}),
        // Custom experts may use only tools explicitly selected by the owner
        // and available to the parent. Do not mount unrelated MCP or extensions.
        ...(custom ? { mcp: undefined, enabledResources: [] } : {}),
        customTools: [
          ...homeTools,
          // The report tool is bound to this worker's Goal, so it exists only for a profile that lists it.
          ...(reportInbox && childTools.includes(GOAL_REPORT_TOOL_NAME)
            ? [reportInbox.toolFor(parentSessionId)]
            : []),
        ],
        inMemory: true,
        autoCompact: false,
        systemPrompt: [
          workerSystemPrompt,
          `# One-shot subagent (${profile.name})`,
          "You receive one explicit task only. Do not assume or reconstruct any parent conversation context.",
          profile.systemPrompt,
        ]
          .filter(Boolean)
          .join("\n\n"),
      });
      stopChild = () => session.abort();
      return session;
    },
    emitToParent: (parentSessionId, event) => {
      if (event.type === "permission_requested")
        ctx.appendEvent(parentSessionId, event);
    },
    rejectPendingPermission,
    onSnapshot: persistSubagentSnapshot,
    captureUsage: async (run, session) => {
      await ctx.tokenUsage.record(session, undefined, {
        sessionId: run.parentSessionId,
        workerId: run.runId,
        expert: run.profileName,
      });
      if (!run.background || !backgroundBudget) return;
      const context = await session.getContextUsage();
      await backgroundBudget.recordSession({
        id: `subagent:${run.runId}`,
        context,
      });
    },
    beforeTerminal: async (run) => {
      if (
        artifactStore &&
        !run.artifactId &&
        (run.status === "completed" || run.status === "failed")
      ) {
        const content = workerReport(run.result ?? run.responseText);
        if (content) {
          try {
            const artifact = await artifactStore.create({
              kind: "report",
              title: `Worker report: ${run.profileName}`,
              content,
              contentType: "text/plain; charset=utf-8",
              sessionId: run.parentSessionId,
              runId: run.runId,
            });
            run.artifactId = artifact.artifactId;
          } catch {
            // A report Artifact is supplementary; the Worker remains usable.
          }
        }
      }
    },
    onTerminal: persistSubagentSnapshot,
  });
  registerSubagentParentCanceller(subagentRuns.cancelForParent);

  async function spawnSubagentRun(spawn: {
    requireReadOnly?: boolean;
    publishListing?: PublishListing;
    profileName: string;
    taskPrompt: string;
    parentSessionId: string;
    background?: boolean;
  }): Promise<SubagentRun> {
    checkNotQuiesced();
    const profiles = await discoverSubagentProfiles({ cwd: workspacePath });
    const profile = profiles.find((item) => item.name === spawn.profileName);
    if (!profile)
      throw httpError(404, `unknown subagent profile: ${spawn.profileName}`);
    if (spawn.requireReadOnly && !profile.readOnly)
      throw httpError(
        403,
        `expert profile ${profile.name} is not read-only`,
        "expert_read_only_required"
      );
    if (!spawn.taskPrompt.trim())
      throw new Error("subagent task cannot be empty");
    await lookup(spawn.parentSessionId);
    if (spawn.background && (await backgroundBudget?.exhausted())) {
      throw httpError(
        409,
        "today's background token budget is spent",
        "background_budget_spent"
      );
    }
    const run = subagentRuns.spawn({
      publishListing: spawn.publishListing,
      profile,
      task: spawn.taskPrompt,
      parentSessionId: spawn.parentSessionId,
      background: spawn.background,
    });
    if (run.status === "queued") {
      await persistSubagentSnapshot(run);
    }
    await waitForSubagentPersistence(run.parentSessionId);
    return run;
  }

  async function waitForExpert(runId: string): Promise<SubagentRun> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), EXPERT_ASK_TIMEOUT_MS);
    });
    try {
      const result = await Promise.race([subagentRuns.wait(runId), timedOut]);
      if (result === "timeout") {
        await subagentRuns.cancel(runId);
        throw httpError(
          504,
          `expert run ${runId} did not finish in time`,
          "expert_timeout"
        );
      }
      return result;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return {
    async listSubagentProfiles(): Promise<SubagentProfile[]> {
      return discoverSubagentProfiles({ cwd: workspacePath });
    },
    spawnSubagent: spawnSubagentRun,
    /**
     * One synchronous read-only expert call for a conversation that has no shell
     * of its own. Only a read-only profile is eligible, and the run stays a
     * normal subagent run so concurrency, approvals, and audit are unchanged.
     */
    async askExpert(input: {
      publishListing?: PublishListing;
      profileName: string;
      question: string;
      parentSessionId: string;
    }): Promise<{
      runId: string;
      profileName: string;
      status: SubagentRun["status"];
      text: string;
    }> {
      const run = await spawnSubagentRun({
        requireReadOnly: true,
        publishListing: input.publishListing,
        profileName: input.profileName,
        taskPrompt: input.question,
        parentSessionId: input.parentSessionId,
      });
      const finished = await waitForExpert(run.runId);
      const text = expertText(finished);
      if (finished.status !== "completed") {
        throw httpError(
          409,
          text || `expert run ${finished.runId} ended ${finished.status}`,
          `expert_${finished.status}`
        );
      }
      return {
        runId: finished.runId,
        profileName: finished.profileName,
        status: finished.status,
        text,
      };
    },
    async listSubagents(parentSessionId?: string): Promise<SubagentRun[]> {
      const metas = await ctx.listMetas();
      const recovered: SubagentRun[] = [];
      for (const meta of metas) {
        recovered.push(...subagentRuns.restore(meta.subagentRuns ?? []));
      }
      await Promise.all(recovered.map(persistSubagentSnapshot));
      return subagentRuns.list(parentSessionId);
    },
    restoreSubagents(
      parentSessionId: string,
      restoredRuns: SubagentRun[]
    ): void {
      const recovered = subagentRuns.restore(
        restoredRuns.filter((run) => run.parentSessionId === parentSessionId)
      );
      void Promise.all(recovered.map(persistSubagentSnapshot));
    },
    getSubagent(runId: string): SubagentRun | undefined {
      return subagentRuns.get(runId);
    },
    subscribeSubagent(
      runId: string,
      listener: (update: SubagentUpdate) => void
    ): () => void {
      return subagentRuns.subscribe(runId, listener);
    },
    subscribeSubagents(
      parentSessionId: string | undefined,
      listener: (update: SubagentUpdate) => void
    ): () => void {
      return subagentRuns.subscribeAll(parentSessionId, listener);
    },
    waitSubagent(runId: string): Promise<SubagentRun> {
      return subagentRuns.wait(runId);
    },
    cancelSubagent(
      runId: string,
      parentSessionId?: string
    ): Promise<SubagentRun> {
      return subagentRuns.cancel(runId, parentSessionId);
    },
    takeMandateDenial(parentSessionId: string) {
      return takeMandateDenial(parentSessionId);
    },
  };
}

const MAX_WORKER_REPORT_LENGTH = 12_000;
const MAX_EXPERT_TEXT_LENGTH = 8_000;
/** A person is waiting on the answer, so a stuck expert yields a failure instead of blocking the turn. */
const EXPERT_ASK_TIMEOUT_MS = 90_000;

function expertText(run: SubagentRun): string {
  const content = (run.result ?? run.responseText ?? "").trim();
  if (!content) return run.error?.trim() ?? "";
  return content.length <= MAX_EXPERT_TEXT_LENGTH
    ? content
    : `${content.slice(0, MAX_EXPERT_TEXT_LENGTH)}\n…`;
}

function workerReport(value: string | undefined): string | undefined {
  const content = value?.trim();
  if (!content) return undefined;
  return content.length <= MAX_WORKER_REPORT_LENGTH
    ? content
    : `${content.slice(0, MAX_WORKER_REPORT_LENGTH)}\n…`;
}

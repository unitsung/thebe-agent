import { buildOperationsReport } from "./observability/reports.ts";
import { createControlApi } from "./control/service.ts";
import { createPromptApi } from "./conversation/prompt.ts";
import { join } from "node:path";
import { createActionApi } from "./capabilities/action/service.ts";
import { createTicketStore } from "./orchestration/tickets/store.ts";
import { startMediaRecovery } from "./orchestration/media-recovery.ts";
import { createTicketControlApi } from "./orchestration/tickets/control.ts";
import { createTicketExecutionLog } from "./orchestration/tickets/helpers.ts";
import { isTerminalGoalStatus } from "./orchestration/executors/product.ts";
import {
  isTicketLive,
  recoverTicketExecution,
} from "./orchestration/tickets/recovery.ts";
import type { Ticket } from "./orchestration/tickets/types.ts";
import {
  createTicketChannelNotifier,
  sameChannelRef,
} from "./communication/channels/delivery.ts";
import { createContainerHealthSource } from "./events/sources/container-health.ts";
import {
  createDownloadCompletedSource,
  createUnconfiguredDownloadCompletedSource,
} from "./events/sources/download-completed.ts";
import { createTriggerDispatch } from "./events/sources/dispatch.ts";
import { createSourceRunner } from "./events/sources/runner.ts";
import { createTriggerStore } from "./events/sources/store.ts";
import type { Source, Trigger } from "./events/sources/types.ts";
import { createCorrelationStore } from "./events/correlations.ts";
import { createDecisionStore } from "./events/eval/decision-store.ts";
import { createEvalClassifier } from "./events/eval/classifier.ts";
import { createEvalDispositionStore } from "./events/eval/disposition-store.ts";
import { createPolicyStore } from "./events/eval/policy-store.ts";
import type { Policy } from "./events/eval/types.ts";
import { createEvalService } from "./events/eval/service.ts";
import { createCandidateApi } from "./events/eval/candidates.ts";
import { createEvalRoutingApi } from "./events/eval/routing.ts";
import { createEvalTickets } from "./events/eval/tickets.ts";
import { prepareForEval } from "./events/eval/preparation.ts";
import {
  mandateAllows,
  revalidateMandate,
} from "./orchestration/tickets/mandate.ts";
import { httpError, type GoalRun } from "./types.ts";
import { translationApi } from "./conversation/translation.ts";
import { createActivityStore } from "./activity/store.ts";
import { createDiagnosisApi } from "./capabilities/diagnosis/service.ts";
import { createGoalApi } from "./orchestration/executors/service.ts";
import { createAgentContext } from "./context.ts";
import type { CreateThebeAgentOptions, ThebeAgent } from "./interface.ts";
import { createExtensionApi } from "./extensions/service.ts";
import { createSessionApi } from "./conversation/sessions/service.ts";
import { createSubagentApi } from "./orchestration/subagents/api.ts";
import { createGoalReportInbox } from "./orchestration/executors/report.ts";
import { createArtifactStore } from "./activity/artifacts/store.ts";
import { createScheduleApi } from "./orchestration/schedules/service.ts";
import { createRecipeRunner } from "./orchestration/schedules/recipes.ts";
import { createIncidentRestarts } from "./orchestration/schedules/incident-restart.ts";
import { canRunPipelineJobs } from "./capabilities/pipeline/providers.ts";
import { createMainSessionApi } from "./conversation/main-session/service.ts";
import {
  createResidentMainSession,
  startResidentRecovery,
} from "./conversation/main-session/resident.ts";
import { createBackgroundBudgetService } from "./observability/usage/budget.ts";

/** Authoritative composition root for the agent layer. */
export function createThebeAgent(options: CreateThebeAgentOptions): ThebeAgent {
  const artifactStore =
    options.artifactStore ??
    createArtifactStore({
      dir: options.agentStoreDir
        ? join(options.agentStoreDir, "artifacts")
        : undefined,
      now: options.now ?? (() => new Date()),
    });
  let checkTicketActive:
    | ((ticket: Ticket) => Promise<boolean> | boolean)
    | undefined;
  const ticketStore = createTicketStore({
    dir: options.agentStoreDir
      ? join(options.agentStoreDir, "tickets")
      : undefined,
    isActive: (ticket) => checkTicketActive?.(ticket) ?? false,
  });
  const ctx = createAgentContext(
    { ...options, artifactStore },
    ticketStore.getByGoal
  );
  const backgroundBudget = createBackgroundBudgetService({
    dir: options.agentStoreDir
      ? join(options.agentStoreDir, "usage")
      : undefined,
    now: ctx.now,
    initialDailyTokens: options.dailyBackgroundTokenBudget,
    thresholds: options.dailyBackgroundTokenBudgetThresholds,
    onPaused: options.onBackgroundBudgetPaused,
    onThreshold: options.onBackgroundBudgetThreshold,
    onNotice: options.onBackgroundBudgetNotice,
  });
  const extensions = createExtensionApi(ctx, artifactStore);
  ctx.setMcpRegistration(extensions);
  const reportInbox = createGoalReportInbox(ctx.now);
  const subagents = createSubagentApi(
    ctx,
    artifactStore,
    reportInbox,
    backgroundBudget
  );
  let syncGoalTicket: ((run: GoalRun) => Promise<void>) | undefined;
  let recordScheduledGoal: ((run: GoalRun) => Promise<void>) | undefined;
  const channelNotifier = createTicketChannelNotifier({
    tickets: ticketStore,
    adapters: options.channelAdapters ?? [],
    outboxDir: options.agentStoreDir
      ? join(options.agentStoreDir, "channels")
      : undefined,
    now: ctx.now,
  });
  channelNotifier.start();
  const ticketChannels = async (
    ticketId: string | undefined,
    goalId: string
  ) => {
    const ticket = ticketId
      ? await ticketStore.get(ticketId).catch(() => undefined)
      : await ticketStore.getByGoal(goalId).catch(() => undefined);
    return ticket?.channels ?? [];
  };
  const sources: Source[] = [];
  if (options.sources?.containerHealth) {
    sources.push(
      createContainerHealthSource({ provider: options.provider, now: ctx.now })
    );
  }
  if (options.sources?.downloadCompleted) {
    sources.push(
      options.pipeline?.downloads
        ? createDownloadCompletedSource({
            downloads: options.pipeline.downloads,
            now: ctx.now,
          })
        : createUnconfiguredDownloadCompletedSource()
    );
  }
  sources.push(...(options.sourceAdapters ?? []));
  const enabledSources = sources.map((source) => source.id);
  const policyStore = createPolicyStore({
    dir: options.agentStoreDir
      ? join(options.agentStoreDir, "eval")
      : undefined,
    now: ctx.now,
  });
  const servicesForResource = (kind: string): string[] => {
    const services = (options.serviceAPIProviders ?? [])
      .filter((service) => service.resourceKinds?.includes(kind))
      .map((service) => service.id);
    if (kind === "download" && options.pipeline) {
      services.push("download");
      if (
        options.pipeline.files ||
        (options.pipeline.storage?.snapshot().providers.length ?? 0) > 0
      )
        services.push("files");
      if (options.pipeline.libraries?.length) services.push("library");
      if (canRunPipelineJobs(options.pipeline)) services.push("pipeline");
    }
    return [...new Set(services)];
  };
  async function revalidateTicketGoal(
    goalId: string
  ): Promise<ReturnType<typeof revalidateMandate>> {
    const ticket = await ticketStore.getByGoal(goalId);
    if (!ticket) {
      return {
        allowed: false,
        reason: "the Ticket is missing",
      };
    }
    return revalidateMandate({
      mandate: ticket.mandate,
      subscriptions: ticket.subscriptions,
      policy: await policyStore.get(),
      servicesForResource,
      enabledSources,
    });
  }
  const goalsApi = createGoalApi(ctx, subagents, artifactStore, reportInbox, {
    watchdog: options.watchdog,
    getTicketIdForGoal: async (goalId) =>
      (await ticketStore.getByGoal(goalId))?.id,
    getTicketForGoal: (goalId) => ticketStore.getByGoal(goalId),
    revalidateMandate: revalidateTicketGoal,
    ticketInputs: async (goalId) =>
      (await ticketStore.getByGoal(goalId))?.inputs ?? [],
    onSourceFollowUp: async (goalId, input, type, message) => {
      const ticket = await ticketStore.getByGoal(goalId);
      if (
        !ticket?.channels?.some((channel) =>
          sameChannelRef(channel, input.channel)
        )
      )
        return;
      const notice = {
        id: `${ticket.id}:${type}:${input.seq}`,
        ticketId: ticket.id,
        goalId,
        type,
        message,
      };
      if (options.onSourceFollowUpNotice) {
        await options.onSourceFollowUpNotice(notice, input.channel);
      } else {
        await channelNotifier.enqueueFollowUp(notice, input.channel);
        void channelNotifier.flush().catch(() => {});
      }
    },
    onGoalPersisted: (run) => syncGoalTicket?.(run),
    onNeedsPerson: async (notice) => {
      if (options.onGoalNeedsPerson) {
        // The app-level notification layer owns both the owner targets and the Ticket's channels.
        await options.onGoalNeedsPerson({
          ...notice,
          channels: await ticketChannels(notice.ticketId, notice.goalId),
        });
        return;
      }
      // A host that only installed channel adapters keeps the older writeback path.
      try {
        await channelNotifier.enqueueNeedsPerson(notice);
        void channelNotifier.flush().catch(() => {});
      } catch {
        // Delivery is supplementary and never changes Goal state.
      }
    },
    onCompleted: async (notice) => {
      if (options.onGoalCompleted) {
        await options.onGoalCompleted({
          ...notice,
          channels: await ticketChannels(notice.ticketId, notice.goalId),
        });
        return;
      }
      try {
        await channelNotifier.enqueueCompleted(notice);
        void channelNotifier.flush().catch(() => {});
      } catch {
        // Delivery is supplementary and never changes Goal state.
      }
    },
  });
  const {
    watchdog: goalWatchdog,
    flushPersistence: flushGoalPersistence,
    ...goals
  } = goalsApi;
  const restoreSessionState = async (thebeSessionId: string): Promise<void> => {
    const meta = await ctx.lookup(thebeSessionId);
    subagents.restoreSubagents(thebeSessionId, meta.subagentRuns ?? []);
    goals.restoreGoal(meta.goalRun, meta.goalEvents);
  };
  const sessions = createSessionApi(ctx, restoreSessionState);
  const prompts = createPromptApi(ctx);
  const activityStore = createActivityStore({
    dir: options.agentStoreDir
      ? join(options.agentStoreDir, "activity")
      : undefined,
    now: ctx.now,
    onPendingApproval: options.onPendingApproval,
  });
  const schedules = createScheduleApi({
    dir: options.agentStoreDir
      ? join(options.agentStoreDir, "schedules")
      : undefined,
    now: ctx.now,
    goals: { ...sessions, ...goals },
    restarts: createIncidentRestarts({
      provider: options.provider,
      containerBinding: options.containerBinding,
      tickets: ticketStore,
      activity: activityStore,
      preview: (request, options) => diagnosis.preview(request, options),
      checkWritable: ctx.checkNotQuiesced,
    }),
    recipes: createRecipeRunner({
      provider: options.provider,
      containerBinding: options.containerBinding,
      storageBinding: options.storageBinding,
      downloads: options.pipeline?.downloads,
      audit: ctx.audit,
      tickets: ticketStore,
      now: ctx.now,
      preview: (request, options) => diagnosis.preview(request, options),
      onRecipeIncident: options.onRecipeIncident,
    }),
    onGoalStarted: (run) => recordScheduledGoal?.(run),
    checkWritable: ctx.checkNotQuiesced,
    isQuiesced: () => options.runtime.isQuiesced(),
    backgroundBudget,
  });
  schedules.start();
  ctx.tokenUsage.start();
  goalWatchdog.start();
  ctx.pipelineAdvancer?.start();
  let mediaRecovery = startMediaRecovery(ctx.mediaJournal, ctx.mcp, ctx.audit);
  const triggerStore = createTriggerStore({
    dir: options.agentStoreDir
      ? join(options.agentStoreDir, "triggers")
      : undefined,
  });
  const correlationStore = createCorrelationStore({
    dir: options.agentStoreDir
      ? join(options.agentStoreDir, "correlations")
      : undefined,
  });
  const decisionStore = createDecisionStore({
    dir: options.agentStoreDir
      ? join(options.agentStoreDir, "eval", "decisions")
      : undefined,
  });
  const evalDispositions = createEvalDispositionStore({
    dir: options.agentStoreDir
      ? join(options.agentStoreDir, "eval", "dispositions")
      : undefined,
  });
  const diagnosis = createDiagnosisApi({
    now: ctx.now,
    policy: ctx.policy,
    audit: ctx.audit,
    baseTools: ctx.baseTools,
    createSession: sessions.createSession,
    prompt: prompts.prompt,
    activityStore,
    artifactStore,
  });
  const actions = createActionApi({
    now: ctx.now,
    provider: options.provider,
    audit: ctx.audit,
    getDiagnosis: diagnosis.getDiagnosis,
    validateInspectionRestart: schedules.validateInspectionRestart,
    recheckInspection: schedules.recheckInspection,
    activityStore,
    artifactStore,
  });
  // A Ticket's executor writes under its Mandate, found from the Goal session it runs in, and a restart it
  // makes goes through the same approved-action path a person's approval reaches.
  ctx.setMandateLookup(
    async (thebeSessionId) =>
      (await ticketStore.getByGoal(thebeSessionId))?.mandate
  );
  ctx.setPipelinePlacementLookup(async (sessionId) => {
    const ticket = await ticketStore.getByGoal(sessionId);
    if (!ticket) return undefined;
    const skill = await extensions.getSkill("media-acquire");
    if (!skill?.contentHash) return undefined;
    return {
      ticketId: ticket.id,
      skill: { name: skill.name, digest: skill.contentHash },
    };
  });
  const classifier = createEvalClassifier({
    runtime: options.runtime,
    recordEntries: ctx.tokenUsage.recordEntries,
    budget: backgroundBudget,
    decisions: decisionStore,
    policy: policyStore,
  });
  const evalService = createEvalService({
    observeDecision: classifier.observe,
    policy: policyStore,
    decisions: decisionStore,
    sources: [
      ...enabledSources,
      ...(options.sourceAdapters ?? []).flatMap((source) =>
        (source.assessedKinds ?? []).map((kind) => `${source.id}:${kind}`)
      ),
    ].join(","),
    assessedKinds: (options.sourceAdapters ?? []).flatMap(
      (source) => source.assessedKinds ?? []
    ),
    backgroundBudget,
    maxPerHour: options.evalMaxPerHour,
    ...createEvalTickets({
      tickets: ticketStore,
      goals,
      createSession: sessions.createSession,
      servicesForResource,
      now: ctx.now,
    }),
    prepare: ({ triggers }) =>
      prepareForEval(triggers, {
        diagnosis,
        now: ctx.now,
        downloads: options.pipeline?.downloads,
        mediaLibraries: [
          ...(options.emby
            ? [{ service: "emby" as const, provider: options.emby }]
            : []),
          ...(options.jellyfin
            ? [{ service: "jellyfin" as const, provider: options.jellyfin }]
            : []),
        ],
      }),
    now: ctx.now,
    onError: () => {
      // A failed Eval leaves no Decision; the next start weighs it again.
    },
    onUnavailable: options.onEvalUnavailable,
    // One question to the model with no tools. The session exists only for this answer.
    assess: async (prompt, model) => {
      const session = await sessions.createSession({
        title: "eval assessment",
        builtinTools: [],
        labels: { purpose: "eval-assessment" },
        model,
        setActive: false,
      });
      const promptRun = prompts.prompt(prompt, {
        thebeSessionId: session.thebeSessionId,
        nonInteractive: true,
      });
      // If the timeout wins the race, promptRun must not become an unhandled rejection when interrupted.
      void promptRun.catch(() => {});
      let timedOut = false;
      try {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            reject(new Error("assessment timed out"));
          }, 60_000);
          timer.unref?.();
        });
        try {
          const reply = await Promise.race([promptRun, timeout]);
          return reply.text;
        } finally {
          if (timer) clearTimeout(timer);
        }
      } finally {
        if (timedOut) {
          await sessions.interrupt(session.thebeSessionId).catch(() => {});
          await promptRun.catch(() => {});
        }
        try {
          const opened = await ctx.openSession(session.thebeSessionId);
          const context = await opened.session.getContextUsage();
          await backgroundBudget.recordSession({
            id: `eval:${context.sessionStats?.sessionId ?? session.runtimeSessionId}`,
            context,
          });
        } catch {
          // A runtime that cannot report usage must not turn a usable assessment into an outage.
        }
        await sessions.deleteSession(session.thebeSessionId).catch(() => {});
      }
    },
  });
  const evalRouting = createEvalRoutingApi({
    triggers: triggerStore,
    tickets: ticketStore,
    dispositions: evalDispositions,
    eval: evalService,
    checkWritable: ctx.checkNotQuiesced,
    now: ctx.now,
  });
  function attachTrigger(trigger: Trigger) {
    return ticketStore.attachTrigger({
      trigger,
      isLive: (ticket) => isTicketLive(ticket, goals),
      attachedAt: ctx.now().toISOString(),
    });
  }
  const { dispatch, recoverRequeues } = createTriggerDispatch({
    triggers: triggerStore,
    correlations: correlationStore,
    dispositions: evalDispositions,
    eval: evalService,
    ticketsReady: () => ticketRecovery,
    attachTrigger,
    enqueueResident: (triggers) => residentMainSession.enqueue(triggers),
  });
  const sourceRunner = createSourceRunner({
    sources,
    store: triggerStore,
    intervalMs: options.sources?.intervalMs,
    now: ctx.now,
    onTriggers: dispatch,
  });
  void recoverRequeues().catch(() => {
    // A later explicit requeue retries; restart recovery must not block Core.
  });
  // All Ticket entry points wait for the same startup recovery.
  const ticketControl = createTicketControlApi({
    store: ticketStore,
    placements: (id) =>
      ctx.pipelineBook
        ?.status()
        .flatMap((job) =>
          job.ticketId === id && job.placement ? [job.placement] : []
        ) ?? [],
    triggers: triggerStore,
    goals,
    sessions,
    now: ctx.now,
    ready: () => ticketRecovery,
  });
  checkTicketActive = (ticket) => {
    const latest = ticket.assignments.at(-1);
    if (!latest || latest.state !== "ended") return true;
    return isTicketLive(ticket, goals);
  };
  syncGoalTicket = (run) => ticketControl.syncGoal(run);
  recordScheduledGoal = async (run) => {
    await ticketControl.recordGoal(run, { requester: "schedule" });
  };
  const ticketRecovery = recoverTicketExecution({
    tickets: ticketStore,
    pipeline: ctx.pipelineBook,
    goals,
    lookup: ctx.lookup,
    revalidateMandate: revalidateTicketGoal,
    now: ctx.now,
  });
  const candidates = createCandidateApi({
    decisions: decisionStore,
    dispositions: evalDispositions,
    tickets: ticketStore,
    ticketView: ticketControl.get,
    triggers: triggerStore,
    policy: policyStore,
    goals: {
      startGoal: goals.startGoal,
      reopenGoal: (id) =>
        ticketControl.reopenForInput(id, goals.reopenGoalForInput),
    },
    sessions,
    servicesForResource,
    now: ctx.now,
  });
  void ticketControl.backfillGoals().catch(() => {
    // The next Ticket read retries; a migration failure must not prevent Core from starting.
  });
  const mainSessionDir = options.agentStoreDir
    ? join(options.agentStoreDir, "main-session")
    : undefined;
  const mainSession = createMainSessionApi({
    ctx,
    candidates,
    routing: evalRouting,
    tickets: ticketControl,
    experts: subagents,
    artifacts: artifactStore,
    backgroundBudget,
    usageDir: mainSessionDir,
    maxProactiveWords: options.maxProactiveWords,
    onProactiveMessage: options.onProactiveMessage,
    sessions,
    prompts,
    model: ctx.options.mainSessionModel,
  });
  const residentMainSession = createResidentMainSession({
    dir: mainSessionDir,
    triggers: triggerStore,
    tickets: ticketControl,
    getMainSession: mainSession.getMainSession,
    waitForEval: evalService.idle,
    prompt: mainSession.askResidentMainSession,
    budget: backgroundBudget,
    abort: async () => {
      if (!ctx.openedSessions.has(mainSession.mainSessionId)) return;
      await sessions.interrupt(mainSession.mainSessionId);
    },
    maxProactiveWords: options.maxProactiveWords,
    onProactiveMessage: options.onProactiveMessage,
  });
  const residentRecovery = startResidentRecovery(
    residentMainSession,
    mainSession,
    sources.length ? () => dispatch("replay") : undefined
  );
  sourceRunner.start();
  return {
    runtime: options.runtime,
    workspacePath: ctx.workspacePath,
    writePlans: ctx.writePlans,
    mainSessionId: mainSession.mainSessionId,
    getMainSession: mainSession.getMainSession,
    getMainSessionModel: mainSession.getMainSessionModel,
    ...translationApi(
      options.runtime,
      mainSession.getMainSessionModel,
      ctx.checkNotQuiesced,
      ctx.tokenUsage.recordEntries
    ),
    setMainSessionModel: mainSession.setMainSessionModel,
    askMainSession: mainSession.askMainSession,
    onProactiveMessage: options.onProactiveMessage,
    async listClientToolRequests(thebeSessionId: string) {
      await sessions.getSession(thebeSessionId);
      return ctx.clientToolBridge.list(thebeSessionId);
    },
    async getClientToolRequest(thebeSessionId: string, requestId: string) {
      await sessions.getSession(thebeSessionId);
      return ctx.clientToolBridge.get(thebeSessionId, requestId);
    },
    async resolveClientToolRequest(
      thebeSessionId: string,
      requestId: string,
      result: import("./app-control/client-tools.ts").ClientToolResult
    ) {
      await sessions.getSession(thebeSessionId);
      return ctx.clientToolBridge.resolve(thebeSessionId, requestId, result);
    },
    ...prompts,
    ...sessions,
    ...goals,
    ...extensions,
    ...subagents,
    ...createControlApi(ctx, artifactStore, {
      executeAction: actions.executeApprovedAction,
      tickets: ticketControl,
    }),
    async getPolicy() {
      return withModes(await policyStore.get());
    },
    async setPolicy(input) {
      const policy = await policyStore.set(input);
      classifier.cancel();
      return withModes(policy);
    },
    getTokenUsage: async (days) => ctx.tokenUsage.report(days),
    async setCostBudget(input) {
      ctx.checkNotQuiesced();
      return ctx.tokenUsage.setCostBudget(input);
    },
    async setModelPrice(input) {
      ctx.checkNotQuiesced();
      return ctx.tokenUsage.setModelPrice(input);
    },
    getBackgroundBudgetSummary: () => backgroundBudget.summary(),
    recordBackgroundUsage: (input) => backgroundBudget.record(input),
    setDailyBackgroundTokenBudget: (dailyTokens, thresholds) => {
      if (dailyTokens !== undefined) {
        return backgroundBudget.setDailyTokens(dailyTokens, thresholds);
      }
      if (thresholds !== undefined) {
        return backgroundBudget.setThresholds(thresholds);
      }
      return backgroundBudget.summary();
    },
    resolveBackgroundBudgetSuggestion: (action) =>
      backgroundBudget.resolveSuggestion(action),
    async listDecisions(query) {
      if (query?.candidateOnly) {
        const rows = await candidates.project(
          await decisionStore.list({ thread: query.thread })
        );
        return decisionStore.withComparisons(
          rows
            .filter((row) => row.candidate && !row.dismissed)
            .slice(0, query.limit ?? 200)
        );
      }
      return decisionStore.withComparisons(
        await candidates.project(await decisionStore.list(query))
      );
    },
    async getDecision(id) {
      const decision = await decisionStore.get(id);
      if (!decision) return undefined;
      return (
        await decisionStore.withComparisons(
          await candidates.project([decision])
        )
      )[0];
    },
    async acceptDecision(decisionId) {
      return candidates.accept(decisionId);
    },
    async attachDecision(input) {
      return candidates.attach(input);
    },
    async dismissDecision(input) {
      return candidates.dismiss(input.decisionId, input.reason);
    },
    async requeueTrigger(triggerId) {
      const trigger = await triggerStore.get(triggerId);
      if (trigger) await correlationStore.record([trigger]);
      return evalRouting.requeueTrigger(triggerId, "api");
    },
    async unsubscribeThread(thread) {
      return evalRouting.unsubscribeThread(thread);
    },
    async listTriggers(query) {
      return triggerStore.list(query);
    },
    sourceHealth: sourceRunner.health,
    listTickets: ticketControl.listRecords,
    listTicketTasks: ticketControl.listTasks,
    async getTicket(id) {
      return (await ticketControl.get(id))?.ticket;
    },
    getTicketTask: ticketControl.get,
    async getTicketLog(id) {
      const task = await ticketControl.get(id);
      if (!task) return undefined;
      const executorId = task.ticket.links.legacyGoalId;
      return createTicketExecutionLog(
        id,
        () => (executorId ? goals.executionEvents(executorId) : []),
        (listener) =>
          executorId ? goals.subscribeGoal(executorId, listener) : () => {},
        () => {
          const run = executorId ? goals.getGoal(executorId) : undefined;
          return !run || isTerminalGoalStatus(run.status);
        }
      );
    },
    async getTicketForGoal(goalId) {
      await ticketRecovery;
      await ticketControl.backfillGoals();
      return ticketStore.getByGoal(goalId);
    },
    async delegateTicket(input) {
      await ticketRecovery;
      return ticketControl.delegateHttp(input);
    },
    async replyTicket(input) {
      await ticketRecovery;
      if (
        input.placementId !== undefined ||
        input.placementDecision !== undefined
      ) {
        if (
          typeof input.ticketId !== "string" ||
          typeof input.placementId !== "string" ||
          (input.placementDecision !== "allow" &&
            input.placementDecision !== "deny")
        ) {
          throw httpError(
            400,
            "placementId and an allow or deny placementDecision are required",
            "invalid_body"
          );
        }
        const ticketId = input.ticketId;
        const task = await ticketControl.get(ticketId);
        if (!task) throw httpError(404, "ticket not found", "not_found");
        const book = ctx.pipelineBook;
        if (!book)
          throw httpError(
            409,
            "Acquisition pipeline is unavailable",
            "placement_unavailable"
          );
        const jobId = await book.decidePlacement({
          ticketId,
          placementId: input.placementId,
          decision: input.placementDecision,
          authorize: async () => {
            const current = await ticketControl.get(ticketId);
            const goalId = current?.ticket.links.legacyGoalId;
            if (
              !current ||
              !goalId ||
              current.execution?.phase === "cancelled"
            ) {
              throw httpError(
                409,
                "Ticket cannot dispatch placement",
                "ticket_stopped"
              );
            }
            const mandate = current.ticket.mandate;
            if (
              !(await revalidateTicketGoal(goalId)).allowed ||
              (mandate.decidedBy === "eval" &&
                !mandateAllows(mandate, "files_copy"))
            ) {
              throw httpError(
                409,
                "The current Mandate does not permit placement",
                "ticket_mandate_invalid"
              );
            }
            ctx.checkNotQuiesced();
          },
        });
        if (input.placementDecision === "allow")
          ctx.pipelineAdvancer?.track(jobId);
        return (await ticketControl.get(ticketId))!;
      }
      return ticketControl.reply(input);
    },
    async noteTicket(input) {
      await ticketRecovery;
      return ticketControl.note(input);
    },
    async controlTicket(input) {
      await ticketRecovery;
      if (
        input.action === "stop" &&
        ctx.pipelineBook?.stopPlacements(input.ticketId)
      ) {
        const task = await ticketControl.get(input.ticketId);
        const phase = task?.execution?.phase;
        if (phase === "running" || phase === "pausing" || phase === "paused") {
          return ticketControl.control(input);
        }
        if (task) return task;
      }
      return ticketControl.control(input);
    },
    async recordGoalTicket(run, goalOptions) {
      // The person asked for this task: a direct Decision, so Eval does not weigh it.
      return ticketControl.recordGoal(run, {
        requester: "chat",
        subscriptions: goalOptions?.threads,
      });
    },
    attachTrigger,
    operationsReport: (period, offset) =>
      buildOperationsReport(ctx.audit, ctx.now(), period, offset),
    listSchedules: schedules.listSchedules,
    getSchedule: schedules.getSchedule,
    createSchedule: schedules.createSchedule,
    updateSchedule: schedules.updateSchedule,
    setScheduleEnabled: schedules.setScheduleEnabled,
    deleteSchedule: schedules.deleteSchedule,
    runSchedule: schedules.runSchedule,
    requestInspectionRestart: schedules.requestInspectionRestart,
    async quiesce() {
      ctx.stopReaper();
      goalWatchdog.stop();
      evalService.stop();
      classifier.cancel();
      await Promise.all([sourceRunner.stop(), mediaRecovery.stop()]);
      await evalService.idle();
      await classifier.idle();
      await residentRecovery;
      await residentMainSession.stop();
      await channelNotifier.stop();
      ctx.pipelineAdvancer?.stop();
      await schedules.stop();
      await ctx.tokenUsage.stop();
      // A Goal snapshot queued just before the restart must reach disk, or recovery resumes
      // from a stale cursor and re-delivers Ticket inputs the worker already consumed.
      await flushGoalPersistence();
      await options.runtime.quiesce();
    },
    async unquiesce() {
      await options.runtime.unquiesce();
      ctx.startReaper();
      goalWatchdog.start();
      schedules.start();
      ctx.tokenUsage.start();
      evalService.start();
      residentMainSession.start();
      channelNotifier.start();
      sourceRunner.start();
      ctx.pipelineAdvancer?.start();
      mediaRecovery = startMediaRecovery(ctx.mediaJournal, ctx.mcp, ctx.audit);
    },
    diagnose: diagnosis.diagnose,
    getDiagnosis: diagnosis.getDiagnosis,
    explainDiagnosis: diagnosis.explainDiagnosis,
    ...actions,
    async listArtifacts(query) {
      return artifactStore.list(query);
    },
    async getArtifact(artifactId) {
      return artifactStore.get(artifactId);
    },
    async getArtifactContent(artifactId) {
      return artifactStore.getContent(artifactId);
    },
  };
}

/**
 * What a Core says about its policy always includes the modes it has, so a client offers `auto` only where it
 * exists: an older Core does not send this.
 */
function withModes(policy: Policy): Policy & { modes: string[] } {
  return { ...policy, modes: ["off", "observe", "auto"] };
}

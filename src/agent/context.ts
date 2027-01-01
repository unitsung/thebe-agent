import {
  createPromptRunner,
  createPromptTurns,
} from "./conversation/prompt-runner.ts";
import {
  buildSystemPrompt,
  assistantPlaybooks,
  isolatedBasePrompt,
} from "./conversation/system-prompt.ts";
import { createHomelabTools } from "./tools/homelab-tools.ts";
import { createTokenUsage } from "./observability/usage/tokens.ts";
import type { LookupUsageTicket } from "./observability/usage/attribution.ts";
import { createAuditLog } from "./security/audit-log.ts";
import { createPolicyEngine } from "./security/policy-engine.ts";
import {
  PI_BUILTIN_TOOLS,
  TOOLS_REQUIRING_APPROVAL,
  type CustomToolDefinition,
  type EnabledResource,
  type NormalizedEvent,
  type RuntimeModelRef,
} from "./runtime/index.ts";
import { createContainerTools } from "./tools/container-tools.ts";
import { createNavidromeTools } from "./tools/navidrome-tools.ts";
import { indexerLookupTool } from "./orchestration/media-check.ts";
import { musicCheckTool } from "./orchestration/music-check.ts";
import {
  createMusicResearchTools,
  createMusicSourcesTools,
} from "./tools/music-sources-tools.ts";
import { createWebSearchTools } from "./tools/web-search-tools.ts";
import { createServiceAPITools } from "./tools/service-api-tools.ts";
import {
  allPipelineToolNames,
  createPipelineTools,
} from "./tools/pipeline-tools.ts";
import type { PlacementContext } from "./capabilities/pipeline/job-runner.ts";
import type { SessionDownloadControls } from "./capabilities/pipeline/download-controls.ts";
import { setupPipeline } from "./capabilities/pipeline/setup.ts";
import {
  createImmichSearchTools,
  createMediaLibraryTools,
  createMediaReads,
} from "./tools/media-library-tools.ts";
import { createEmptyMcpRegistry } from "./extensions/mcp.ts";
import {
  mcpConnectTool,
  type McpRegistration,
} from "./extensions/mcp-connect.ts";
import { createAgentStore } from "./store.ts";
import { mediaResume } from "./orchestration/media-resume.ts";
import { httpError } from "./types.ts";
import { wrapCustomTools } from "./tools/wrapped-tool.ts";
import { createResearchBudget } from "./tools/research-budget.ts";
import { createRuntimeMcpOptions } from "./tools/mcp-tools.ts";
import { createCoreEventTools } from "./tools/core-event-tools.ts";
import type {
  CreateSessionInput,
  CreateThebeAgentOptions,
} from "./interface.ts";
import { createAutoSummary } from "./conversation/auto-summary.ts";
import {
  APP_CONTROL_TOOL_NAMES,
  createAppControlTools,
  createClientToolBridge,
} from "./app-control/client-tools.ts";
import { createEventLog } from "./conversation/event-log.ts";
import {
  createListingCards,
  type PublishListing,
} from "./capabilities/inspections/listing-cards.ts";
import { WORKSPACE_READ_TOOLS } from "./security/permissions.ts";
import { createSessionPermissions } from "./security/session-permissions.ts";
import {
  createSessionRegistry,
  DEFAULT_SESSION_IDLE_TIMEOUT_MS,
} from "./conversation/sessions/registry.ts";
import {
  createSessionState,
  type OpenedSession,
} from "./conversation/sessions/state.ts";
import {
  emptyMemory,
  withMemory,
  recallMethods,
} from "./conversation/memory/entries.ts";
import { createMemoryService } from "./conversation/memory/service.ts";
import { createMemoryTools } from "./tools/memory-tool.ts";
import { withUserInstructions } from "./settings/instructions.ts";
import {
  createSettingsService,
  loadAgentSettings,
} from "./settings/service.ts";

export function createAgentContext(
  inputOptions: CreateThebeAgentOptions,
  lookupUsageTicket: LookupUsageTicket
) {
  const loaded = loadAgentSettings(inputOptions);
  const { options, workspacePath, outputDirectory } = loaded;
  const now = options.now ?? (() => new Date());
  const tokenUsage = createTokenUsage(
    options.agentStoreDir,
    now,
    options.onCostAlert,
    lookupUsageTicket
  );
  const callerId = options.callerId ?? "default";
  const policy = createPolicyEngine({
    now,
    maxToolCalls: options.maxToolCalls,
    maxBlocks: options.maxBlocks,
    // Every tool the session builds is registered once they exist (below), so the list is the tools.
    allowedToolNames: [],
  });
  const audit = options.auditPath
    ? createAuditLog(options.auditPath, now)
    : undefined;
  const store = createAgentStore(options.agentStoreDir);
  const mcp = options.mcp ?? createEmptyMcpRegistry();
  const mediaJournal = mediaResume(
    options.agentStoreDir,
    { callerId, workspacePath },
    (name) => {
      const server = mcp.runtimeServers?.().find((s) => s.name === name);
      if (!server) return { name };
      const { command, args, env, url, headers } = server;
      return { name, command, args, env, url, headers };
    }
  );
  let mcpRegistration: McpRegistration | undefined;
  const enabledResources: EnabledResource[] = [
    ...(options.enabledResources ?? []),
  ];
  const builtinTools = options.builtinTools ?? PI_BUILTIN_TOOLS;
  const baseSystemPrompt = buildSystemPrompt(
    options.systemPrompt,
    workspacePath,
    outputDirectory,
    options.pipeline ? allPipelineToolNames(options.pipeline) : []
  );
  // Keep the prompt prefix stable while the runtime session is open. Refresh it on create or resume.
  const currentSystemPrompt = (base = baseSystemPrompt) =>
    withMemory(
      withUserInstructions(base, settings.instructions()),
      options.memoryStore?.load() ?? emptyMemory()
    );
  type SessionOptionsDecoration = {
    customTools: CustomToolDefinition[];
    directInspections?: boolean;
    interactiveTurn?: () => boolean;
    isolatedPrompt?: string;
    turnToolHints?: (prompt: string) => readonly string[];
  };
  let decorateSessionOptions:
    | ((thebeSessionId: string) => SessionOptionsDecoration | undefined)
    | undefined;

  const { memoryView, applyMemory } = createMemoryService(
    options.memoryStore,
    audit
  );
  const pipelineProviders = options.pipeline;
  const {
    downloadReferences,
    downloadControls,
    writePlans,
    pipelineBook,
    pipelineAdvancer,
  } = setupPipeline(options, {
    audit,
    now,
    checkNotQuiesced,
    isQuiesced: () => options.runtime.isQuiesced(),
    preflight: async (id, request) => {
      await state.lookup(id);
      return permissions.permissionHandler(id).preflight(request);
    },
  });
  const turns = createPromptTurns();
  const { inspectionTurns, planOwners, legacyLists } = turns;
  const eventLog = createEventLog();
  const listingCards = createListingCards(now);
  const clientToolBridge = createClientToolBridge({ now });
  const resourcesNeedingReload = new Set<string>();
  let getActive: () => OpenedSession | undefined = () => undefined;

  const state = createSessionState({
    runtime: options.runtime,
    now,
    save: store.save,
    load: store.load,
    listStored: store.list,
    hasPending: (thebeSessionId) => permissions.hasPendingFor(thebeSessionId),
  });

  const permissions = createSessionPermissions({
    options,
    tokenUsage,
    runtimeId: options.runtime.runtimeId,
    workspacePath,
    enabledResources,
    state,
    turns,
    audit,
    active: () => getActive(),
    checkNotQuiesced,
  });

  const autoSummary = createAutoSummary({
    tokenUsage,
    runtime: options.runtime,
    model: options.model,
    audit,
    now,
    openedSessions: state.openedSessions,
    streaming: state.streaming,
    promptLocks: state.promptLocks,
    persist: state.persist,
    updateMeta: state.updateMeta,
    appendEvent: eventLog.appendEvent,
    enabled: options.autoSummary,
    delayMs: options.autoSummaryDelayMs,
  });

  const settings = createSettingsService(loaded, {
    autoSummary,
    audit,
    checkNotQuiesced,
    permissions,
  });

  function checkNotQuiesced(): void {
    if (options.runtime.isQuiesced()) {
      throw httpError(
        503,
        "System is quiesced for maintenance; write operations are temporarily disabled"
      );
    }
  }

  let pipelinePlacementLookup:
    | ((sessionId: string) => Promise<PlacementContext | undefined>)
    | undefined;

  function libraryAndResearchTools(
    toolPolicy: typeof policy,
    toolCallerId: string,
    modelResults: boolean,
    scopeId?: string,
    interactive?: () => boolean
  ): CustomToolDefinition[] {
    const tools: CustomToolDefinition[] = [];
    if (options.navidrome) {
      tools.push(
        musicCheckTool(options.navidrome, toolPolicy, toolCallerId),
        ...createNavidromeTools(options.navidrome, {
          policy: toolPolicy,
          callerId: toolCallerId,
          modelResults,
        })
      );
    }
    const toolOptions = {
      policy: toolPolicy,
      callerId: toolCallerId,
      modelResults,
    };
    const researchBudget = createResearchBudget();
    // A session label can switch web research off; a session without the label has it on.
    const unlessWebSearchOff = <
      T extends { execute: (...args: any[]) => Promise<any> },
    >(
      tool: T
    ): T => ({
      ...tool,
      async execute(...args: Parameters<T["execute"]>) {
        if (
          scopeId &&
          (await state.lookup(scopeId)).labels?.["thebe.webSearch"] === "false"
        )
          throw new Error("Web search is disabled for this session.");
        return tool.execute(...args);
      },
    });
    if (options.musicResearch && !interactive)
      tools.push(
        ...createMusicResearchTools(
          options.musicResearch,
          toolPolicy,
          toolCallerId,
          researchBudget
        ).map(unlessWebSearchOff)
      );
    if (options.musicSources && !interactive)
      tools.push(
        ...createMusicSourcesTools(
          options.musicSources,
          toolPolicy,
          toolCallerId
        )
      );
    if (options.webSearch)
      tools.push(
        ...createWebSearchTools(
          options.webSearch,
          toolPolicy,
          toolCallerId,
          researchBudget
        ).map(unlessWebSearchOff)
      );
    tools.push(...createMediaReads(options, toolOptions));
    if (options.emby)
      tools.push(...createMediaLibraryTools("emby", options.emby, toolOptions));
    if (options.jellyfin) {
      tools.push(
        ...createMediaLibraryTools("jellyfin", options.jellyfin, toolOptions)
      );
    }
    if (options.immich)
      tools.push(...createImmichSearchTools(options.immich, toolOptions));
    if (!interactive) return tools;
    if (pipelineProviders?.search)
      tools.push(
        indexerLookupTool(pipelineProviders.search, toolPolicy, toolCallerId)
      );
    // Main can return a reference to the App. Playback queues, raw lyrics
    // and playlist mutations keep their existing device or worker boundaries.
    const lookup = new Set([
      "navidrome_library",
      "navidrome_search",
      "navidrome_artist",
    ]);
    return tools
      .filter(
        (tool) => !tool.name.startsWith("navidrome_") || lookup.has(tool.name)
      )
      .map((tool) => ({
        ...tool,
        async execute(...args: Parameters<typeof tool.execute>) {
          if (!interactive())
            throw new Error("Library lookup requires an interactive turn");
          return tool.execute(...args);
        },
      }));
  }

  function baseTools(
    toolPolicy = policy,
    toolCallerId = callerId,
    modelResults = false,
    scopeId?: string,
    permissionScopeId = scopeId,
    controls?: SessionDownloadControls,
    publishListing?: PublishListing,
    allowAppControl = true
  ) {
    const listing = publishListing
      ? () => publishListing
      : scopeId
        ? listingCards.publisher(scopeId)
        : undefined;
    const inspectByDefault = () =>
      modelResults && !!scopeId && !legacyLists.has(scopeId);
    const tools = createContainerTools(options.provider, {
      turn: () => (scopeId ? inspectionTurns.get(scopeId) : undefined),
      containerBinding: options.containerBinding,
      inspectByDefault,
      listing,
      policy: toolPolicy,
      callerId: toolCallerId,
      modelResultLimit: modelResults ? options.modelResultLimit : undefined,
    });
    tools.push(
      ...libraryAndResearchTools(
        toolPolicy,
        toolCallerId,
        modelResults,
        scopeId
      )
    );
    const toolOptions = {
      policy: toolPolicy,
      callerId: toolCallerId,
      modelResults,
    };
    if (options.serviceAPIProviders?.length)
      tools.push(
        ...createServiceAPITools(options.serviceAPIProviders, toolOptions)
      );
    if (options.pipeline)
      tools.push(
        ...createPipelineTools(options.pipeline, {
          turn: () => (scopeId ? inspectionTurns.get(scopeId) : undefined),
          inspectByDefault,
          listing,
          policy: toolPolicy,
          callerId: toolCallerId,
          modelResultLimit: modelResults ? options.modelResultLimit : undefined,
          downloadReferences:
            scopeId !== undefined ? downloadReferences?.(scopeId) : undefined,
          controls,
          book: pipelineBook,
          placementContext: permissionScopeId
            ? () => pipelinePlacementLookup?.(permissionScopeId)
            : undefined,
          onAcquired: (jobId) => pipelineAdvancer?.track(jobId),
        })
      );
    if (options.memoryStore)
      tools.push(...createMemoryTools({ apply: applyMemory }));
    tools.push(
      ...createCoreEventTools((requestedId) => {
        if (scopeId && requestedId && requestedId !== scopeId)
          throw new Error("Event access is limited to this session");
        const sid = scopeId ?? requestedId ?? getActive()?.meta.thebeSessionId;
        return sid ? eventLog.sessionLog(sid).events : eventLog.lastEvents;
      })
    );
    // A subagent uses its own run id for events but its parent's permission scope. It must not
    // operate the person's App on the parent session's behalf.
    if (permissionScopeId && scopeId === permissionScopeId) {
      const sessionId = permissionScopeId;
      if (downloadReferences)
        tools.push(
          writePlans.tool(sessionId, toolCallerId, () =>
            planOwners.get(sessionId)
          )
        );
      if (allowAppControl) {
        tools.push(
          ...createAppControlTools({
            sessionId,
            bridge: clientToolBridge,
            emit: (event) => eventLog.appendEvent(sessionId, event),
          })
        );
      }
    }
    if (options.homelab) {
      const hlTools = createHomelabTools({
        containers: options.provider,
        homelab: options.homelab,
        emby: options.emby,
        jellyfin: options.jellyfin,
        navidrome: options.navidrome,
      });
      toolPolicy.registerTools(hlTools.map((tool) => tool.name));
      tools.push(...hlTools);
    }
    if (options.extraTools) {
      const extra = options.extraTools();
      if (extra.length > 0) {
        toolPolicy.registerTools(extra.map((tool) => tool.name));
        tools.push(...extra);
      }
    }
    return tools;
  }

  function sessionOptions(
    explicitSessionId: string,
    session?: Pick<CreateSessionInput, "builtinTools" | "acpWorkspaceId">,
    sessionModel?: RuntimeModelRef,
    permissionSessionId = explicitSessionId,
    eventSessionId = explicitSessionId,
    sessionPolicy = policy,
    sessionCallerId = callerId,
    sessionStop?: () => void | Promise<void>,
    forceTools = false,
    publishListing?: PublishListing
  ) {
    const decoration = decorateSessionOptions?.(explicitSessionId);
    if (decoration) {
      policy.registerTools(decoration.customTools.map((tool) => tool.name));
    }
    const memoryStore = options.memoryStore;
    const effectiveBuiltinTools = session?.builtinTools ?? builtinTools;
    const usesIsolatedTools = decoration !== undefined;
    const isChatOnly =
      !forceTools &&
      effectiveBuiltinTools.length === 0 &&
      (decoration?.customTools.length ?? 0) === 0;
    const controls = downloadControls?.(eventSessionId);
    const homeTools = isChatOnly
      ? []
      : (decoration?.customTools.slice() ??
        baseTools(
          sessionPolicy,
          sessionCallerId,
          true,
          eventSessionId,
          permissionSessionId,
          controls,
          publishListing,
          options.pairedAppTransport !== false &&
            session?.acpWorkspaceId === undefined
        ));
    if (decoration?.directInspections && !isChatOnly) {
      // Inventory and library reads use the native providers. Download controls stay separate.
      const readOptions = {
        turn: () => inspectionTurns.get(eventSessionId),
        containerBinding: options.containerBinding,
        policy: sessionPolicy,
        callerId: sessionCallerId,
        modelResultLimit: options.modelResultLimit,
        listing: listingCards.publisher(eventSessionId),
        inspectByDefault: () => true,
      };
      const reads = createContainerTools(options.provider, readOptions).filter(
        (tool) => tool.name === "container_list"
      );
      if (pipelineProviders?.downloads && downloadReferences) {
        reads.push(
          ...createPipelineTools(
            { downloads: pipelineProviders.downloads },
            {
              ...readOptions,
              downloadReferences: downloadReferences(eventSessionId),
            }
          ).filter(
            (tool) =>
              tool.name === "download_list" || tool.name === "download_status"
          )
        );
      }
      homeTools.push(
        ...reads.map((tool) => ({ ...tool, exposure: "direct" as const }))
      );
      if (decoration.interactiveTurn)
        homeTools.push(
          ...libraryAndResearchTools(
            sessionPolicy,
            sessionCallerId,
            true,
            eventSessionId,
            decoration.interactiveTurn
          )
        );
      if (pipelineProviders) {
        const { files, fileProviders, storage } = pipelineProviders;
        homeTools.push(
          ...createPipelineTools(
            { files, fileProviders, storage },
            readOptions
          ).filter((tool) =>
            ["files_list", "files_largest", "storage_space"].includes(tool.name)
          )
        );
      }
    }
    // The tools that ask first say so themselves; the rest of the list is the host's own tools.
    const toolsRequiringApproval = [
      ...TOOLS_REQUIRING_APPROVAL,
      ...WORKSPACE_READ_TOOLS,
      ...homeTools
        .filter((tool) => tool.requiresApproval)
        .map((tool) => tool.name),
    ];
    const sessionId = () => explicitSessionId;
    const handler = permissions.permissionHandler(
      permissionSessionId,
      sessionId
    );
    const onEvent = (event: NormalizedEvent) =>
      eventLog.appendEvent(eventSessionId, event);
    if (
      mcpRegistration &&
      mcp.addServer &&
      mcp.checkServer &&
      !isChatOnly &&
      (!decoration || decoration.directInspections) &&
      explicitSessionId === permissionSessionId
    ) {
      const connect = mcpConnectTool({
        registration: mcpRegistration,
        registry: mcp,
        permission: handler,
        emit: onEvent,
        interactive: () => decoration?.interactiveTurn?.() ?? true,
      });
      sessionPolicy.registerTools([connect.name]);
      homeTools.push(connect);
    }
    const onStop =
      sessionStop ??
      (() => {
        void state.openedSessions.get(eventSessionId)?.session.abort();
      });
    return {
      model: sessionModel ?? options.model,
      mediaJournal: () =>
        !explicitSessionId.startsWith("thebe-im-") &&
        !isChatOnly &&
        !session?.acpWorkspaceId &&
        explicitSessionId === permissionSessionId &&
        sessionCallerId === callerId &&
        (!decoration || decoration.interactiveTurn?.()) &&
        turns.interactiveTurns.has(explicitSessionId) &&
        !permissions.nonInteractiveRuns.has(explicitSessionId)
          ? mediaJournal
          : undefined,
      ...(!isChatOnly &&
      (!usesIsolatedTools ||
        (decoration.directInspections && decoration.interactiveTurn))
        ? (() => {
            const runtimeMcp = createRuntimeMcpOptions(mcp, {
              mainTurn: decoration?.interactiveTurn,
              policy: sessionPolicy,
              audit,
              sessionId,
              onEvent,
              onStop,
            });
            return runtimeMcp ? { mcp: runtimeMcp } : {};
          })()
        : {}),
      customTools: isChatOnly
        ? []
        : wrapCustomTools(homeTools, {
            policy: sessionPolicy,
            audit,
            // What a call that asks for approval did is worth reading afterwards, not only hashing.
            summarizeCall: (name) => toolsRequiringApproval.includes(name),
            toolWatchdogMs: options.toolWatchdogMs,
            modelResultLimit:
              options.modelResultLimit && options.modelResultLimit > 0
                ? options.modelResultLimit
                : undefined,
            sessionId,
            onEvent,
            onStop,
          }),
      builtinTools: effectiveBuiltinTools,
      turnToolHints: decoration?.turnToolHints,
      ...(decoration?.interactiveTurn
        ? {
            recallMethods: (prompt: string) => {
              if (!decoration.interactiveTurn?.()) return "";
              const snapshot = memoryStore?.load();
              return [
                withUserInstructions("", settings.instructions()),
                settings.languagePreference(),
                assistantPlaybooks(prompt),
                snapshot && withMemory("", snapshot),
                snapshot && recallMethods(snapshot, prompt),
              ]
                .filter(Boolean)
                .join("\n")
                .trim();
            },
          }
        : {}),
      systemPrompt: decoration?.isolatedPrompt
        ? [isolatedBasePrompt(options.systemPrompt), decoration.isolatedPrompt]
            .filter(Boolean)
            .join("\n\n")
        : currentSystemPrompt(),
      enabledResources: isChatOnly || usesIsolatedTools ? [] : enabledResources,
      ...(workspacePath ? { cwd: workspacePath, workspacePath } : {}),
      permissionHandler: controls?.guard(handler) ?? handler,
      fullAccess: () =>
        permissions.modeFor(explicitSessionId) === "bypassPermissions",
      toolsRequiringApproval,
      autoCompact: settings.autoCompactOverride(),
    };
  }

  const registry = createSessionRegistry({
    runtime: options.runtime,
    state,
    lookup: state.lookup,
    persist: state.persist,
    stamp: state.stamp,
    createSessionOptions: sessionOptions,
    cancelAutoSummary: autoSummary.cancel,
    removeEventLog: eventLog.removeSession,
    hasPending: permissions.hasPendingFor,
    idleTimeoutMs:
      options.sessionIdleTimeoutMs === undefined
        ? DEFAULT_SESSION_IDLE_TIMEOUT_MS
        : options.sessionIdleTimeoutMs,
  });
  getActive = () => registry.active;

  const { runPrompt, interruptSession } = createPromptRunner({
    options,
    turns,
    state,
    registry,
    permissions,
    policy,
    audit,
    tokenUsage,
    autoSummary,
    eventLog,
    listingCards,
    downloadReferences,
    resourcesNeedingReload,
    checkNotQuiesced,
  });

  const subagentParentCancellers = new Set<
    (parentSessionId: string) => Promise<void>
  >();
  function registerSubagentParentCanceller(
    canceller: (parentSessionId: string) => Promise<void>
  ): () => void {
    subagentParentCancellers.add(canceller);
    return () => subagentParentCancellers.delete(canceller);
  }
  async function cancelSubagentsForParent(
    parentSessionId: string
  ): Promise<void> {
    await Promise.all(
      [...subagentParentCancellers].map((canceller) =>
        canceller(parentSessionId)
      )
    );
  }

  // The policy allows exactly the tools the host builds: no second list to keep in step with them.
  policy.registerTools([
    ...baseTools().map((tool) => tool.name),
    ...(downloadReferences ? ["write_plan_submit"] : []),
    ...APP_CONTROL_TOOL_NAMES,
  ]);

  return {
    options,
    tokenUsage,
    writePlans: writePlans.review,
    now,
    callerId,
    policy,
    audit,
    store,
    mcp,
    mediaJournal,
    enabledResources,
    workspacePath,
    outputDirectory,
    builtinTools,
    workerSystemPrompt: baseSystemPrompt,
    get systemPrompt() {
      return currentSystemPrompt();
    },
    ...eventLog,
    listingCards,
    ...state,
    ...permissions,
    setPermissionMode: settings.setPermissionMode,
    updatePermissionMode: settings.updatePermissionMode,
    getAgentSettings: settings.getAgentSettings,
    updateAgentSettings: settings.updateAgentSettings,
    setAutoCompact: settings.setAutoCompact,
    setAutoSummaryEnabled: settings.setAutoSummaryEnabled,
    setAutoSummaryDelayMs: settings.setAutoSummaryDelayMs,
    autoSummaryEnabled: autoSummary.enabled,
    autoSummaryDelayMs: autoSummary.delayMs,
    memoryView,
    applyMemory,
    cancelAutoSummary: autoSummary.cancel,
    nonActiveSessions: state.nonActiveSessions,
    registerSession: registry.registerSession,
    openSession: registry.openSession,
    readMessages: registry.readMessages,
    reapIdleSessions: registry.reapIdleSessions,
    startReaper: registry.startReaper,
    stopReaper: registry.stopReaper,
    get active() {
      return registry.active;
    },
    set active(value: OpenedSession | undefined) {
      registry.active = value;
    },
    checkNotQuiesced,
    clientToolBridge,
    resourcesNeedingReload,
    baseTools,
    setMcpRegistration(registration: McpRegistration) {
      mcpRegistration = registration;
    },
    sessionOptions,
    setSessionOptionsDecorator(
      decorator:
        | ((thebeSessionId: string) => SessionOptionsDecoration | undefined)
        | undefined
    ): void {
      decorateSessionOptions = decorator;
    },
    runPrompt,
    interruptSession,
    pipelineAdvancer,
    pipelineBook,
    downloadReferences,
    setPipelinePlacementLookup(lookup: typeof pipelinePlacementLookup) {
      pipelinePlacementLookup = lookup;
    },
    registerSubagentParentCanceller,
    cancelSubagentsForParent,
  };
}

export type AgentContext = ReturnType<typeof createAgentContext>;

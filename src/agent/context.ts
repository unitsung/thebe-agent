import { PI_RUNTIME_ID } from "./runtime/interface.ts";
import {
  createPromptRunner,
  createPromptTurns,
} from "./conversation/prompt-runner.ts";
import {
  buildSystemPrompt,
  isolatedBasePrompt,
} from "./conversation/system-prompt.ts";
import {
  isUnattended,
  mandateAllows,
  mandateRefusal,
} from "./orchestration/tickets/mandate.ts";
import { createHomelabTools } from "./tools/homelab-tools.ts";
import type { TicketMandate } from "./orchestration/tickets/types.ts";
import { join, resolve } from "node:path";
import { createTokenUsage } from "./observability/usage/tokens.ts";
import { realpath } from "node:fs/promises";
import { createAuditLog, hashParameters } from "./security/audit-log.ts";
import { createPolicyEngine } from "./security/policy-engine.ts";
import {
  PI_BUILTIN_TOOLS,
  TOOLS_REQUIRING_APPROVAL,
  type CustomToolDefinition,
  type EnabledResource,
  type NormalizedEvent,
  type PermissionPreflightDecision,
  type PermissionRequest,
  type RuntimeModelRef,
} from "./runtime/index.ts";
import { commandGuardPreflight } from "./security/commands/command-risk.ts";
import { acceptEditsApproves } from "./security/session-policies.ts";
import { buildIsolationReport } from "./security/isolation.ts";
import { remoteBashAllowed as remoteBashHostAllowed } from "./security/session-policies.ts";
import {
  mcpWritesAllowed as mcpWritesHostAllowed,
  mcpWritesNeedApproval as mcpWritesHostNeedApproval,
} from "./security/session-policies.ts";
import {
  resolveHostSecurity,
  sandboxForcedOff,
  setConfiguredSandboxEnabled,
} from "./security/host-security.ts";
import {
  configureNetworkAllowlist,
  networkAllowedDomains,
  networkDeniedDomains,
  parseNetworkHostList,
  setNetworkAllowlist,
} from "./security/network-policy.ts";
import { createContainerTools } from "./tools/container-tools.ts";
import { createNavidromeTools } from "./tools/navidrome-tools.ts";
import { createMusicResearchTools } from "./tools/music-sources-tools.ts";
import { createMusicSourcesTools } from "./tools/music-sources-tools.ts";
import { createWebSearchTools } from "./tools/web-search-tools.ts";
import { createServiceAPITools } from "./tools/service-api-tools.ts";
import {
  allPipelineToolNames,
  canRunPipelineJobs,
  createPipelineTools,
  resolvePipelineFiles,
} from "./tools/pipeline-tools.ts";
import {
  createJobBook,
  type PlacementContext,
} from "./capabilities/pipeline/job-runner.ts";
import { createFileJobStore } from "./capabilities/pipeline/job-store.ts";
import { createWritePlans } from "./capabilities/pipeline/write-plans.ts";
import { createDownloadReferences } from "./capabilities/pipeline/download-references.ts";
import {
  createDownloadControls,
  type SessionDownloadControls,
} from "./capabilities/pipeline/download-controls.ts";
import {
  createPipelineAdvancer,
  DEFAULT_INTERVAL_MS as PIPELINE_ADVANCE_INTERVAL_MS,
} from "./capabilities/pipeline/advancer.ts";
import {
  serviceCallContext,
  SERVICE_API_OPERATION_PREFIX,
  SERVICE_API_WRITE_TOOL_NAME,
} from "./capabilities/service-api.ts";
import {
  createImmichSearchTools,
  createMediaLibraryTools,
} from "./tools/media-library-tools.ts";
import { createEmptyMcpRegistry } from "./extensions/mcp.ts";
import { createAgentStore } from "./store.ts";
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
import { createPermissionControl } from "./security/permission-control.ts";
import {
  createSessionRegistry,
  DEFAULT_SESSION_IDLE_TIMEOUT_MS,
} from "./conversation/sessions/registry.ts";
import { createSessionState } from "./conversation/sessions/state.ts";
import type { OpenedSession } from "./conversation/sessions/state.ts";
import {
  createWorkspaceAccessPolicy,
  toProductPendingPermission,
  WORKSPACE_READ_TOOLS,
} from "./security/permissions.ts";
import {
  applyMemoryOperations,
  emptyMemory,
  memoryBytes,
  MEMORY_LIMIT_BYTES,
  MEMORY_TARGETS,
  withMemory,
  recallMethods,
  type MemoryOperation,
  type MemoryTarget,
} from "./conversation/memory/memory.ts";
import { createMemoryTools, type MemoryView } from "./tools/memory-tool.ts";
import {
  checkAgentInstructions,
  clampStoredInstructions,
  withUserInstructions,
} from "./settings/instructions.ts";
import {
  DEFAULT_AGENT_AUTO_COMPACT,
  DEFAULT_AGENT_MAX_SUBAGENT_CONCURRENCY,
  DEFAULT_AGENT_MAX_SUBAGENTS_PER_PARENT,
  normalizeAgentAutoSummaryDelay,
  normalizeAgentSubagentLimit,
  type AgentSettingKey,
  type AgentSettingSource,
  type AgentSettings,
  type AgentSettingsPatch,
} from "./settings/product.ts";

export function createAgentContext(inputOptions: CreateThebeAgentOptions) {
  const storedSettings = inputOptions.settingsStore?.load() ?? {};
  const options: CreateThebeAgentOptions = {
    ...inputOptions,
    mainSessionModel:
      inputOptions.mainSessionModel ??
      (inputOptions.runtime.runtimeId === PI_RUNTIME_ID
        ? storedSettings.mainSessionModel
        : undefined),
    autoCompact: inputOptions.autoCompact ?? storedSettings.autoCompact,
    autoSummary: inputOptions.autoSummary ?? storedSettings.autoSummary,
    autoSummaryDelayMs:
      inputOptions.autoSummaryDelayMs ?? storedSettings.autoSummaryDelayMs,
    permissionMode:
      inputOptions.permissionMode ?? storedSettings.permissionMode,
    maxSubagentConcurrency:
      inputOptions.maxSubagentConcurrency ??
      storedSettings.maxSubagentConcurrency,
    maxSubagentsPerParent:
      inputOptions.maxSubagentsPerParent ??
      storedSettings.maxSubagentsPerParent,
    workspacePath: inputOptions.workspacePath ?? storedSettings.workspacePath,
    outputDirectory:
      inputOptions.outputDirectory ?? storedSettings.outputDirectory,
    instructions: inputOptions.instructions ?? storedSettings.instructions,
    enabledResources:
      inputOptions.enabledResources ?? storedSettings.enabledResources,
  };
  const now = options.now ?? (() => new Date());
  const tokenUsage = createTokenUsage(options.agentStoreDir, now);
  const callerId = options.callerId ?? "default";
  const workspacePath = (() => {
    const configured =
      options.workspacePath?.trim() || process.env.THEBE_WORKSPACE_DIR?.trim();
    return configured ? resolve(configured) : undefined;
  })();
  const outputDirectory = (() => {
    const configured =
      options.outputDirectory?.trim() || process.env.THEBE_OUTPUT_DIR?.trim();
    return configured
      ? resolve(configured)
      : workspacePath
        ? join(workspacePath, ".thebe", "outputs")
        : undefined;
  })();
  const settingSources: Record<AgentSettingKey, AgentSettingSource> = {
    autoCompact:
      inputOptions.autoCompact !== undefined ||
      storedSettings.autoCompact !== undefined
        ? "configured"
        : "default",
    autoSummary:
      inputOptions.autoSummary !== undefined ||
      storedSettings.autoSummary !== undefined
        ? "configured"
        : "default",
    autoSummaryDelayMs:
      inputOptions.autoSummaryDelayMs !== undefined ||
      storedSettings.autoSummaryDelayMs !== undefined
        ? "configured"
        : "default",
    permissionMode:
      inputOptions.permissionMode !== undefined ||
      storedSettings.permissionMode !== undefined
        ? "configured"
        : "default",
    maxSubagentConcurrency:
      inputOptions.maxSubagentConcurrency !== undefined ||
      storedSettings.maxSubagentConcurrency !== undefined
        ? "configured"
        : "default",
    maxSubagentsPerParent:
      inputOptions.maxSubagentsPerParent !== undefined ||
      storedSettings.maxSubagentsPerParent !== undefined
        ? "configured"
        : "default",
    workspacePath:
      inputOptions.workspacePath || storedSettings.workspacePath
        ? "configured"
        : process.env.THEBE_WORKSPACE_DIR?.trim()
          ? "environment"
          : "default",
    outputDirectory:
      inputOptions.outputDirectory || storedSettings.outputDirectory
        ? "configured"
        : process.env.THEBE_OUTPUT_DIR?.trim()
          ? "environment"
          : workspacePath
            ? "derived"
            : "default",
    instructions:
      inputOptions.instructions !== undefined ||
      storedSettings.instructions !== undefined
        ? "configured"
        : "default",
    sandboxEnabled: sandboxForcedOff()
      ? sandboxForcedOff()!.source
      : storedSettings.sandboxEnabled !== undefined
        ? "configured"
        : "default",
  };
  setConfiguredSandboxEnabled(storedSettings.sandboxEnabled);
  let sandboxEnabledSetting = storedSettings.sandboxEnabled;
  configureNetworkAllowlist({
    allowedDomains: storedSettings.sandboxAllowedDomains ?? [],
    deniedDomains: storedSettings.sandboxDeniedDomains ?? [],
    persist: (patch) => options.settingsStore?.save(patch),
  });
  const workspaceAccess = workspacePath
    ? createWorkspaceAccessPolicy(workspacePath)
    : {
        workspacePath: undefined,
        async preflight(): Promise<"ask"> {
          return "ask";
        },
      };
  // The guard is always on and files stay in the workspace; the host only picks the sandbox.
  const hostSecurity = resolveHostSecurity();
  const commandGuard = hostSecurity.commandGuard;
  // Host-only gate for running a client-supplied command (THEBE_REMOTE_BASH).
  const remoteBashAllowed =
    options.remoteBashAllowed ?? remoteBashHostAllowed();
  // Host-only gate for write tools over /mcp (THEBE_MCP_WRITES).
  const mcpWritesAllowed = options.mcpWritesAllowed ?? mcpWritesHostAllowed();
  // THEBE_MCP_WRITES=approval: each /mcp write waits for a person at /v1/mcp-approvals.
  const mcpWritesApproval =
    mcpWritesAllowed &&
    (options.mcpWritesApproval ?? mcpWritesHostNeedApproval());
  // Critical commands (storage destruction, disk writes, container breakouts)
  // never reach approval: policy denies them. Dangerous ones still ask, with the
  // risk raised for the approval UI, and everything else falls through to the
  // workspace policy.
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
    if (commandGuard && !fullAccess) {
      const guarded = commandGuardPreflight(request.toolName, request.args, {
        workspacePath,
        allowGlobalEscapes: hostSecurity.workspaceEscapes,
        dockerGuard: hostSecurity.dockerGuard,
      });
      if (guarded) return guarded;
    }
    return workspaceAccess.preflight(request);
  };
  /**
   * Whether a command the client already had approved may run. The command guard applies even if
   * the host switched it off for model tool calls: this route never runs an unguarded command, and
   * a command the guard would only ask about (dangerous) is refused, not left to the client.
   */
  const remoteCommandDecision = (command: string): "allow" | "deny" =>
    commandGuardPreflight(
      "bash",
      { command },
      {
        workspacePath,
        allowGlobalEscapes: hostSecurity.workspaceEscapes,
        dockerGuard: hostSecurity.dockerGuard,
      }
    )
      ? "deny"
      : "allow";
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
  // Read when a session is opened, so a change reaches new sessions and an open one keeps the
  // prompt it started with (its provider cache stays valid).
  let instructions = clampStoredInstructions(options.instructions ?? "");
  // Memory is read the same way: when a session is opened, so writes during a session reach the
  // next one and never change the prefix the open session's provider cache holds.
  const currentSystemPrompt = (base = baseSystemPrompt) =>
    withMemory(
      withUserInstructions(base, instructions),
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

  function memoryView(): MemoryView {
    const snapshot = options.memoryStore?.load() ?? emptyMemory();
    const view = {} as MemoryView;
    for (const target of MEMORY_TARGETS) {
      view[target] = {
        entries: snapshot[target],
        usedBytes: memoryBytes(snapshot[target]),
        limitBytes: MEMORY_LIMIT_BYTES[target],
      };
    }
    return view;
  }

  // One write at a time: the model's tool and the owner's edits both read, change and save.
  let memoryQueue: Promise<unknown> = Promise.resolve();
  function applyMemory(
    target: MemoryTarget,
    operations: MemoryOperation[],
    source: "tool" | "owner"
  ) {
    const run = async () => {
      const store = options.memoryStore;
      if (!store) {
        return {
          ok: false as const,
          error: "memory is not enabled on this Core",
          entries: [] as string[],
          view: memoryView(),
        };
      }
      const startedAt = Date.now();
      const snapshot = store.load();
      const result = applyMemoryOperations(
        snapshot[target],
        target,
        operations
      );
      if (result.ok && result.changed) {
        await store.save({ ...snapshot, [target]: result.entries });
      }
      await audit?.append({
        method: source === "tool" ? "memory.tool" : "memory.edit",
        parameterHash: hashParameters({ target, operations }),
        responseBytes: result.ok ? memoryBytes(result.entries) : 0,
        budgetConsumed: 0,
        redactionFired: false,
        result: result.ok ? "ok" : "denied",
        durationMs: Date.now() - startedAt,
      });
      return { ...result, view: memoryView() };
    };
    const next = memoryQueue.then(run, run);
    memoryQueue = next.catch(() => undefined);
    return next;
  }
  // One durable job set shared by the pipeline tools and the background
  // advancer, so a job keeps moving after the app session that started it stops.
  const pipelineProviders = options.pipeline;
  const downloadReferences = pipelineProviders?.downloads
    ? createDownloadReferences(pipelineProviders.downloads, now)
    : undefined;
  const downloadControls =
    pipelineProviders?.downloads && downloadReferences
      ? createDownloadControls(
          pipelineProviders.downloads,
          downloadReferences,
          now,
          options.artifactStore
        )
      : undefined;
  const writePlans = createWritePlans({
    dir: options.agentStoreDir
      ? join(options.agentStoreDir, "write-plans")
      : undefined,
    audit,
    provider: pipelineProviders?.downloads,
    references: downloadReferences,
    now,
    checkNotQuiesced,
    preflight: async (id, request) => {
      await state.lookup(id);
      return permissions.permissionHandler(id).preflight(request);
    },
  });
  const turns = createPromptTurns();
  const { interactiveTurns, inspectionTurns, planOwners, legacyLists } = turns;
  const pipelineBook =
    pipelineProviders && canRunPipelineJobs(pipelineProviders)
      ? createJobBook(
          {
            downloads: pipelineProviders.downloads,
            transfer: pipelineProviders.transfer,
            files: resolvePipelineFiles(pipelineProviders),
            libraries: pipelineProviders.libraries,
            media: pipelineProviders.media,
          },
          pipelineProviders.jobStore ??
            (options.agentStoreDir
              ? createFileJobStore(
                  join(options.agentStoreDir, "pipeline-jobs.json")
                )
              : undefined)
        )
      : undefined;
  const pipelineAdvancer = pipelineBook
    ? createPipelineAdvancer({
        book: pipelineBook,
        intervalMs: PIPELINE_ADVANCE_INTERVAL_MS,
        isQuiesced: () => options.runtime.isQuiesced(),
        onError: (error) =>
          void audit
            ?.append({
              method: "pipeline.advancer_error",
              parameterHash: hashParameters({
                message: error instanceof Error ? error.message : String(error),
              }),
              responseBytes: 0,
              budgetConsumed: 0,
              redactionFired: false,
            })
            .catch(() => {}),
      })
    : undefined;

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

  /**
   * Whether this session is in bypass. Read from live metadata, so a toggle
   * takes effect on the next tool call without reopening the session.
   */
  function isSessionFullAccess(thebeSessionId?: string): boolean {
    return permissions.modeFor(thebeSessionId) === "bypassPermissions";
  }

  /** The mode a session set for itself. */
  function sessionModeOf(
    thebeSessionId?: string
  ): import("./runtime/interface.ts").PermissionMode | undefined {
    if (!thebeSessionId) return undefined;
    const meta = state.memory.get(thebeSessionId);
    return (
      meta?.permissionMode ??
      (meta?.fullAccess === true ? "bypassPermissions" : undefined)
    );
  }

  let sandboxChecked: { at: number; enforced: boolean } | undefined;
  /** Whether a sandbox that really confines commands will run them (probed, then kept for a minute). */
  function sandboxEnforced(): boolean {
    if (resolveHostSecurity().sandboxMode !== "os") return false;
    const now = Date.now();
    if (!sandboxChecked || now - sandboxChecked.at > 60_000) {
      const { sandbox } = buildIsolationReport({
        workspacePath,
        runtimeId: options.runtime.runtimeId,
      });
      sandboxChecked = {
        at: now,
        enforced: sandbox.enforced && !sandbox.fallback,
      };
    }
    return sandboxChecked.enforced;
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
    autoApprove: (request) =>
      acceptEditsApproves(request, {
        workspacePath,
        sandboxEnforced,
        commandGuard,
        guard: {
          workspacePath,
          allowGlobalEscapes: hostSecurity.workspaceEscapes,
          dockerGuard: hostSecurity.dockerGuard,
        },
      }),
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
    preflight,
    workspaceReadTools: WORKSPACE_READ_TOOLS,
    lookupRemembered,
    active: () => getActive(),
    openedSessions: state.openedSessions,
    lookup: state.lookup,
    persist: state.persist,
    updateMeta: state.updateMeta,
    touchMeta: state.touchMeta,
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

  let autoCompactOverride = options.autoCompact;

  function getAgentSettings(): AgentSettings {
    const maxSubagentConcurrency = normalizeAgentSubagentLimit(
      options.maxSubagentConcurrency,
      DEFAULT_AGENT_MAX_SUBAGENT_CONCURRENCY
    );
    const maxSubagentsPerParent = Math.min(
      maxSubagentConcurrency,
      normalizeAgentSubagentLimit(
        options.maxSubagentsPerParent,
        DEFAULT_AGENT_MAX_SUBAGENTS_PER_PARENT
      )
    );
    return {
      autoCompact: autoCompactOverride ?? DEFAULT_AGENT_AUTO_COMPACT,
      autoSummary: autoSummary.enabled(),
      autoSummaryDelayMs: normalizeAgentAutoSummaryDelay(autoSummary.delayMs()),
      permissionMode: permissions.permissionMode(),
      maxSubagentConcurrency,
      maxSubagentsPerParent,
      workspacePath,
      outputDirectory,
      instructions,
      sandboxEnabled: sandboxForcedOff()
        ? false
        : (sandboxEnabledSetting ?? true),
      sandboxAllowedDomains: [...networkAllowedDomains()],
      sandboxDeniedDomains: [...networkDeniedDomains()],
      sources: {
        ...settingSources,
        sandboxEnabled: sandboxForcedOff()
          ? sandboxForcedOff()!.source
          : sandboxEnabledSetting !== undefined
            ? "configured"
            : "default",
      },
      persistence: { enabled: Boolean(options.settingsStore) },
      mutable: sandboxForcedOff()
        ? [
            "autoCompact",
            "autoSummary",
            "autoSummaryDelayMs",
            "instructions",
            "sandboxAllowedDomains",
            "sandboxDeniedDomains",
          ]
        : [
            "autoCompact",
            "autoSummary",
            "autoSummaryDelayMs",
            "instructions",
            "sandboxEnabled",
            "sandboxAllowedDomains",
            "sandboxDeniedDomains",
          ],
    };
  }

  async function updateAgentSettings(
    patch: AgentSettingsPatch
  ): Promise<AgentSettings> {
    checkNotQuiesced();
    const normalizedPatch: AgentSettingsPatch = {
      ...(patch.autoCompact !== undefined
        ? { autoCompact: patch.autoCompact }
        : {}),
      ...(patch.autoSummary !== undefined
        ? { autoSummary: patch.autoSummary }
        : {}),
      ...(patch.autoSummaryDelayMs !== undefined
        ? {
            autoSummaryDelayMs: normalizeAgentAutoSummaryDelay(
              patch.autoSummaryDelayMs
            ),
          }
        : {}),
    };
    let nextInstructions: string | undefined;
    if (patch.instructions !== undefined) {
      const checked = checkAgentInstructions(patch.instructions);
      if (!checked.ok) throw httpError(400, checked.message, "invalid_body");
      nextInstructions = checked.value;
      normalizedPatch.instructions = nextInstructions;
    }
    if (patch.sandboxEnabled !== undefined) {
      const forced = sandboxForcedOff();
      if (forced) throw httpError(400, forced.message, "invalid_body");
      normalizedPatch.sandboxEnabled = patch.sandboxEnabled;
    }
    if (patch.sandboxAllowedDomains !== undefined) {
      const parsed = parseNetworkHostList(
        patch.sandboxAllowedDomains,
        "sandboxAllowedDomains"
      );
      if (!parsed.ok) throw httpError(400, parsed.message, "invalid_body");
      normalizedPatch.sandboxAllowedDomains = parsed.hosts;
    }
    if (patch.sandboxDeniedDomains !== undefined) {
      const parsed = parseNetworkHostList(
        patch.sandboxDeniedDomains,
        "sandboxDeniedDomains"
      );
      if (!parsed.ok) throw httpError(400, parsed.message, "invalid_body");
      normalizedPatch.sandboxDeniedDomains = parsed.hosts;
    }
    await options.settingsStore?.save(normalizedPatch);
    if (normalizedPatch.sandboxEnabled !== undefined) {
      sandboxEnabledSetting = normalizedPatch.sandboxEnabled;
      setConfiguredSandboxEnabled(normalizedPatch.sandboxEnabled);
      settingSources.sandboxEnabled = "configured";
    }
    if (
      normalizedPatch.sandboxAllowedDomains !== undefined ||
      normalizedPatch.sandboxDeniedDomains !== undefined
    ) {
      setNetworkAllowlist({
        ...(normalizedPatch.sandboxAllowedDomains !== undefined
          ? { allowedDomains: normalizedPatch.sandboxAllowedDomains }
          : {}),
        ...(normalizedPatch.sandboxDeniedDomains !== undefined
          ? { deniedDomains: normalizedPatch.sandboxDeniedDomains }
          : {}),
      });
    }
    if (nextInstructions !== undefined) {
      instructions = nextInstructions;
      settingSources.instructions = "configured";
      await audit?.append({
        method: "settings.instructions",
        parameterHash: hashParameters({ instructions: nextInstructions }),
        responseBytes: Buffer.byteLength(nextInstructions, "utf8"),
        budgetConsumed: 0,
        redactionFired: false,
        result: "ok",
      });
    }
    if (normalizedPatch.autoCompact !== undefined) {
      autoCompactOverride = normalizedPatch.autoCompact;
      settingSources.autoCompact = "configured";
    }
    if (normalizedPatch.autoSummary !== undefined) {
      setAutoSummaryEnabled(normalizedPatch.autoSummary);
    }
    if (normalizedPatch.autoSummaryDelayMs !== undefined) {
      setAutoSummaryDelayMs(normalizedPatch.autoSummaryDelayMs);
    }
    return getAgentSettings();
  }

  async function updatePermissionMode(
    value: import("./runtime/interface.ts").PermissionMode
  ): Promise<import("./runtime/interface.ts").PermissionMode> {
    checkNotQuiesced();
    await options.settingsStore?.save({ permissionMode: value });
    setPermissionMode(value);
    return permissions.permissionMode();
  }

  function setPermissionMode(
    value: import("./runtime/interface.ts").PermissionMode
  ): void {
    permissions.setPermissionMode(value);
    for (const turn of inspectionTurns.values()) turn.clear();
    settingSources.permissionMode = "configured";
  }

  /** Whether this host permits the full-access preset at all (read-only). */
  function getFullAccessSupport(): { allowed: boolean } {
    return { allowed: true };
  }

  /**
   * Set the permission mode of one session, or return it to the host's default with `undefined`.
   * The mode belongs to the single session and never changes the host default, so schedules,
   * background goals, subagents and `/mcp` callers are unaffected.
   */
  async function setSessionPermissionMode(
    thebeSessionId: string,
    mode: import("./runtime/interface.ts").PermissionMode | undefined
  ): Promise<{
    thebeSessionId: string;
    mode: import("./runtime/interface.ts").PermissionMode;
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

  /** The permission mode a session runs in now. */
  async function sessionPermissionMode(thebeSessionId: string): Promise<{
    thebeSessionId: string;
    mode: import("./runtime/interface.ts").PermissionMode;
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

  function setAutoSummaryEnabled(value: boolean): void {
    autoSummary.setEnabled(value);
    settingSources.autoSummary = "configured";
  }

  function setAutoSummaryDelayMs(value: number): void {
    autoSummary.setDelayMs(value);
    settingSources.autoSummaryDelayMs = "configured";
  }

  function checkNotQuiesced(): void {
    if (options.runtime.isQuiesced()) {
      throw httpError(
        503,
        "System is quiesced for maintenance; write operations are temporarily disabled"
      );
    }
  }

  // Bound by the composition root once the Ticket store exists. Until then a session has no Ticket, and
  // no Mandate covers a write.
  let mandateLookup:
    | ((thebeSessionId: string) => Promise<TicketMandate | undefined>)
    | undefined;
  let pipelinePlacementLookup:
    | ((sessionId: string) => Promise<PlacementContext | undefined>)
    | undefined;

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
    if (options.navidrome) {
      tools.push(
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
    if (options.musicResearch)
      tools.push(
        ...createMusicResearchTools(
          options.musicResearch,
          toolPolicy,
          toolCallerId,
          researchBudget
        ).map(unlessWebSearchOff)
      );
    if (options.musicSources)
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
    if (options.emby)
      tools.push(...createMediaLibraryTools("emby", options.emby, toolOptions));
    if (options.jellyfin) {
      tools.push(
        ...createMediaLibraryTools("jellyfin", options.jellyfin, toolOptions)
      );
    }
    if (options.immich)
      tools.push(...createImmichSearchTools(options.immich, toolOptions));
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
      tools.push(
        ...createMemoryTools({
          apply: (target, operations, source) =>
            applyMemory(target, operations, source),
        })
      );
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
          // The stdio ACP host has no paired App to answer client tool requests.
          session?.acpWorkspaceId === undefined
        ));
    if (decoration?.directInspections && !isChatOnly) {
      // Build from the native providers only. Never expose extensions or download controls here.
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
    const onStop =
      sessionStop ??
      (() => {
        void state.openedSessions.get(eventSessionId)?.session.abort();
      });
    return {
      model: sessionModel ?? options.model,
      ...(!isChatOnly && !usesIsolatedTools
        ? (() => {
            const runtimeMcp = createRuntimeMcpOptions(mcp, {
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
      ...(decoration?.interactiveTurn && memoryStore
        ? {
            recallMethods: (prompt: string) =>
              decoration.interactiveTurn?.()
                ? recallMethods(memoryStore.load(), prompt)
                : "",
          }
        : {}),
      systemPrompt: decoration?.isolatedPrompt
        ? [
            currentSystemPrompt(isolatedBasePrompt(options.systemPrompt)),
            decoration.isolatedPrompt,
          ]
            .filter(Boolean)
            .join("\n\n")
        : currentSystemPrompt(),
      enabledResources: isChatOnly || usesIsolatedTools ? [] : enabledResources,
      ...(workspacePath ? { cwd: workspacePath, workspacePath } : {}),
      permissionHandler: controls?.guard(handler) ?? handler,
      fullAccess: () => isSessionFullAccess(explicitSessionId),
      toolsRequiringApproval,
      autoCompact: autoCompactOverride,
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
    foreignMessages: options.foreignSessionMessages,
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
    enabledResources,
    workspacePath,
    outputDirectory,
    workspaceAccess,
    builtinTools,
    get systemPrompt() {
      return currentSystemPrompt();
    },
    ...eventLog,
    listingCards,
    ...state,
    ...permissions,
    setPermissionMode,
    get autoCompactOverride() {
      return autoCompactOverride;
    },
    set autoCompactOverride(value: boolean | undefined) {
      autoCompactOverride = value;
      if (value !== undefined) settingSources.autoCompact = "configured";
    },
    autoSummaryEnabled: autoSummary.enabled,
    autoSummaryDelayMs: autoSummary.delayMs,
    setAutoSummaryEnabled,
    setAutoSummaryDelayMs,
    getAgentSettings,
    updateAgentSettings,
    memoryView,
    applyMemory,
    updatePermissionMode,
    getFullAccessSupport,
    remoteBashAllowed,
    mcpWritesAllowed,
    mcpWritesApproval,
    remoteCommandDecision,
    setSessionFullAccess,
    setSessionPermissionMode,
    sessionPermissionMode,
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
    setMandateLookup(
      lookup: (thebeSessionId: string) => Promise<TicketMandate | undefined>
    ): void {
      mandateLookup = lookup;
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
    lookupRemembered,
    takeMandateDenial: permissions.takeMandateDenial,
    registerSubagentParentCanceller,
    cancelSubagentsForParent,
  };
}

export type AgentContext = ReturnType<typeof createAgentContext>;

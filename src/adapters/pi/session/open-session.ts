import type {
  ExtensionAPI,
  LoadExtensionsResult,
  ModelRuntime,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { createStaleToolResultExtension } from "./stale-tool-results.ts";
import { createRelevantToolSearchExtension } from "./tool-search.ts";
import { mediaCheckExtension } from "./media-check.ts";
import { mediaReads } from "../../../agent/orchestration/media-check.ts";
import { maskModelPayload } from "../../../agent/security/model-privacy.ts";
import { createAstrLinkScan } from "./astrlink.ts";
import { episodeTitleReference } from "./episode-title.ts";
import { randomUUID } from "node:crypto";
import type {
  CreateRuntimeSessionOptions,
  NormalizedEvent,
  PermissionRequest,
  RuntimeModelRef,
  RuntimeSession,
} from "../../../agent/runtime/interface.ts";
import { PI_BUILTIN_TOOLS } from "../../../agent/runtime/interface.ts";
import { httpError } from "../../../agent/types.ts";
import {
  permissionRisk,
  summarizeArgs,
} from "../../../agent/security/redaction.ts";
import { createExplicitResourceLoader } from "../sdk/load-pi.ts";
import type { PiSdk } from "../sdk/load-pi.ts";
import { sanitizeBashEnv } from "../../../agent/security/session-policies.ts";
import { resolveHostSecurity } from "../../../agent/security/host-security.ts";
import { wrapOsSandboxCommand } from "../../../agent/security/os-sandbox.ts";
import {
  NETWORK_PERMISSION_TOOL,
  trackSandboxedCommand,
  type NetworkDecision,
} from "../../../agent/security/network-policy.ts";
import type { loadRuntimePreferences } from "../../../agent/settings/user-config.ts";
import {
  loadPiPackageExtensions,
  resolveInstalledPackageResources,
} from "../packages.ts";
import type { PiSession } from "./pi-tools.ts";
import {
  createToolGuardExtension,
  createMcpTransportFactory,
  toPiMcpConfig,
} from "./mcp-extension.ts";
import { toPiTool } from "./pi-tools.ts";
import { createToolNameMap } from "./pi-tools.ts";
import { wrapSession as wrapPiSession } from "./wrap-session.ts";
import { createProviderObserver } from "./provider-activity.ts";

import type { BackgroundTaskRegistry } from "./background-tasks.ts";

const sessionToolControllers = new WeakMap<
  object,
  Map<string, AbortController>
>();
const sessionWorkspaces = new WeakMap<object, string>();

export type PiSessionWrapperEntry = {
  create: CreateRuntimeSessionOptions;
  listeners: Set<(event: NormalizedEvent) => void>;
  workspacePath: string;
};

type PiSessionHost = {
  stack: PiSessionWrapperEntry[];
  active(): PiSessionWrapperEntry | undefined;
};

const sessionHosts = new WeakMap<object, PiSessionHost>();

function attachEntryToHost(
  host: PiSessionHost,
  entry: PiSessionWrapperEntry
): { activate: () => void; detach: () => void } {
  host.stack.push(entry);
  return {
    activate: () => {
      const idx = host.stack.indexOf(entry);
      if (idx !== -1 && idx !== host.stack.length - 1) {
        host.stack.splice(idx, 1);
        host.stack.push(entry);
      }
    },
    detach: () => {
      const idx = host.stack.indexOf(entry);
      if (idx !== -1) {
        host.stack.splice(idx, 1);
      }
    },
  };
}

export function attachPiSessionWrapper(
  session: object,
  entry: PiSessionWrapperEntry
): { activate: () => void; detach: () => void } {
  let host = sessionHosts.get(session);
  if (!host) {
    const stack: PiSessionWrapperEntry[] = [];
    host = {
      stack,
      active: () => stack[stack.length - 1],
    };
    sessionHosts.set(session, host);
  }
  return attachEntryToHost(host, entry);
}

export function toolControllersFor(
  session: object
): Map<string, AbortController> {
  let map = sessionToolControllers.get(session);
  if (!map) {
    map = new Map();
    sessionToolControllers.set(session, map);
  }
  return map;
}

export function workspaceFor(session: object): string | undefined {
  return sessionWorkspaces.get(session);
}

type PermissionPort = {
  preflight(request: PermissionRequest): Promise<"allow" | "deny" | "ask">;
  request(request: PermissionRequest): Promise<"allow" | "deny">;
};

type DynamicPermissionPort = PermissionPort & {
  isConfigured: () => boolean;
};

function createDynamicPermissionPort(
  getState: () => PiSessionWrapperEntry
): DynamicPermissionPort {
  return {
    isConfigured: () => Boolean(getState().create.permissionHandler),
    async preflight(request: PermissionRequest) {
      const handler = getState().create.permissionHandler;
      if (!handler) return "allow";
      return (await handler.preflight?.(request)) ?? "ask";
    },
    async request(
      request: Parameters<
        NonNullable<CreateRuntimeSessionOptions["permissionHandler"]>["request"]
      >[0]
    ) {
      const state = getState();
      if (!state.create.permissionHandler) {
        return "deny";
      }
      for (const listener of state.listeners) {
        listener({
          type: "permission_requested",
          permissionId: request.permissionId,
          toolName: request.toolName,
          toolCallId: request.toolCallId,
          parentToolCallId: request.parentToolCallId,
          argsSummary: request.argsSummary,
          risk: request.risk,
        });
      }
      return state.create.permissionHandler.request(request);
    },
  };
}

export function createSessionBashOperations(
  sdk: PiSdk,
  args: {
    create: CreateRuntimeSessionOptions;
    workspacePath: string;
    backgroundTasks: BackgroundTaskRegistry;
    listeners: Set<(event: NormalizedEvent) => void>;
    getState?: () => PiSessionWrapperEntry;
    permissionHandler?: DynamicPermissionPort;
  }
) {
  const { create, workspacePath, backgroundTasks, listeners } = args;
  const fallbackState: PiSessionWrapperEntry = {
    create,
    workspacePath,
    listeners,
  };
  const currentState = () => args.getState?.() ?? fallbackState;
  const permission =
    args.permissionHandler ?? createDynamicPermissionPort(currentState);
  const fullAccessActive = () => currentState().create.fullAccess?.() === true;
  const localBash = sdk.createLocalBashOperations();

  async function askForNetworkHost(
    host: string,
    port: number | undefined
  ): Promise<NetworkDecision> {
    if (!permission.isConfigured()) {
      return { allow: false, reason: "no permission handler" };
    }
    const permissionId = randomUUID();
    const request = {
      permissionId,
      toolName: NETWORK_PERMISSION_TOOL,
      toolCallId: permissionId,
      args: { host, ...(port === undefined ? {} : { port }) },
      argsSummary: port === undefined ? host : `${host} port ${port}`,
      risk: "standard" as const,
    };
    const preflight = await permission.preflight(request);
    if (preflight === "allow") return true;
    if (preflight === "deny")
      return { allow: false, reason: "denied by policy" };
    const decision = await permission.request(request);
    if (decision === "allow") return true;
    return { allow: false, reason: "user denied" };
  }

  // Pi's spawn hook is synchronous, and wrapWithSandbox is not, so the wrap
  // lives in exec. The hook only strips secrets. Full access, a container,
  // THEBE_SANDBOX=off and a saved sandbox off skip the wrap per command; a
  // missing dependency throws inside the wrap and the command is not run bare.
  const confinedBash = {
    exec(
      command: string,
      execCwd: string,
      execOptions: {
        onData: (data: Buffer) => void;
        signal?: AbortSignal;
        timeout?: number;
        env?: NodeJS.ProcessEnv;
      }
    ) {
      return (async () => {
        const sandboxed =
          !fullAccessActive() && resolveHostSecurity().sandboxMode !== "off";
        const decisions = new Map<string, Promise<NetworkDecision>>();
        const release = sandboxed
          ? trackSandboxedCommand((params) => {
              const key = params.host.trim().toLowerCase();
              const pending = decisions.get(key);
              if (pending) return pending;
              const asked = askForNetworkHost(params.host, params.port);
              decisions.set(key, asked);
              return asked;
            })
          : undefined;
        try {
          const next = sandboxed
            ? await wrapOsSandboxCommand(command, currentState().workspacePath)
            : command;
          const env = sanitizeBashEnv(
            execOptions.env ?? { ...process.env }
          ) as NodeJS.ProcessEnv;
          return await localBash.exec(next, execCwd, { ...execOptions, env });
        } finally {
          release?.();
        }
      })();
    },
  };

  return backgroundTasks.wrap(confinedBash);
}

function abortablePiTool<T extends { execute?: (...args: never[]) => unknown }>(
  tool: T,
  controllers: Map<string, AbortController>
): T {
  const original = tool.execute;
  if (typeof original !== "function") {
    return tool;
  }
  return {
    ...tool,
    execute: async (
      toolCallId: string,
      params: unknown,
      signal?: AbortSignal
    ) => {
      const ac = new AbortController();
      controllers.set(toolCallId, ac);
      const onAbort = () => ac.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        return await (
          original as (
            toolCallId: string,
            params: unknown,
            signal?: AbortSignal
          ) => Promise<unknown>
        )(toolCallId, params, ac.signal);
      } finally {
        signal?.removeEventListener("abort", onAbort);
        controllers.delete(toolCallId);
      }
    },
  };
}

export async function openPiSession(
  sdk: PiSdk,
  args: {
    create: CreateRuntimeSessionOptions;
    loadUserConfig: () => Pick<
      ReturnType<typeof loadRuntimePreferences>,
      "plugins" | "autoCompact"
    >;
    sessionManager: SessionManager;
    cwd: string;
    agentDir?: string;
    modelRuntime: ModelRuntime;
    defaultModel?: unknown;
    resolveModelRef: ModelRuntime["getModel"];
    acquireLive: (session: PiSession, cleanup: () => void) => () => void;
    backgroundTasks: BackgroundTaskRegistry;
  }
): Promise<RuntimeSession> {
  const { create, sessionManager, cwd, acquireLive, backgroundTasks } = args;
  // The model sees a provider-safe name for each custom tool; Core keeps its own.
  const toolNames = createToolNameMap(
    create.customTools.map((tool) => tool.name)
  );
  const tools = [
    ...(create.builtinTools ?? PI_BUILTIN_TOOLS),
    ...create.customTools.map((tool) => toolNames.toWire(tool.name)),
  ];
  const hasMcp = Boolean(create.mcp);
  const hasDiscovery = hasMcp || create.customTools.length > 0;
  const { turnToolHints } = create;
  const { plugins: pluginsCfg, autoCompact: configuredAutoCompact } =
    args.loadUserConfig();
  const nasCodemodeEnabled =
    hasDiscovery && pluginsCfg?.builtin?.["nas-codemode"] !== false;
  const codemodeMode = pluginsCfg?.codemodeMode === "only" ? "only" : "on";
  const packageResources =
    args.agentDir && !create.disablePackages
      ? await resolveInstalledPackageResources({
          cwd: create.cwd ?? cwd,
          agentDir: args.agentDir,
        })
      : { extensionPaths: [], skillPaths: [] };
  const listeners = new Set<(event: NormalizedEvent) => void>();
  const initialWorkspacePath = create.cwd ?? cwd;
  const initialEntry: PiSessionWrapperEntry = {
    create,
    listeners,
    workspacePath: initialWorkspacePath,
  };
  const stack: PiSessionWrapperEntry[] = [];
  const host: PiSessionHost = {
    stack,
    active: () => stack[stack.length - 1],
  };
  const hostHandle = attachEntryToHost(host, initialEntry);
  const getActiveState = () => host.active() ?? initialEntry;
  const permissionHandler = createDynamicPermissionPort(getActiveState);
  const observeProvider = createProviderObserver(sessionManager);
  async function loadSessionExtensions() {
    const scan = createAstrLinkScan();
    let episodeTitle: Awaited<ReturnType<typeof episodeTitleReference>>;
    const extensionRuntime = sdk.createExtensionRuntime();
    let permissionExtension: LoadExtensionsResult["extensions"] = [];
    try {
      permissionExtension = [
        await sdk.loadExtensionFromFactory(
          (pi: ExtensionAPI) => {
            observeProvider(pi);
            if (scan && nasCodemodeEnabled && tools.includes("emby_search")) {
              pi.on("before_agent_start", async (event) => {
                episodeTitle = undefined;
                if (event.messageType !== "user") return;
                episodeTitle = await episodeTitleReference(event.prompt, scan);
                if (episodeTitle)
                  return {
                    systemPrompt:
                      event.systemPrompt + "\n\n" + episodeTitle.hint,
                  };
              });
              pi.on("agent_settled", () => {
                episodeTitle = undefined;
              });
            }
            let correcting = false;
            const correct = create.requestFinalCorrection;
            if (correct) {
              pi.on("turn_end", (event, ctx) => {
                if (correcting && event.toolResults.length) ctx.abort();
              });
              pi.on("agent_before_settle", async (event, ctx) => {
                const { context } = event;
                if (
                  correcting ||
                  event.outcome !== "completed" ||
                  event.continue ||
                  context.canContinue ||
                  context.pendingMessages.length
                )
                  return;
                const answer = context.llmMessages.at(-1);
                if (
                  answer?.role !== "assistant" ||
                  answer.stopReason !== "stop"
                )
                  return;
                const content = await correct(
                  answer.content
                    .filter((part) => part.type === "text")
                    .map((part) => part.text)
                    .join("")
                );
                if (!content || ctx.signal?.aborted || ctx.hasPendingMessages())
                  return;
                correcting = true;
                return {
                  entries: [
                    ...event.entries,
                    {
                      type: "custom_message" as const,
                      customType: "thebe.final-correction",
                      content,
                      display: false,
                    },
                  ],
                  continue: true,
                };
              });
            }
            pi.on("tool_call", async (event) => {
              if (correcting)
                return {
                  block: true,
                  reason: "Final correction cannot run tools",
                  terminate: true,
                };
              // Resolve before either approval gate so the user sees the actual title.
              episodeTitle?.bind(event.toolName, event.input);
              const state = getActiveState();
              if (!state.create.permissionHandler) {
                return undefined;
              }
              // The approval list, the policy and the Mandate all use Core's name for the tool.
              const toolName = toolNames.fromWire(event.toolName);
              const required = new Set(
                state.create.toolsRequiringApproval ?? []
              );
              if (!required.has(toolName)) {
                return undefined;
              }
              const permissionId = randomUUID();
              const request: PermissionRequest = {
                permissionId,
                toolName,
                toolCallId: event.toolCallId ?? permissionId,
                parentToolCallId: event.parentToolCallId,
                args: event.input,
                argsSummary: summarizeArgs(event.input),
                risk: permissionRisk(toolName),
              };
              const preflight = await permissionHandler.preflight(request);
              if (preflight === "allow") {
                return undefined;
              }
              if (preflight === "deny") {
                return {
                  block: true,
                  reason: request.denialReason ?? "denied by policy",
                };
              }
              const decision = await permissionHandler.request(request);
              if (decision !== "allow") {
                return { block: true, reason: "denied by user" };
              }
              return undefined;
            });
          },
          create.cwd ?? cwd,
          sdk.createEventBus(),
          extensionRuntime,
          "thebe://permission-gate"
        ),
      ];
    } catch (error) {
      throw new Error(
        `failed to install permission gate: ${error instanceof Error ? error.message : String(error)}`
      );
    }
    permissionExtension.push(
      await sdk.loadExtensionFromFactory(
        createToolGuardExtension(sdk, create.mcp, permissionHandler) as never,
        create.cwd ?? cwd,
        sdk.createEventBus(),
        extensionRuntime,
        "thebe://tool-guard"
      )
    );
    if (create.mcp) {
      const mcp = create.mcp;
      const load = (
        factory: Parameters<typeof sdk.loadExtensionFromFactory>[0],
        path: string
      ) =>
        sdk.loadExtensionFromFactory(
          factory,
          create.cwd ?? cwd,
          sdk.createEventBus(),
          extensionRuntime,
          path
        );
      permissionExtension.push(
        await load(
          sdk.createMcpExtension({
            loadConfig: () => toPiMcpConfig(mcp.servers()),
            createTransport: createMcpTransportFactory(sdk),
          }),
          "thebe://mcp"
        )
      );
    }
    if (nasCodemodeEnabled) {
      const hasMedia =
        mediaReads.some((name) => tools.includes(name)) ||
        create.mcp
          ?.servers()
          .some(
            (s) =>
              s.enabled &&
              s.exposure !== "hidden" &&
              [
                "cue",
                "mediary",
                "jellyfin",
                "openstrm",
                "openlist",
                "episodes",
              ].includes(s.name)
          );
      if (hasMedia && !tools.includes("media_check")) {
        permissionExtension.push(
          await sdk.loadExtensionFromFactory(
            (pi: ExtensionAPI) =>
              mediaCheckExtension(
                pi,
                (title) => episodeTitle?.hide(title) ?? title,
                create.mediaJournal
              ),
            create.cwd ?? cwd,
            sdk.createEventBus(),
            extensionRuntime,
            "thebe://media-check"
          )
        );
      }
      // Scripts run in Pi's QuickJS sandbox and reach both NAS custom tools and MCP tools through the guarded pipeline.
      permissionExtension.push(
        await sdk.loadExtensionFromFactory(
          sdk.createCodemodeExtension({ mode: codemodeMode, models: true }),
          create.cwd ?? cwd,
          sdk.createEventBus(),
          extensionRuntime,
          "thebe://codemode"
        )
      );
    }
    if (hasDiscovery) {
      permissionExtension.push(
        await sdk.loadExtensionFromFactory(
          createRelevantToolSearchExtension(
            turnToolHints &&
              ((prompt) => turnToolHints(prompt).map(toolNames.toWire)),
            create.recallMethods,
            () => create.mcp?.servers() ?? []
          ) as never,
          create.cwd ?? cwd,
          sdk.createEventBus(),
          extensionRuntime,
          "thebe://tool-discovery"
        )
      );
    }
    // Results the model has already answered from are resent on every later call; shorten them.
    permissionExtension.push(
      await sdk.loadExtensionFromFactory(
        createStaleToolResultExtension() as never,
        create.cwd ?? cwd,
        sdk.createEventBus(),
        extensionRuntime,
        "thebe://tool-result-hygiene"
      )
    );
    if (packageResources.extensionPaths.length > 0) {
      const communityExts = await loadPiPackageExtensions({
        paths: packageResources.extensionPaths,
        cwd: create.cwd ?? cwd,
        eventBus: sdk.createEventBus(),
        runtime: extensionRuntime,
      });
      permissionExtension.push(...communityExts);
    }
    // Run last so that additions made by other extensions are also filtered.
    permissionExtension.push(
      await sdk.loadExtensionFromFactory(
        (pi: ExtensionAPI) => {
          pi.on("before_provider_request", ({ payload }) =>
            maskModelPayload(payload, scan, episodeTitle?.hide)
          );
        },
        create.cwd ?? cwd,
        sdk.createEventBus(),
        extensionRuntime,
        "thebe://model-privacy"
      )
    );
    return { extensions: permissionExtension, runtime: extensionRuntime };
  }
  const loadedExtensions = await loadSessionExtensions();
  const baseResources = create.enabledResources ?? [];
  const seenSkillSources = new Set(baseResources.map((r) => r.source));
  const communitySkillResources = packageResources.skillPaths
    .filter((p) => !seenSkillSources.has(p))
    .map((p) => ({
      kind: "skill" as const,
      identity: p,
      version: "pkg",
      source: p,
    }));
  const resourceLoader = createExplicitResourceLoader({
    systemPrompt: create.systemPrompt ?? "You are Thebe.",
    enabledResources: [...baseResources, ...communitySkillResources],
    sdk,
    extensions: loadedExtensions.extensions,
    extensionRuntime: loadedExtensions.runtime,
    reloadExtensions: loadSessionExtensions,
  });
  const autoCompact = create.autoCompact ?? configuredAutoCompact ?? true;
  const settingsManager = sdk.SettingsManager.inMemory({
    defaultProjectTrust: "always",
    retry: { enabled: false, maxRetries: 0 },
    compaction: { enabled: autoCompact },
    ...(hasDiscovery
      ? {
          defaultTools: [
            ...(create.builtinTools ?? PI_BUILTIN_TOOLS),
            "tool_search",
            ...(nasCodemodeEnabled ? ["codemode"] : []),
          ],
        }
      : {}),
  });
  settingsManager.setDefaultProjectTrust?.("always");
  const controllers = new Map<string, AbortController>();
  const bashOperations = createSessionBashOperations(sdk, {
    create,
    workspacePath: initialWorkspacePath,
    backgroundTasks,
    listeners,
    getState: getActiveState,
    permissionHandler,
  });
  const sanitizedBash = sdk.createBashTool(initialWorkspacePath, {
    operations: bashOperations,
    spawnHook: (ctx: {
      command: string;
      cwd: string;
      env: Record<string, string | undefined>;
    }) => ({
      ...ctx,
      env: sanitizeBashEnv(ctx.env),
    }),
  });
  const piCustomTools = [
    ...create.customTools.map((tool) =>
      abortablePiTool(
        toPiTool(sdk, tool, toolNames.toWire(tool.name)),
        controllers
      )
    ),
    ...(tools.includes("bash")
      ? [abortablePiTool(sanitizedBash, controllers)]
      : []),
  ];

  const requestedModel =
    create.model ??
    (typeof args.defaultModel === "object" &&
    args.defaultModel &&
    "providerId" in args.defaultModel
      ? (args.defaultModel as RuntimeModelRef)
      : undefined);
  let resolvedModel = requestedModel
    ? args.resolveModelRef(requestedModel.providerId, requestedModel.modelId)
    : undefined;
  if (requestedModel && !resolvedModel) {
    await args.modelRuntime.refresh({ allowNetwork: false }).catch(() => {});
    resolvedModel = args.resolveModelRef(
      requestedModel.providerId,
      requestedModel.modelId
    );
  }
  if (!resolvedModel && !requestedModel) {
    resolvedModel = (await args.modelRuntime.getAvailable())[0];
  }
  if (!resolvedModel) {
    // A missing setup is the caller's to fix, not a server fault, so it is not a 500.
    throw requestedModel
      ? httpError(
          404,
          `Model ${requestedModel.providerId}/${requestedModel.modelId} is not available. Pick one from the configured providers.`,
          "model_not_found"
        )
      : httpError(
          409,
          "No configured model is available. Configure a provider and select a model.",
          "no_model_configured"
        );
  }

  const { session } = await sdk.createAgentSession({
    cwd: create.cwd ?? cwd,
    agentDir: args.agentDir,
    modelRuntime: args.modelRuntime,
    model: resolvedModel,
    // New sessions start at `off`, which sends no effort parameter, so the
    // provider's own default applies. Existing sessions must omit this option
    // so Pi can restore their persisted level.
    thinkingLevel: sessionManager.getBranch().length === 0 ? "off" : undefined,
    // Newly enabled MCP tools must remain registerable when the session reloads.
    ...(hasDiscovery
      ? {
          excludeTools: PI_BUILTIN_TOOLS.filter(
            (name) => !tools.includes(name)
          ),
        }
      : { tools }),
    customTools: piCustomTools,
    resourceLoader,
    sessionManager,
    settingsManager,
  });
  // A bound error listener makes `reload()` start the extensions again, so a changed server list takes effect.
  if (hasMcp) await session.bindExtensions({ onError: () => {} });
  sessionToolControllers.set(session as object, controllers);
  sessionWorkspaces.set(session as object, initialWorkspacePath);
  sessionHosts.set(session as object, host);
  const wrappedSession = wrapPiSession(
    session,
    create,
    listeners,
    args.resolveModelRef,
    async () => {
      await args.modelRuntime.refresh({ allowNetwork: false }).catch(() => {});
    },
    controllers,
    backgroundTasks,
    bashOperations,
    {
      onActivate: hostHandle.activate,
      onDetach: hostHandle.detach,
      attachLive: (cleanup) => acquireLive(session, cleanup),
    }
  );
  return wrappedSession;
}

import { parsePermissionMode } from "../agent/runtime/interface.ts";
import { shellParserReady } from "../agent/security/shell-parse.ts";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ArcaneAdapter } from "../adapters/arcane/adapter.ts";
import { createDockerEngineProviderFromEnv } from "../adapters/docker/adapter.ts";
import { createNavidromeProviderFromEnv } from "../adapters/navidrome/index.ts";
import { createMusicResearchProvider } from "../adapters/music-research/client.ts";
import { createMusicSourcesFromEnv } from "../adapters/music-sources/index.ts";
import { createWebSearchProvider } from "../adapters/web-search/client.ts";
import { createServiceAPIProvidersFromEnv } from "../adapters/service-api/client.ts";
import { createQBittorrentDownloadProviderFromEnv } from "../adapters/pipeline/qbittorrent-downloads.ts";
import { createAria2DownloadProviderFromEnv } from "../adapters/pipeline/aria2-downloads.ts";
import { createDownloadHub } from "../adapters/pipeline/download-hub.ts";
import { loadStorageConfig, StorageRegistry } from "./storage-config.ts";
import { resolveActiveDshBundlePatches } from "../adapters/dsh/bundles.ts";
import { createFilesService } from "./files-service.ts";
import { createHomelabService } from "./homelab-service.ts";
import { createHomelabProvidersFromEnv } from "../adapters/homelab/infra.ts";
import { createPluginsService } from "./plugins-service.ts";
import { loadSourcesConfig } from "./sources-config.ts";
import { buildEffectiveIntegrationsEnv } from "./integrations-config.ts";
import { createOpenListTransferProvider } from "../adapters/pipeline/openlist-transfer.ts";
import { createFileJobStore } from "../agent/pipeline/job-store.ts";
import { createProwlarrSearchProviderFromEnv } from "../adapters/pipeline/prowlarr-search.ts";
import { createLibraryRefreshProvidersFromEnv } from "../adapters/pipeline/library-refresh.ts";
import { createMediaBrowserProviderFromEnv } from "../adapters/media-browser/env.ts";
import { createImmichProviderFromEnv } from "../adapters/immich/env.ts";
import { createGithubFromEnv } from "../adapters/sources/github.ts";
import { createFeishuFromEnv } from "../adapters/sources/feishu.ts";
import {
  arcaneEnvironmentIdFromEnv,
  createArcaneBackgroundTaskProviderFromEnv,
} from "../adapters/arcane/tasks.ts";
import { applyThebeApiKey } from "./auth.ts";
import { envLocalCandidates, loadEnvLocal } from "./config/env.ts";
import { resolveThebeToken } from "../delivery/http/bind.ts";
import {
  createTokenVerifier,
  parseTokenScope,
  readDeviceTokens,
  tokenFilePath,
} from "../delivery/http/token-store.ts";
import { createThebeApp } from "./create.ts";
import { createForeignSessionReader } from "./foreign-sessions.ts";
import {
  createRuntimeSettings,
  RuntimeSwitchError,
  type RuntimeSettings,
  type RuntimeSettingsView,
} from "./runtime-settings.ts";
import { createNotificationAdapters } from "./notifications.ts";
import { loadNotificationChannelConfig } from "../agent/notifications/channel-config.ts";
import type { ThebeAgent } from "../agent/interface.ts";
import type { ContainerInfoProvider } from "../agent/capabilities/containers.ts";
import type {
  AgentRuntime,
  RuntimeModelRef,
} from "../agent/runtime/interface.ts";
import { loadThebeUserConfig } from "../adapters/pi/config/provider-config.ts";
import {
  selectDeepSeekHarnessModel,
  selectRuntimeBootstrap,
  selectRuntimeName,
  type AgentRuntimeName,
} from "./runtime-registry.ts";
import { startInternalMcpBridge } from "./internal-mcp.ts";
import {
  createOpenListBackgroundTaskProvider,
  createOpenListStrmRepairProvider,
  openListCredentialsFromEnv,
} from "../adapters/openlist/index.ts";
import { createQBittorrentBackgroundTaskProviderFromEnv } from "../adapters/qbittorrent/tasks.ts";
import { createJsonAgentSettingsStore } from "../agent/settings/store.ts";
import { createJsonMemoryStore } from "../agent/memory/store.ts";
import { disposeOsSandbox } from "../agent/security/os-sandbox.ts";
import { coreRunsInContainer } from "../agent/security/host-security.ts";
import type { DeepSeekHarnessRuntime } from "../adapters/dsh/runtime.ts";
import {
  oauthPublicHosts,
  resolveOAuthConfig,
} from "../delivery/http/oauth/config.ts";
import {
  createThebeOAuth,
  type ThebeOAuthService,
} from "../delivery/http/oauth/service.ts";

export type ThebeBootstrap = {
  /** The runtime this process started with; HTTP requests follow live switches. */
  runtime: AgentRuntime;
  agent: ThebeAgent;
  prompt: (text: string) => Promise<{ text: string; tools: string[] }>;
  send: (text: string) => Promise<{ text: string; tools: string[] }>;
  handler: ReturnType<typeof createThebeApp>["handler"];
  /** Stops background work on the bundle currently serving requests. */
  quiesce: () => Promise<void>;
  version: string;
  model?: { providerId: string; modelId: string };
  workspacePath: string;
  outputDirectory: string;
  /** Shared token for HTTP clients; generated and persisted when unset. */
  token: string;
  tokenGenerated: boolean;
  tokenPath?: string;
  /**
   * Stops the OS-sandbox proxies. Entry points await this once in-flight work
   * has drained. Exposed here because delivery must not import the sandbox
   * library (see `architecture.test.ts`).
   */
  disposeSandboxVms: () => Promise<void>;
  oauth?: ThebeOAuthService;
};

export type BootstrapOptions = {
  fromDir?: string;
  requireArcane?: boolean;
  model?: { providerId: string; modelId: string };
  allowedHosts?: string[];
  onRestart?: () => Promise<void> | void;
  restartMode?: "respawn" | "exit";
};

/**
 * Shared factory for serve / CLI / TUI. Loads `.env.local`, selects DSH or the
 * Pi compatibility runtime through AgentRuntime, and returns an agent service.
 */
export async function bootstrapThebe(
  options?: BootstrapOptions
): Promise<ThebeBootstrap> {
  const fromDir = options?.fromDir ?? dirname(fileURLToPath(import.meta.url));
  loadEnvLocal(fromDir);
  // The command guard reads scripts as shell; without the grammar it falls back to its text rules.
  await shellParserReady().catch((error: unknown) => {
    console.error(
      `Command guard: shell parser unavailable (${String(error)}); using text rules only.`
    );
  });
  const userConfig = loadThebeUserConfig();
  const configuredWorkspacePath =
    userConfig.workspacePath?.trim() || process.env.THEBE_WORKSPACE_DIR?.trim();
  if (!configuredWorkspacePath) {
    throw new Error(
      "Thebe workspace is not configured. Set workspacePath in ~/.thebe/config.json or THEBE_WORKSPACE_DIR before starting Thebe."
    );
  }
  const configDir = resolve(
    process.env.THEBE_CONFIG_DIR ?? join(process.env.HOME ?? ".", ".thebe")
  );
  const tokenResolution = resolveThebeToken({ configDir });
  const resolveConfiguredPath = (path: string): string =>
    isAbsolute(path) ? resolve(path) : resolve(configDir, path);
  const workspacePath = resolveConfiguredPath(configuredWorkspacePath);
  const outputDirectoryValue =
    userConfig.outputDirectory?.trim() || process.env.THEBE_OUTPUT_DIR?.trim();
  const outputDirectory = outputDirectoryValue
    ? resolveConfiguredPath(outputDirectoryValue)
    : join(workspacePath, ".thebe", "outputs");
  const oauthConfig = resolveOAuthConfig({ configDir });
  const allowedHosts = mergeAllowedHosts(
    options?.allowedHosts,
    oauthConfig ? oauthPublicHosts(oauthConfig) : []
  );
  const oauth = oauthConfig
    ? await createThebeOAuth({
        configDir,
        config: oauthConfig,
        allowedHosts,
      })
    : undefined;

  const requireArcane = options?.requireArcane ?? false;
  const baseUrl = process.env.ARCANE_BASE_URL;
  const arcaneKey = process.env.ARCANE_API_KEY;
  const deepseekKey = process.env.DEEPSEEK_API_KEY;

  if (requireArcane && (!baseUrl || !arcaneKey)) {
    failEnv("Missing ARCANE_BASE_URL or ARCANE_API_KEY", fromDir);
  }

  const initialRuntimeName = selectRuntimeName(process.env, userConfig.runtime);

  const agentDir =
    process.env.THEBE_AGENT_DIR ??
    join(process.env.HOME ?? ".", ".thebe", "agent");

  const sessionDir =
    process.env.THEBE_SESSION_DIR ??
    join(process.env.HOME ?? ".", ".thebe", "sessions");

  const dshSessionRoot =
    process.env.THEBE_DSH_HOME?.trim() || join(agentDir, "dsh-sessions");
  const dshProvider =
    process.env.THEBE_DSH_PROVIDER?.trim() || "deepseek-official";
  const dshModel = selectDeepSeekHarnessModel(
    options?.model?.modelId,
    process.env
  );

  type RuntimeBuild = {
    runtime: AgentRuntime;
    model?: RuntimeModelRef;
    mountDshCoreMcp?: DeepSeekHarnessRuntime["mountCoreMcp"];
  };

  // Used for startup and for live switches. Each runtime owns its own session
  // store, so the incoming one can be built while the outgoing one is idle.
  async function buildRuntime(
    runtimeName: AgentRuntimeName
  ): Promise<RuntimeBuild> {
    const runtimeBootstrap = selectRuntimeBootstrap(
      runtimeName,
      options?.model,
      process.env
    );
    let defaultModel = runtimeBootstrap.model;
    const primaryApiKey = runtimeBootstrap.primaryApiKey;
    if (runtimeName === "dsh") {
      const provider = dshProvider;
      const model = dshModel;
      if (options?.model && options.model.providerId !== provider) {
        throw new Error(
          `THEBE_RUNTIME=dsh requires a ${provider} model, not ${options.model.providerId}.`
        );
      }
      const { createDeepSeekHarnessRuntime } =
        await import("../adapters/dsh/runtime.ts");
      const dshRuntime = createDeepSeekHarnessRuntime({
        cwd: workspacePath,
        sessionRoot: dshSessionRoot,
        outputDirectory,
        provider,
        model,
        ...(deepseekKey ? { apiKey: deepseekKey } : {}),
        disableDshSandbox: coreRunsInContainer(),
        pluginOptions: () => {
          let ptc = false;
          let officeKit = true;
          try {
            const parsed = JSON.parse(
              readFileSync(join(configDir, "config.json"), "utf8")
            ) as { plugins?: { builtin?: Record<string, boolean> } };
            ptc = parsed.plugins?.builtin?.["dsh-ptc"] === true;
            officeKit = parsed.plugins?.builtin?.["dsh-office-kit"] !== false;
          } catch {
            // missing or invalid config.json uses defaults
          }
          return {
            ptc,
            officeKit,
            extraPatches: resolveActiveDshBundlePatches(
              join(configDir, "config.json"),
              agentDir
            ),
          };
        },
        extraProviders: () => {
          const extra: Array<{
            providerId: string;
            displayName?: string;
            baseUrl?: string;
            api?: string;
            apiKey?: string;
            models: Array<{
              id: string;
              name?: string;
              contextWindow?: number;
              supportsImages?: boolean;
              supportsThinking?: boolean;
            }>;
          }> = [];
          if (process.env.OPENAI_API_KEY?.trim()) {
            extra.push({
              providerId: "openai",
              displayName: "OpenAI",
              apiKey: process.env.OPENAI_API_KEY.trim(),
              models: [
                {
                  id: "gpt-5.4",
                  name: "GPT-5.4",
                  supportsImages: true,
                  supportsThinking: true,
                },
              ],
            });
          }
          if (process.env.ANTHROPIC_API_KEY?.trim()) {
            extra.push({
              providerId: "anthropic",
              displayName: "Anthropic",
              apiKey: process.env.ANTHROPIC_API_KEY.trim(),
              models: [
                {
                  id: "claude-sonnet-4-6",
                  name: "Claude Sonnet 4.6",
                  supportsImages: true,
                  supportsThinking: true,
                },
              ],
            });
          }
          try {
            const modelsDoc = JSON.parse(
              readFileSync(join(agentDir, "models.json"), "utf8")
            ) as {
              providers?: Record<
                string,
                {
                  baseUrl?: string;
                  api?: string;
                  apiKey?: string;
                  models?: Array<{
                    id: string;
                    name?: string;
                    contextWindow?: number;
                    reasoning?: boolean;
                  }>;
                }
              >;
            };
            for (const [pid, cfg] of Object.entries(
              modelsDoc.providers ?? {}
            )) {
              if (!cfg || pid === provider) continue;
              extra.push({
                providerId: pid,
                displayName: pid,
                ...(cfg.baseUrl ? { baseUrl: cfg.baseUrl } : {}),
                ...(cfg.api ? { api: cfg.api } : {}),
                ...(cfg.apiKey ? { apiKey: cfg.apiKey } : {}),
                models: (cfg.models ?? []).map((m) => ({
                  id: m.id,
                  ...(m.name ? { name: m.name } : {}),
                  ...(m.contextWindow
                    ? { contextWindow: m.contextWindow }
                    : {}),
                  supportsImages: true,
                  supportsThinking: Boolean(m.reasoning),
                })),
              });
            }
          } catch {
            // missing or invalid models.json
          }
          return extra;
        },
      });
      return {
        runtime: dshRuntime,
        model: { providerId: provider, modelId: model },
        mountDshCoreMcp: dshRuntime.mountCoreMcp,
      };
    }
    const openaiKey = process.env.OPENAI_API_KEY;
    const anthropicKey = process.env.ANTHROPIC_API_KEY;
    const { createPiCodingAgentRuntime } =
      await import("../adapters/pi/runtime.ts");
    const piRuntime = await createPiCodingAgentRuntime({
      cwd: workspacePath,
      sessionDir,
      agentDir,
      apiKey: primaryApiKey,
      model: defaultModel,
    });

    if (openaiKey) {
      await applyThebeApiKey(piRuntime.auth(), "openai", openaiKey);
    }
    if (anthropicKey) {
      await applyThebeApiKey(piRuntime.auth(), "anthropic", anthropicKey);
    }
    if (!defaultModel) {
      const available = await piRuntime.listAvailableModels();
      const selected = available[0];
      if (selected)
        defaultModel = {
          providerId: selected.providerId,
          modelId: selected.modelId,
        };
    }
    return { runtime: piRuntime, model: defaultModel };
  }

  const arcaneEnvironmentId = arcaneEnvironmentIdFromEnv();
  // Container panel first; the Docker Engine API through a restricted proxy is
  // the Arcane-free fallback.
  const dockerEngineProvider = createDockerEngineProviderFromEnv();
  const provider: ContainerInfoProvider =
    baseUrl && arcaneKey
      ? new ArcaneAdapter({
          baseUrl,
          apiKey: arcaneKey,
          ...(arcaneEnvironmentId
            ? { environmentId: arcaneEnvironmentId }
            : {}),
        })
      : (dockerEngineProvider ?? stubProvider());
  // Storage is re-read on every file tool call; environment variables remain a
  // fallback only until config.json gains a storage section.
  const storage = new StorageRegistry();
  for (const issue of storage.snapshot().issues ?? [])
    console.warn(`storage: ${issue}`);
  // One OpenList backend powers STRM repair, transfer, and background tasks,
  // not just the file tools, so derive its credentials from the same section.
  const loadedStorage = loadStorageConfig();
  const configuredOpenList =
    loadedStorage.backends.find(
      (backend) =>
        backend.type === "openlist" && backend.id === loadedStorage.defaultId
    ) ?? loadedStorage.backends.find((backend) => backend.type === "openlist");
  const openList = loadedStorage.configured
    ? configuredOpenList?.type === "openlist"
      ? { baseUrl: configuredOpenList.baseUrl, token: configuredOpenList.token }
      : undefined
    : openListCredentialsFromEnv(process.env);
  const strmRepairProvider = openList
    ? createOpenListStrmRepairProvider(openList)
    : undefined;
  const effectiveEnv = buildEffectiveIntegrationsEnv(process.env);
  const navidrome = createNavidromeProviderFromEnv();
  const releaseSearch = createProwlarrSearchProviderFromEnv(effectiveEnv);
  const emby = createMediaBrowserProviderFromEnv("emby");
  const jellyfin = createMediaBrowserProviderFromEnv("jellyfin");
  const immich = createImmichProviderFromEnv();
  const openListBackgroundTaskProvider = openList
    ? createOpenListBackgroundTaskProvider(openList)
    : undefined;
  const arcaneBackgroundTaskProvider =
    createArcaneBackgroundTaskProviderFromEnv();

  const version = readPackageVersion(fromDir);
  const notificationConfig = await loadNotificationChannelConfig(configDir);
  const agentStoreDir =
    process.env.THEBE_AGENT_STORE_DIR ??
    join(process.env.HOME ?? ".", ".thebe", "sessions");
  const eventIntegrations = [
    createGithubFromEnv(process.env),
    createFeishuFromEnv(process.env),
  ].flatMap((integration) => (integration ? [integration] : []));

  type ThebeAppBundle = {
    name: AgentRuntimeName;
    runtime: AgentRuntime;
    model?: RuntimeModelRef;
    app: ReturnType<typeof createThebeApp>;
    settings: RuntimeSettings;
    closeBridge: () => Promise<void>;
  };

  const configFilePath = join(configDir, "config.json");
  let current: ThebeAppBundle;
  let switching = false;
  const filesService = createFilesService({
    outputDirectory,
    storage,
  });
  const resolveHomelab = () =>
    createHomelabProvidersFromEnv(buildEffectiveIntegrationsEnv(process.env));
  const homelabService = createHomelabService({
    containers: () => provider,
    homelab: resolveHomelab,
  });
  const pluginsService = createPluginsService({
    configPath: configFilePath,
    workspacePath,
    agentDir,
    outputDirectory,
    runtimeSettings: () => current?.settings,
  });

  async function createBundle(
    runtimeName: AgentRuntimeName
  ): Promise<ThebeAppBundle> {
    const built = await buildRuntime(runtimeName);
    const foreignSessionMessages = createForeignSessionReader({
      activeRuntimeId: built.runtime.runtimeId,
      workspacePath,
      sessionDir,
      agentDir,
      dshSessionRoot,
      dshProvider,
      dshModel,
    });
    const settings = createRuntimeSettings({
      configPath: configFilePath,
      activeRuntimeId: built.runtime.runtimeId,
      env: process.env,
    });
    settings.apply = applyRuntime;
    const bundleEnv = buildEffectiveIntegrationsEnv(process.env);
    const bundleReleaseSearch = createProwlarrSearchProviderFromEnv(bundleEnv);
    const sourcesCfg = loadSourcesConfig(configDir, process.env);
    const effectiveSources =
      parseSources(process.env) ??
      (sourcesCfg.sources.containerHealth ||
      sourcesCfg.sources.downloadCompleted
        ? sourcesCfg.sources
        : undefined);
    const effectiveEvalMaxPerHour =
      parseEvalMaxPerHour(process.env) ?? sourcesCfg.evalMaxPerHour;
    const app = createThebeApp({
      runtime: built.runtime,
      provider,
      foreignSessionMessages,
      runtimeSettings: settings,
      onRestart: options?.onRestart,
      restartMode: options?.restartMode,
      extraTools: () => pluginsService.activeTools(),
      plugins: pluginsService,
      files: filesService,
      homelab: resolveHomelab,
      homelabService,
      version,
      machines: {
        configDir,
        containerConnection:
          baseUrl && arcaneKey
            ? "arcane"
            : dockerEngineProvider
              ? "docker_proxy"
              : undefined,
      },
      // The token file, `THEBE_TOKEN` and the per-device tokens are read as they change, so
      // `thebe token` commands apply without a restart.
      token: createTokenVerifier({
        configDir,
        fallback: tokenResolution.path ? undefined : tokenResolution.token,
      }),
      // Held writes require the same active credential and grant set at approval time.
      mcpApprovalTtlMs: positiveInt(process.env.THEBE_MCP_APPROVAL_TTL_MS),
      mcpCallerActive: async (name, fingerprint, scopes) => {
        if (!fingerprint) return false;
        if (fingerprint.startsWith("oauth:")) {
          return !!(await oauth?.provider.AccessToken.find(fingerprint.slice(6)));
        }
        const fingerprintOf = (value: string) =>
          createHash("sha256").update(value).digest("hex");
        if (name === "env") {
          const token = process.env.THEBE_TOKEN?.trim();
          return !!token && fingerprintOf(token) === fingerprint;
        }
        if (name === "default") {
          let token: string | undefined;
          try {
            token = readFileSync(tokenFilePath(configDir), "utf8").trim();
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
            // Match the verifier fallback for an initially unwritable token file.
            token = tokenResolution.path ? undefined : tokenResolution.token;
          }
          return !!token && fingerprintOf(token) === fingerprint;
        }
        const device = readDeviceTokens(configDir).find(
          (candidate) => candidate.name === name
        );
        if (!device || device.hash !== fingerprint) return false;
        if (scopes === undefined) return device.scopes === undefined;
        if (!Array.isArray(device.scopes)) return false;
        const activeScopes = device.scopes.map(parseTokenScope);
        if (activeScopes.some((scope) => scope === undefined)) return false;
        const expected = [...scopes].sort();
        return (
          activeScopes.length === expected.length &&
          activeScopes.map((scope) => scope as string).sort().every(
            (scope, index) => scope === expected[index]
          )
        );
      },
      agentStoreDir,
      sources: effectiveSources,
      sourceAdapters: eventIntegrations.map(
        (integration) => integration.source
      ),
      channelAdapters: eventIntegrations.map(
        (integration) => integration.channel
      ),
      evalMaxPerHour: effectiveEvalMaxPerHour,
      dailyBackgroundTokenBudget: parseDailyBackgroundTokenBudget(process.env),
      maxProactiveWords: parseMaxProactiveWords(process.env),
      dailyBackgroundTokenBudgetThresholds:
        parseDailyBackgroundTokenBudgetThresholds(process.env),
      watchdog: userConfig.watchdog,
      pushRelayUrl: process.env.THEBE_PUSH_RELAY_URL?.trim() || undefined,
      pushPairingRequired:
        process.env.THEBE_PUSH_RELAY_PAIRING?.trim() === "required",
      notificationAdapters: createNotificationAdapters(
        process.env,
        notificationConfig
      ),
      notificationConfig: {
        dir: configDir,
        build: (config) => createNotificationAdapters(process.env, config),
      },
      im: { env: process.env },
      auditPath:
        process.env.THEBE_AUDIT_PATH ?? join(agentStoreDir, "audit.jsonl"),
      model: built.model,
      autoCompact: userConfig.autoCompact,
      autoSummary: userConfig.autoSummary,
      autoSummaryDelayMs: userConfig.autoSummaryDelayMs,
      permissionMode: parsePermissionMode(userConfig.permissionMode),
      maxSubagentConcurrency: userConfig.maxSubagentConcurrency,
      maxSubagentsPerParent: userConfig.maxSubagentsPerParent,
      workspacePath,
      outputDirectory,
      allowedHosts,
      settingsStore: createJsonAgentSettingsStore(configFilePath),
      memoryStore: createJsonMemoryStore(join(configDir, "memory.json")),
      strmRepairProvider,
      navidrome,
      pipeline: {
        downloads: createDownloadHub(
          [
            createQBittorrentDownloadProviderFromEnv(bundleEnv),
            createAria2DownloadProviderFromEnv(bundleEnv),
          ].filter((engine) => engine !== undefined),
          {
            isIndexerAddress: (url) =>
              (bundleReleaseSearch ?? releaseSearch)?.ownsAddress(url) === true,
          }
        ),
        transfer: openList
          ? createOpenListTransferProvider(openList)
          : undefined,
        storage,
        uploadRoots: [workspacePath, outputDirectory],
        libraries: createLibraryRefreshProvidersFromEnv(),
        search: bundleReleaseSearch ?? releaseSearch,
        media: { ...(emby ? { emby } : {}), ...(jellyfin ? { jellyfin } : {}) },
        jobStore: createFileJobStore(join(agentStoreDir, "pipeline-jobs.json")),
      },
      musicResearch: createMusicResearchProvider(),
      musicSources: createMusicSourcesFromEnv(bundleEnv),
      webSearch: bundleEnv.THEBE_WEB_SEARCH_URL?.trim()
        ? createWebSearchProvider({ endpoint: bundleEnv.THEBE_WEB_SEARCH_URL })
        : undefined,
      emby,
      jellyfin,
      immich,
      serviceAPIProviders: createServiceAPIProvidersFromEnv(bundleEnv),
      backgroundTaskProviders: [
        ...(() => {
          const provider =
            createQBittorrentBackgroundTaskProviderFromEnv(bundleEnv);
          return provider ? [provider] : [];
        })(),
        ...(arcaneBackgroundTaskProvider ? [arcaneBackgroundTaskProvider] : []),
        ...(openListBackgroundTaskProvider
          ? [openListBackgroundTaskProvider]
          : []),
      ],
      oauth,
    });
    let internalMcpBridge:
      | Awaited<ReturnType<typeof startInternalMcpBridge>>
      | undefined;
    try {
      internalMcpBridge = built.mountDshCoreMcp
        ? await startInternalMcpBridge({
            handler: app.handler,
            token: tokenResolution.token,
          })
        : undefined;
      built.mountDshCoreMcp?.({
        token: tokenResolution.token,
        registerSession: internalMcpBridge!.registerSession,
        unregisterSession: internalMcpBridge!.unregisterSession,
      });
    } catch (error) {
      // The app already started its timers and channels; do not leak them when
      // the incoming bundle cannot finish mounting.
      await internalMcpBridge?.close().catch(() => {});
      app.agent.closeMcp();
      await app.agent.quiesce().catch(() => {});
      throw error;
    }
    return {
      name: runtimeName,
      runtime: built.runtime,
      model: built.model,
      app,
      settings,
      closeBridge: async () => {
        await internalMcpBridge?.close().catch(() => {});
      },
    };
  }

  async function applyRuntime(
    value: AgentRuntimeName | null
  ): Promise<RuntimeSettingsView> {
    if (process.env.THEBE_RUNTIME?.trim()) {
      throw new RuntimeSwitchError(
        "THEBE_RUNTIME is set, so it overrides config.json. Unset it and restart Core to use the saved runtime.",
        "restart_required"
      );
    }
    if (switching) {
      throw new RuntimeSwitchError(
        "Another runtime switch is already in progress.",
        "busy"
      );
    }
    const nextName = value ?? "dsh";
    if (nextName === current.name) {
      return current.settings.set(value);
    }
    switching = true;
    try {
      await current.app.agent.quiesce();
      let next: ThebeAppBundle | undefined;
      try {
        next = await createBundle(nextName);
        next.settings.set(value);
      } catch (error) {
        await next?.app.agent.quiesce().catch(() => {});
        await next?.closeBridge().catch(() => {});
        await current.app.agent.unquiesce().catch(() => {});
        throw error;
      }
      const previous = current;
      current = next;
      await previous.closeBridge();
      previous.app.agent.closeMcp();
      return next.settings.get();
    } finally {
      switching = false;
    }
  }

  current = await createBundle(initialRuntimeName);

  const handler: ReturnType<typeof createThebeApp>["handler"] = {
    async handle(request: Request): Promise<Response> {
      return current.app.handler.handle(request);
    },
  };
  const quiesce = () => current.app.agent.quiesce();
  const disposeRuntimeBridge = async () => {
    await current.closeBridge();
    await disposeOsSandbox();
  };

  return {
    runtime: current.runtime,
    agent: current.app.agent,
    prompt: (text) => current.app.prompt(text),
    send: (text) => current.app.send(text),
    handler,
    quiesce,
    version,
    model: current.model,
    workspacePath,
    outputDirectory,
    token: tokenResolution.token,
    tokenGenerated: tokenResolution.generated,
    tokenPath: tokenResolution.path,
    disposeSandboxVms: disposeRuntimeBridge,
    ...(oauth ? { oauth } : {}),
  };
}

function mergeAllowedHosts(
  configured: string[] | undefined,
  publicHosts: string[]
): string[] {
  return [...new Set([...(configured ?? []), ...publicHosts])];
}

function failEnv(message: string, fromDir: string): never {
  console.error(message);
  console.error("Put them in .env.local. Looked in:");
  for (const path of envLocalCandidates(fromDir)) {
    console.error(`  ${path}`);
  }
  process.exit(1);
}

function stubProvider(): ContainerInfoProvider {
  const notConfigured =
    "No container provider is configured (set ARCANE_BASE_URL/ARCANE_API_KEY, or THEBE_DOCKER_PROXY_URL for the Docker Engine API)";
  return {
    async listContainers() {
      return [];
    },
    async inspectContainer() {
      throw new Error(notConfigured);
    },
    async getContainerLogs() {
      throw new Error(notConfigured);
    },
    async getStatusSummary() {
      return {
        totalContainers: 0,
        runningContainers: 0,
        pausedContainers: 0,
        exitedContainers: 0,
        lastUpdated: Date.now(),
      };
    },
  };
}

function readPackageVersion(fromDir: string): string {
  let dir = fromDir;
  for (let i = 0; i < 6; i++) {
    try {
      const parsed = JSON.parse(
        readFileSync(join(dir, "package.json"), "utf8")
      ) as { version?: string };
      if (parsed.version) {
        return parsed.version;
      }
    } catch {
      // keep walking
    }
    const parent = dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  return "0.1.0";
}

/**
 * `THEBE_SOURCES` is a comma list of the Sources Core watches: `container-health`,
 * `download-completed`. Unset or empty means none, so nothing is read in the background.
 * `THEBE_SOURCE_INTERVAL_MS` sets the poll interval.
 */
export function parseSources(env: NodeJS.ProcessEnv):
  | {
      containerHealth: boolean;
      downloadCompleted: boolean;
      intervalMs?: number;
    }
  | undefined {
  const names = (env.THEBE_SOURCES ?? "")
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  if (names.length === 0) return undefined;
  const interval = Number(env.THEBE_SOURCE_INTERVAL_MS);
  return {
    containerHealth: names.includes("container-health"),
    downloadCompleted: names.includes("download-completed"),
    ...(Number.isFinite(interval) && interval >= 1000
      ? { intervalMs: interval }
      : {}),
  };
}

/**
 * `THEBE_EVAL_MAX_PER_HOUR`: how many times an hour Eval may ask the model. Unset or not a whole number
 * of at least 0 keeps Core's default (60); `0` turns the limit off.
 */
export function parseEvalMaxPerHour(
  env: NodeJS.ProcessEnv
): number | undefined {
  const raw = env.THEBE_EVAL_MAX_PER_HOUR?.trim();
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : undefined;
}

/**
 * `THEBE_BACKGROUND_TOKEN_BUDGET`: autonomous input + output + cache-write tokens per UTC day.
 * Unset or invalid keeps one million; `0` pauses autonomous model work.
 */
export function parseDailyBackgroundTokenBudget(
  env: NodeJS.ProcessEnv
): number | undefined {
  const raw = env.THEBE_BACKGROUND_TOKEN_BUDGET?.trim();
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/**
 * `THEBE_BACKGROUND_TOKEN_BUDGET_THRESHOLDS`: comma-separated ratios (e.g. "0.5,0.8,0.9,1.0" or "50,80,90,100")
 * at which autonomous work sends push warnings.
 */
export function parseDailyBackgroundTokenBudgetThresholds(
  env: NodeJS.ProcessEnv
): number[] | undefined {
  const raw = env.THEBE_BACKGROUND_TOKEN_BUDGET_THRESHOLDS?.trim();
  if (!raw) return undefined;
  const parts = raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (parts.length === 0) return undefined;
  const normalized = parts
    .map((n) => (n > 1 && n <= 100 ? n / 100 : n))
    .filter((n) => n > 0 && n <= 1);
  if (normalized.length === 0) return undefined;
  return [...new Set(normalized)].sort((a, b) => a - b);
}

/**
 * `THEBE_PROACTIVE_MESSAGE_MAX_WORDS`: Maximum word/character limit for proactive messages (default: 100).
 */
export function parseMaxProactiveWords(
  env: NodeJS.ProcessEnv
): number | undefined {
  const raw = env.THEBE_PROACTIVE_MESSAGE_MAX_WORDS?.trim();
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function positiveInt(value: string | undefined): number | undefined {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

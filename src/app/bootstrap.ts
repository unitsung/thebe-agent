import { shellParserReady } from "../agent/security/commands/shell-parse.ts";
import { enterCore } from "../agent/maintenance/guard.ts";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ArcaneAdapter } from "../plugins/infrastructure/arcane/adapter.ts";
import { createDockerEngineProviderFromEnv } from "../plugins/infrastructure/docker/adapter.ts";
import { createNavidromeProviderFromEnv } from "../plugins/media/navidrome/index.ts";
import { createMusicResearchProvider } from "../plugins/media/music-research/client.ts";
import { createMusicSourcesFromEnv } from "../plugins/media/music-sources/index.ts";
import { createWebSearchProvider } from "../plugins/integrations/web-search/client.ts";
import { createServiceAPIProvidersFromEnv } from "../plugins/integrations/service-api/client.ts";
import { createQBittorrentDownloadProviderFromEnv } from "../plugins/storage/qbittorrent/downloads.ts";
import { createAria2DownloadProviderFromEnv } from "../plugins/storage/pipeline/aria2-downloads.ts";
import { createAgentDownloadHub } from "./services/downloads-service.ts";
import { loadStorageConfig, StorageRegistry } from "./config/storage-config.ts";
import { createFilesService } from "./services/files-service.ts";
import { createHomelabService } from "./services/homelab-service.ts";
import { createHomelabProvidersFromEnv } from "../plugins/infrastructure/homelab/infra.ts";
import { createPluginsService } from "./services/plugins-service.ts";
import { loadSourcesConfig } from "./config/sources-config.ts";
import {
  buildEffectiveIntegrationsEnv,
  loadIntegrationsConfig,
} from "./config/integrations-config.ts";
import { createOpenListTransferProvider } from "../plugins/storage/pipeline/openlist-transfer.ts";
import { createFileJobStore } from "../agent/capabilities/pipeline/job-store.ts";
import { createProwlarrSearchProviderFromEnv } from "../plugins/storage/pipeline/prowlarr-search.ts";
import { createLibraryRefreshProvidersFromEnv } from "../plugins/storage/pipeline/library-refresh.ts";
import { createMediaBrowserProviderFromEnv } from "../plugins/media/media-browser/env.ts";
import { createImmichProviderFromEnv } from "../plugins/media/immich/env.ts";
import { createGithubFromEnv } from "../plugins/integrations/sources/github.ts";
import { createFeishuFromEnv } from "../plugins/integrations/sources/feishu.ts";
import {
  arcaneEnvironmentIdFromEnv,
  createArcaneBackgroundTaskProviderFromEnv,
} from "../plugins/infrastructure/arcane/tasks.ts";
import { applyThebeApiKey } from "./auth.ts";
import { envLocalCandidates, loadEnvLocal } from "./config/env.ts";
import { resolveThebeToken } from "../delivery/http/server/bind.ts";
import {
  createTokenVerifier,
  fileTokenSource,
  parseTokenScope,
  readDeviceTokens,
  tokenFilePath,
} from "../delivery/http/access/token-store.ts";
import { createThebeApp } from "./create.ts";
import { createRuntimeSettings } from "./runtime/runtime-settings.ts";
import { createNotificationAdapters } from "./channels/notifications.ts";
import { loadNotificationChannelConfig } from "../agent/communication/notifications/channel-config.ts";
import type { ThebeAgent } from "../agent/interface.ts";
import type { ContainerInfoProvider } from "../agent/capabilities/containers.ts";
import type { AgentRuntime } from "../agent/runtime/interface.ts";
import {
  loadThebeUserConfig,
  thebeUserConfigPath,
} from "../agent/settings/user-config.ts";
import {
  selectRuntimeBootstrap,
  resolveRuntime,
} from "./runtime/runtime-registry.ts";
import {
  createOpenListBackgroundTaskProvider,
  createOpenListStrmRepairProvider,
  openListCredentialsFromEnv,
} from "../plugins/storage/openlist/index.ts";
import { createQBittorrentBackgroundTaskProviderFromEnv } from "../plugins/storage/qbittorrent/tasks.ts";
import { createJsonAgentSettingsStore } from "../agent/settings/store.ts";
import { createJsonMemoryStore } from "../agent/conversation/memory/store.ts";
import { disposeOsSandbox } from "../agent/security/os-sandbox.ts";
import {
  oauthPublicHosts,
  resolveOAuthConfig,
} from "../delivery/http/oauth/config.ts";
import {
  createThebeOAuth,
  type ThebeOAuthService,
} from "../delivery/http/oauth/service.ts";

export type ThebeBootstrap = {
  runtime: AgentRuntime;
  agent: ThebeAgent;
  prompt: (text: string) => Promise<{ text: string; tools: string[] }>;
  send: (text: string) => Promise<{ text: string; tools: string[] }>;
  handler: ReturnType<typeof createThebeApp>["handler"];
  quiesce: () => Promise<void>;
  version: string;
  model?: { providerId: string; modelId: string };
  configDir: string;
  workspacePath: string;
  outputDirectory: string;
  /** Shared token for HTTP clients; generated and persisted when unset. */
  token: string;
  tokenGenerated: boolean;
  tokenPath?: string;
  disposeResources: () => Promise<void>;
  allowedHosts: string[];
  oauth?: ThebeOAuthService;
};

export type BootstrapOptions = {
  fromDir?: string;
  pairedAppTransport?: boolean;
  requireArcane?: boolean;
  model?: { providerId: string; modelId: string };
  allowedHosts?: string[];
  webOrigin?: string;
  onRestart?: () => Promise<void> | void;
  restartMode?: "respawn" | "exit";
};

/**
 * Shared factory for serve / CLI / TUI. Loads `.env.local`, selects the
 * configured runtime through AgentRuntime, and returns an agent service.
 */
export async function bootstrapThebe(
  options?: BootstrapOptions
): Promise<ThebeBootstrap> {
  const fromDir = options?.fromDir ?? dirname(fileURLToPath(import.meta.url));
  loadEnvLocal(fromDir);
  const release = enterCore(dirname(thebeUserConfigPath()));
  try {
    const core = await startCore(fromDir, options);
    return {
      ...core,
      async disposeResources() {
        try {
          await core.disposeResources();
        } finally {
          release();
        }
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}

async function startCore(
  fromDir: string,
  options?: BootstrapOptions
): Promise<ThebeBootstrap> {
  // The command guard reads scripts as shell; without the grammar it falls back to its text rules.
  await shellParserReady().catch((error: unknown) => {
    console.error(
      `Command guard: shell parser unavailable (${String(error)}); using text rules only.`
    );
  });
  const userConfig = loadThebeUserConfig();
  const selection = resolveRuntime(process.env, userConfig.runtime);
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

  if (requireArcane && (!baseUrl || !arcaneKey)) {
    failEnv("Missing ARCANE_BASE_URL or ARCANE_API_KEY", fromDir);
  }

  const agentDir =
    process.env.THEBE_AGENT_DIR ??
    join(process.env.HOME ?? ".", ".thebe", "agent");

  const sessionDir =
    process.env.THEBE_SESSION_DIR ??
    join(process.env.HOME ?? ".", ".thebe", "sessions");

  const runtimeBootstrap = selectRuntimeBootstrap(options?.model, process.env);
  let defaultModel = runtimeBootstrap.model;
  const primaryApiKey = runtimeBootstrap.primaryApiKey;
  const openaiKey = process.env.OPENAI_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const { createPiCodingAgentRuntime } =
    await import("../adapters/pi/runtime.ts");
  const piRuntime = await createPiCodingAgentRuntime({
    userConfigPath: thebeUserConfigPath(),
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
      : (dockerEngineProvider ?? unconfiguredContainerProvider());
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
  const navidrome = createNavidromeProviderFromEnv();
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

  const configFilePath = join(configDir, "config.json");
  const filesService = createFilesService({
    outputDirectory,
    storage,
  });
  const resolveHomelab = () =>
    createHomelabProvidersFromEnv(buildEffectiveIntegrationsEnv(process.env));
  const homelabService = createHomelabService({
    containers: () => provider,
    homelab: resolveHomelab,
    media: { ...(emby ? { emby } : {}), ...(jellyfin ? { jellyfin } : {}) },
  });
  const pluginsService = createPluginsService({
    configPath: configFilePath,
    workspacePath,
    agentDir,
  });
  const settings = createRuntimeSettings({
    configPath: configFilePath,
    selection,
  });
  const integrations = loadIntegrationsConfig({ path: configFilePath });
  const integrationEnv = buildEffectiveIntegrationsEnv(process.env, {
    loaded: integrations,
  });
  const releaseSearch = createProwlarrSearchProviderFromEnv(integrationEnv);
  const { sources, evalMaxPerHour } = loadSourcesConfig(configDir, process.env);
  const app = createThebeApp({
    pairedAppTransport: options?.pairedAppTransport ?? false,
    runtime: piRuntime,
    provider,
    runtimeSettings: settings,
    onRestart: options?.onRestart,
    restartMode: options?.restartMode,
    plugins: pluginsService,
    files: filesService,
    homelab: resolveHomelab,
    homelabService,
    version,
    machines: {
      configDir,
      integrations,
      containerConnection:
        baseUrl && arcaneKey
          ? "arcane"
          : dockerEngineProvider
            ? "docker_proxy"
            : undefined,
    },
    // The token file, `THEBE_TOKEN` and the per-device tokens are read as they change, so
    // `thebe token` commands apply without a restart.
    access: {
      dir: configDir,
      directories: {
        workspace: workspacePath,
        outputs: outputDirectory,
        agent: resolve(agentDir),
        sessions: resolve(sessionDir),
        store: resolve(agentStoreDir),
      },
      webOrigin: options?.webOrigin,
      owner: tokenResolution.path
        ? fileTokenSource(tokenResolution.path)
        : () => tokenResolution.token,
    },
    token: createTokenVerifier({
      configDir,
      fallback: tokenResolution.path ? undefined : tokenResolution.token,
    }),
    // Held writes require the same active credential and grant set at approval time.
    mcpApprovalTtlMs: positiveInt(process.env.THEBE_MCP_APPROVAL_TTL_MS),
    mcpCallerActive: async (name, fingerprint, scopes) => {
      if (!fingerprint) return false;
      if (fingerprint === "stdio:local") {
        return scopes === undefined;
      }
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
        activeScopes
          .map((scope) => scope as string)
          .sort()
          .every((scope, index) => scope === expected[index])
      );
    },
    agentStoreDir,
    sources:
      sources.containerHealth || sources.downloadCompleted
        ? sources
        : undefined,
    sourceAdapters: eventIntegrations.map((integration) => integration.source),
    channelAdapters: eventIntegrations.map(
      (integration) => integration.channel
    ),
    evalMaxPerHour,
    dailyBackgroundTokenBudget: parseDailyBackgroundTokenBudget(process.env),
    ttfbMs: firstResponseTimeout(process.env.THEBE_FIRST_RESPONSE_TIMEOUT_MS),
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
    model: defaultModel,
    autoCompact: userConfig.autoCompact,
    autoSummary: userConfig.autoSummary,
    autoSummaryDelayMs: userConfig.autoSummaryDelayMs,
    permissionMode: userConfig.permissionMode,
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
      // Agent-side downloads/search/music/webSearch/serviceApis snapshot integrationEnv at startup
      // (`hotReload: false` in INTEGRATION_SERVICE_DESCRIPTORS); only homelab/indexer check resolve live.
      downloads: createAgentDownloadHub(
        [
          createQBittorrentDownloadProviderFromEnv(integrationEnv),
          createAria2DownloadProviderFromEnv(integrationEnv),
        ].filter((engine) => engine !== undefined),
        {
          configDir,
          loaded: integrations,
          isIndexerAddress: (url) =>
            createProwlarrSearchProviderFromEnv(
              buildEffectiveIntegrationsEnv(process.env)
            )?.ownsAddress(url) === true,
        }
      ),
      transfer: openList ? createOpenListTransferProvider(openList) : undefined,
      storage,
      uploadRoots: [workspacePath, outputDirectory],
      libraries: createLibraryRefreshProvidersFromEnv(),
      search: releaseSearch,
      media: { ...(emby ? { emby } : {}), ...(jellyfin ? { jellyfin } : {}) },
      jobStore: createFileJobStore(join(agentStoreDir, "pipeline-jobs.json")),
    },
    musicResearch: createMusicResearchProvider(),
    musicSources: createMusicSourcesFromEnv(integrationEnv),
    webSearch: integrationEnv.THEBE_WEB_SEARCH_URL?.trim()
      ? createWebSearchProvider({
          endpoint: integrationEnv.THEBE_WEB_SEARCH_URL,
        })
      : undefined,
    emby,
    jellyfin,
    immich,
    serviceAPIProviders: createServiceAPIProvidersFromEnv(integrationEnv),
    backgroundTaskProviders: [
      ...(() => {
        const provider =
          createQBittorrentBackgroundTaskProviderFromEnv(integrationEnv);
        return provider ? [provider] : [];
      })(),
      ...(arcaneBackgroundTaskProvider ? [arcaneBackgroundTaskProvider] : []),
      ...(openListBackgroundTaskProvider
        ? [openListBackgroundTaskProvider]
        : []),
    ],
    oauth,
  });

  return {
    runtime: piRuntime,
    agent: app.agent,
    prompt: app.prompt,
    send: app.send,
    handler: app.handler,
    quiesce: () => app.agent.quiesce(),
    version,
    model: defaultModel,
    configDir,
    workspacePath,
    outputDirectory,
    token: tokenResolution.token,
    tokenGenerated: tokenResolution.generated,
    tokenPath: tokenResolution.path,
    async disposeResources() {
      try {
        await piRuntime.dispose();
      } finally {
        await disposeOsSandbox();
      }
    },
    allowedHosts,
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

function unconfiguredContainerProvider(): ContainerInfoProvider {
  async function unavailable(): Promise<never> {
    throw new Error(
      "No container provider is configured (set ARCANE_BASE_URL/ARCANE_API_KEY, or THEBE_DOCKER_PROXY_URL for the Docker Engine API)"
    );
  }
  return {
    listContainers: unavailable,
    inspectContainer: unavailable,
    getContainerLogs: unavailable,
    getStatusSummary: unavailable,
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
 * `THEBE_BACKGROUND_TOKEN_BUDGET`: autonomous input + output + cache-write tokens per server-local day.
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

function firstResponseTimeout(value: string | undefined) {
  const ms = positiveInt(value);
  // Node clamps an overflowing delay to one millisecond.
  return ms && ms <= 2_147_483_647 ? ms : undefined;
}

function positiveInt(value: string | undefined): number | undefined {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

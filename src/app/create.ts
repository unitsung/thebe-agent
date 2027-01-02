import { createReportDelivery } from "../agent/observability/report-delivery.ts";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { ContainerInfoProvider } from "../agent/capabilities/containers.ts";
import type { ServiceAPIProvider } from "../agent/capabilities/service-api.ts";
import type { NavidromeProvider } from "../agent/capabilities/navidrome.ts";
import type { PipelineProviders } from "../agent/capabilities/pipeline/providers.ts";
import type { MusicResearchProvider } from "../agent/capabilities/music-research.ts";
import type { MusicSourcesProvider } from "../agent/capabilities/music-sources.ts";
import type { WebSearchProvider } from "../agent/capabilities/web-search.ts";
import type {
  MediaLibraryProvider,
  PhotoLibraryProvider,
} from "../agent/capabilities/media.ts";
import type { AgentRuntime, PromptInput } from "../agent/runtime/interface.ts";
import { resolveAllowedHosts } from "../delivery/http/server/bind.ts";
import { createThebeHttpHandler } from "../delivery/http/handler.ts";
import { createDeviceRegistry } from "../delivery/http/access/devices.ts";
import { createPushIdentity } from "./push/identity.ts";
import { createPushInvitations } from "./push/invitations.ts";
import { createPushRevocations } from "./push/revocations.ts";
import { createRelayCapabilities } from "./push/capabilities.ts";
import { createQuietHoursStore } from "../agent/communication/notifications/quiet-hours.ts";
import {
  createQuietHoursNotifier,
  type QuietHoursNotifier,
} from "./push/quiet-notifier.ts";
import { createPushNotifier, type PushNotice } from "./push/notifier.ts";
import { createThebeAgent, type ThebeAgent } from "../agent/index.ts";
import { createMcpClientRegistry } from "../plugins/integrations/mcp/index.ts";
import type { McpRegistry } from "../agent/extensions/mcp.ts";
import type { AgentSettingsStore } from "../agent/settings/product.ts";
import type { AgentMemoryStore } from "../agent/conversation/memory/store.ts";
import type { ArtifactStore } from "../agent/activity/artifacts/store.ts";
import type { StrmRepairProvider } from "../agent/capabilities/strm.ts";
import type { ProductBackgroundTaskProvider } from "../agent/orchestration/background-tasks/product.ts";
import type { OAuthHttpIntegration } from "../delivery/http/oauth/service.ts";
import type { Source } from "../agent/events/sources/types.ts";
import type { ChannelAdapter } from "../agent/communication/channels/types.ts";
import {
  createNotificationService,
  ticketNotificationTargetId,
  type NotificationService,
} from "../agent/communication/notifications/service.ts";
import { createNotificationChannelConfigService } from "../agent/communication/notifications/channel-config-service.ts";
import type { NotificationChannelConfig } from "../agent/communication/notifications/channel-config.ts";
import type {
  NotificationAdapter,
  NotificationTarget,
} from "../agent/communication/notifications/types.ts";
import { priorityForGoalNotice } from "../agent/communication/notifications/types.ts";
import type { ChannelRef } from "../agent/events/sources/types.ts";
import { createChannelNotificationAdapter } from "../plugins/communication/notifications/channel.ts";
import {
  createImNotificationAdapter,
  createWechatNotificationAdapter,
} from "../plugins/communication/notifications/im.ts";
import { createImIntegration } from "./channels/im.ts";
import type { ImGateway } from "../agent/communication/im/gateway.ts";
import type { ImAdapterFactory } from "../agent/communication/im/types.ts";
import { isPendingApproval } from "../agent/activity/types.ts";
import {
  containerBinding,
  storageBinding,
  createMachineServices,
  type ContainerConnection,
} from "./instances/machines.ts";

const APPROVAL_PUSH_CATEGORY = "thebe.permission";
const APPROVAL_PUSH_ID_PREFIX = "approval-";
const APPROVAL_PUSH_MAX_AGE_MS = 30 * 60 * 1000;

function isApprovalPush({
  category,
  id,
}: Pick<PushNotice, "id" | "category">): boolean {
  return (
    category === APPROVAL_PUSH_CATEGORY &&
    id.startsWith(APPROVAL_PUSH_ID_PREFIX)
  );
}

export type ThebeAppPrompt = (
  text: string
) => Promise<{ text: string; tools: string[] }>;

/** @deprecated Use ThebeAppPrompt */
export type ThebeAppSend = ThebeAppPrompt;

export function createThebeApp(options: {
  pairedAppTransport?: boolean;
  runtime: AgentRuntime;
  provider: ContainerInfoProvider;
  runtimeSettings?: import("./runtime/runtime-settings.ts").RuntimeSettings;
  onRestart?: () => Promise<void> | void;
  restartMode?: "respawn" | "exit";
  extraTools?: () => import("../agent/runtime/interface.ts").CustomToolDefinition[];
  plugins?: import("./services/plugins-service.ts").PluginsService;
  files?: import("./services/files-service.ts").FilesService;
  homelab?: () => import("../agent/capabilities/homelab.ts").HomelabProviders;
  homelabService?: import("./services/homelab-service.ts").HomelabService;
  version?: string;
  access?: import("../delivery/http/access/agent-access.ts").AccessOptions;
  token?:
    | string
    | import("../delivery/http/access/token-store.ts").TokenSource
    | import("../delivery/http/access/token-store.ts").TokenVerifier
    | import("../delivery/http/access/token-store.ts").AsyncTokenVerifier;
  auditPath?: string;
  agentStoreDir?: string;
  /** Sources Core watches for events; see `CreateThebeAgentOptions.sources`. Off unless given. */
  sources?: {
    containerHealth?: boolean;
    downloadCompleted?: boolean;
    intervalMs?: number;
  };
  /** Eval's hourly limit on questions to the model; see `CreateThebeAgentOptions.evalMaxPerHour`. */
  evalMaxPerHour?: number;
  /** Host supplied Sources polled alongside the built-in ones (GitHub, Feishu, …). */
  sourceAdapters?: readonly Source[];
  /** Host supplied reply channels for Ticket notices, matching `ChannelRef.source`. */
  channelAdapters?: readonly ChannelAdapter[];
  /** Autonomous model tokens per server-local day; see `CreateThebeAgentOptions.dailyBackgroundTokenBudget`. */
  dailyBackgroundTokenBudget?: number;
  /** Maximum word/token limit for proactive messages (default: 100). */
  maxProactiveWords?: number;
  /** Autonomous budget warning thresholds (e.g. [0.5, 0.8, 0.9, 1.0]); see `CreateThebeAgentOptions.dailyBackgroundTokenBudgetThresholds`. */
  dailyBackgroundTokenBudgetThresholds?: number[];
  /** Deterministic stuck-task thresholds; see `CreateThebeAgentOptions.watchdog`. */
  watchdog?: {
    intervalMs?: number;
    goalFirstMs?: number;
    goalSecondMs?: number;
    workerFirstMs?: number;
    workerSecondMs?: number;
  };
  /** The Push Relay events are sent to. Unset: Core registers devices but sends no push. */
  pushRelayUrl?: string;
  /** Advertise proof-based device pairing for the configured relay. */
  pushPairingRequired?: boolean;
  /** Replaces `fetch` for calls to the Push Relay; tests use it to stand in for the relay. */
  pushFetch?: typeof fetch;
  /** Multi-channel notification transports (webhook, Telegram, WeCom, DingTalk, email). */
  notificationAdapters?: readonly NotificationAdapter[];
  /** Inject a composed notification service; tests use it to observe or replace delivery. */
  notifications?: NotificationService;
  /** Rebuild notification adapters when the owner-only channel config changes. */
  notificationConfig?: {
    dir: string;
    build: (
      config: NotificationChannelConfig
    ) => readonly NotificationAdapter[];
    watch?: boolean;
  };
  /**
   * Two-way IM channels. Omit and the feature is absent; the server passes the host environment,
   * which seeds an environment-owned Telegram account when `THEBE_TELEGRAM_BOT_TOKEN` is set.
   */
  im?: {
    dir?: string;
    env?: NodeJS.ProcessEnv;
    fetch?: typeof fetch;
    factories?: readonly ImAdapterFactory[];
  };
  now?: () => Date;
  callerId?: string;
  model?: import("../agent/runtime/interface.ts").RuntimeModelRef;
  mainSessionModel?: import("../agent/runtime/interface.ts").RuntimeModelRef;
  allowedHosts?: string[];
  sessionIdleTimeoutMs?: number;
  ttfbMs?: number;
  modelResultLimit?: number;
  autoCompact?: boolean;
  autoSummary?: boolean;
  autoSummaryDelayMs?: number;
  permissionMode?: import("../agent/runtime/interface.ts").PermissionMode;
  fullAccessAllowed?: boolean;
  remoteBashAllowed?: boolean;
  mcpWritesAllowed?: boolean;
  mcpWritesApproval?: boolean;
  mcpApprovalTtlMs?: number;
  mcpCallerActive?: (
    name: string,
    fingerprint?: string,
    scopes?: readonly string[]
  ) => boolean | Promise<boolean>;
  maxSubagentConcurrency?: number;
  maxSubagentsPerParent?: number;
  workspacePath?: string;
  outputDirectory?: string;
  settingsStore?: AgentSettingsStore;
  memoryStore?: AgentMemoryStore;
  mcp?: McpRegistry;
  artifactStore?: ArtifactStore;
  strmRepairProvider?: StrmRepairProvider;
  navidrome?: NavidromeProvider;
  pipeline?: PipelineProviders;
  musicResearch?: MusicResearchProvider;
  musicSources?: MusicSourcesProvider;
  webSearch?: WebSearchProvider;
  emby?: MediaLibraryProvider;
  jellyfin?: MediaLibraryProvider;
  immich?: PhotoLibraryProvider;
  backgroundTaskProviders?: readonly ProductBackgroundTaskProvider[];
  serviceAPIProviders?: readonly ServiceAPIProvider[];
  machines?: {
    configDir: string;
    env?: NodeJS.ProcessEnv;
    integrations?: import("./config/integrations-config.ts").LoadedIntegrationsConfig;
    probeTimeoutMs?: number;
    containerConnection?: ContainerConnection;
  };
  oauth?: OAuthHttpIntegration;
}): {
  agent: ThebeAgent;
  prompt: ThebeAppPrompt;
  send: ThebeAppSend;
  handler: ReturnType<typeof createThebeHttpHandler>;
  im?: ImGateway;
} {
  const storedSettings = options.settingsStore?.load();
  const mcp =
    options.mcp ??
    createMcpClientRegistry({
      cwd: options.workspacePath,
      serverStates: storedSettings?.mcpServerStates,
    });
  const clock = options.now ?? (() => new Date());
  const deviceDir = options.agentStoreDir
    ? join(options.agentStoreDir, "devices")
    : undefined;
  const deviceRegistry = createDeviceRegistry({ dir: deviceDir, now: clock });
  const relayUrl = options.pushRelayUrl?.trim();
  const pushIdentity = relayUrl
    ? createPushIdentity({ dir: deviceDir })
    : undefined;
  const capabilities =
    relayUrl && options.pushPairingRequired
      ? createRelayCapabilities({
          relayUrl,
          fetch: options.pushFetch,
          now: clock,
        })
      : undefined;
  const pushRevocations =
    relayUrl && pushIdentity && capabilities
      ? createPushRevocations({
          capabilities,
          devices: deviceRegistry,
          identity: pushIdentity,
          relayUrl,
          fetch: options.pushFetch,
          now: clock,
        })
      : undefined;
  pushRevocations?.start();
  // Quiet hours only delay the push; the approval itself is already waiting.
  const quietHours = createQuietHoursStore({ dir: deviceDir });
  let notifier: QuietHoursNotifier | undefined;
  const notifyPush = (notice: PushNotice) => {
    if (
      !options.pushPairingRequired ||
      isApprovalPush(notice) ||
      notice.category === "thebe.ticket" ||
      notice.category === "thebe.push_test"
    ) {
      return notifier?.notify(notice);
    }
  };
  function notifyTicketPush(notice: { id: string; ticketId?: string }) {
    if (!options.pushPairingRequired || !notice.ticketId) return;
    return notifyPush({
      category: "thebe.ticket",
      title: "Thebe",
      body: "A ticket needs attention.",
      deepLink: `thebe://goal/${encodeURIComponent(notice.ticketId)}`,
      id: notice.id,
      ticket: notice.ticketId,
      createdAt: clock().getTime(),
    });
  }
  // A Ticket's recorded channel is a default notification target; wrapping the same ChannelAdapter
  // keeps its write-back and idempotency behaviour instead of adding a second delivery stack.
  const ticketNotificationAdapters = (options.channelAdapters ?? []).map(
    createChannelNotificationAdapter
  );
  let imNotificationAdapters: NotificationAdapter[] = [];
  const combineAdapters = (
    built: readonly NotificationAdapter[]
  ): NotificationAdapter[] => {
    const seen = new Set<string>();
    const combined = [
      ...built,
      ...imNotificationAdapters,
      ...ticketNotificationAdapters,
    ];
    return combined.filter((adapter) => {
      if (seen.has(adapter.id)) return false;
      seen.add(adapter.id);
      return true;
    });
  };
  const notificationAdapters = combineAdapters(
    options.notificationAdapters ?? []
  );
  const notifications =
    options.notifications ??
    createNotificationService({
      adapters: notificationAdapters,
      dir: options.agentStoreDir
        ? join(options.agentStoreDir, "notifications")
        : undefined,
      now: clock,
    });
  const notificationConfig = options.notificationConfig
    ? createNotificationChannelConfigService({
        dir: options.notificationConfig.dir,
        buildAdapters: (config) =>
          combineAdapters(options.notificationConfig!.build(config)),
        onChange: (adapters) => notifications.setAdapters(adapters),
        watch: options.notificationConfig.watch,
      })
    : undefined;
  void notificationConfig?.start();
  const ticketTargets = (
    channels: readonly ChannelRef[] | undefined
  ): NotificationTarget[] =>
    (channels ?? []).map((channel) => ({
      id: ticketNotificationTargetId(channel),
      channel,
      categories: "all",
      enabled: true,
    }));
  const agent = createThebeAgent({
    pairedAppTransport: options.pairedAppTransport,
    onRecipeIncident: async (notice) => {
      await notifications.notify(notice);
      await notifyTicketPush(notice);
    },
    onSourceFollowUpNotice: async (notice, channel) => {
      await notifications.notify(
        {
          id: notice.id,
          category: "attention",
          priority: "normal",
          title: "Thebe",
          body: notice.message,
          ticketId: notice.ticketId,
          goalId: notice.goalId,
          sourceFollowUp: notice.type,
          createdAt: clock().toISOString(),
        },
        { onlyTargets: ticketTargets([channel]) }
      );
    },
    onPendingApproval: (record) => {
      const id = `${APPROVAL_PUSH_ID_PREFIX}${record.id}`;
      const createdAt = Date.parse(record.createdAt);
      void notifyPush({
        category: APPROVAL_PUSH_CATEGORY,
        title: "Thebe",
        body: "An action is waiting for your approval.",
        deepLink: `thebe://approval/${encodeURIComponent(record.id)}`,
        id,
        ...(Number.isFinite(createdAt) ? { createdAt } : {}),
      });
      void notifications.notify({
        id,
        category: "attention",
        priority: "critical",
        title: "Thebe",
        body: "An action is waiting for your approval.",
        deepLink: `thebe://approval/${encodeURIComponent(record.id)}`,
        createdAt: clock().toISOString(),
      });
    },
    onGoalNeedsPerson: async (notice) => {
      await notifyTicketPush(notice);
      await notifyPush({
        category: "thebe.activity",
        title: "Thebe",
        body: notice.message,
        deepLink: `thebe://goal/${encodeURIComponent(notice.goalId)}`,
        id: notice.id,
        ticket: notice.ticketId ?? notice.goalId,
      });
      await notifications.notify(
        {
          id: notice.id,
          category: "attention",
          priority: priorityForGoalNotice("goal_needs_person", notice.reason),
          title: "Thebe",
          body: notice.message,
          deepLink: `thebe://goal/${encodeURIComponent(notice.goalId)}`,
          ...(notice.ticketId ? { ticketId: notice.ticketId } : {}),
          goalId: notice.goalId,
          ticketReason: notice.reason,
          createdAt: clock().toISOString(),
        },
        { extraTargets: ticketTargets(notice.channels) }
      );
    },
    onGoalCompleted: async (notice) => {
      if (notice.failed) await notifyTicketPush(notice);
      await notifyPush({
        category: "thebe.activity",
        title: "Thebe",
        body: notice.message,
        deepLink: `thebe://goal/${encodeURIComponent(notice.goalId)}`,
        id: notice.id,
        ticket: notice.ticketId ?? notice.goalId,
      });
      await notifications.notify(
        {
          id: notice.id,
          category: notice.failed ? "failed" : "completed",
          priority: "normal",
          title: "Thebe",
          body: notice.message,
          deepLink: `thebe://goal/${encodeURIComponent(notice.goalId)}`,
          ...(notice.ticketId ? { ticketId: notice.ticketId } : {}),
          goalId: notice.goalId,
          createdAt: clock().toISOString(),
        },
        { extraTargets: ticketTargets(notice.channels) }
      );
    },
    onEvalUnavailable: async (notice) => {
      await notifyPush({
        category: "thebe.activity",
        title: "Thebe",
        body: notice.message,
        deepLink: "thebe://core",
        id: notice.id,
      });
      await notifications.notify({
        id: notice.id,
        category: "source_health",
        priority: "normal",
        title: "Thebe",
        body: notice.message,
        deepLink: "thebe://core",
        createdAt: clock().toISOString(),
      });
    },
    onCostAlert: async (notice) => {
      await Promise.all([
        notifications.notify(notice),
        notifyPush({
          category: "thebe.activity",
          title: notice.title,
          body: notice.body,
          deepLink: "thebe://usage",
          id: notice.id,
        }),
      ]);
    },
    onBackgroundBudgetPaused: async (notice) => {
      await notifyPush({
        category: "thebe.activity",
        title: "Background work paused",
        body: notice.message,
        deepLink: "thebe://usage",
        id: notice.id,
      });
      await notifications.notify({
        id: notice.id,
        category: "budget",
        priority: "critical",
        title: "Background work paused",
        body: notice.message,
        deepLink: "thebe://usage",
        createdAt: clock().toISOString(),
      });
    },
    onBackgroundBudgetThreshold: async (notice) => {
      await notifyPush({
        category: "thebe.activity",
        title:
          notice.title ??
          `Background budget at ${Math.round((notice.threshold ?? 1) * 100)}%`,
        body: notice.message,
        deepLink: "thebe://usage",
        id: notice.id,
      });
      await notifications.notify({
        id: notice.id,
        category: "budget",
        priority: "normal",
        title:
          notice.title ??
          `Background budget at ${Math.round((notice.threshold ?? 1) * 100)}%`,
        body: notice.message,
        deepLink: "thebe://usage",
        createdAt: clock().toISOString(),
      });
    },
    onProactiveMessage: async (notice) => {
      await notifyPush({
        category: "thebe.activity",
        title: "Thebe",
        body: notice.summary ?? notice.body,
        deepLink: notice.deepLink ?? "thebe://main-session",
        id: notice.id,
        ticket: notice.ticketId,
      });
      await notifications.notify({
        id: notice.id,
        category: "attention",
        priority: "normal",
        title: "Thebe",
        body: notice.summary ?? notice.body,
        deepLink: notice.deepLink ?? "thebe://main-session",
        ...(notice.ticketId ? { ticketId: notice.ticketId } : {}),
        createdAt: clock().toISOString(),
      });
    },
    runtime: options.runtime,
    provider: options.provider,
    containerBinding: options.machines && containerBinding(options.machines),
    storageBinding: options.machines && storageBinding(options.machines),
    auditPath: options.auditPath,
    agentStoreDir: options.agentStoreDir,
    sources: options.sources,
    sourceAdapters: options.sourceAdapters,
    channelAdapters: options.channelAdapters,
    evalMaxPerHour: options.evalMaxPerHour,
    dailyBackgroundTokenBudget: options.dailyBackgroundTokenBudget,
    maxProactiveWords: options.maxProactiveWords,
    dailyBackgroundTokenBudgetThresholds:
      options.dailyBackgroundTokenBudgetThresholds,
    watchdog: options.watchdog,
    now: options.now,
    callerId: options.callerId,
    model: options.model,
    mainSessionModel: options.mainSessionModel,
    sessionIdleTimeoutMs: options.sessionIdleTimeoutMs,
    ttfbMs: options.ttfbMs,
    modelResultLimit: options.modelResultLimit,
    autoCompact: options.autoCompact,
    autoSummary: options.autoSummary,
    autoSummaryDelayMs: options.autoSummaryDelayMs,
    permissionMode: options.permissionMode,
    fullAccessAllowed: options.fullAccessAllowed,
    remoteBashAllowed: options.remoteBashAllowed,
    mcpWritesAllowed: options.mcpWritesAllowed,
    mcpWritesApproval: options.mcpWritesApproval,
    mcpApprovalTtlMs: options.mcpApprovalTtlMs,
    mcpCallerActive: options.mcpCallerActive,
    maxSubagentConcurrency: options.maxSubagentConcurrency,
    maxSubagentsPerParent: options.maxSubagentsPerParent,
    workspacePath: options.workspacePath,
    outputDirectory: options.outputDirectory,
    mcp,
    settingsStore: options.settingsStore,
    memoryStore: options.memoryStore,
    artifactStore: options.artifactStore,
    extraTools: options.extraTools,
    homelab: options.homelab,
    strmRepairProvider: options.strmRepairProvider,
    navidrome: options.navidrome,
    pipeline: options.pipeline,
    musicResearch: options.musicResearch,
    musicSources: options.musicSources,
    webSearch: options.webSearch,
    emby: options.emby,
    jellyfin: options.jellyfin,
    immich: options.immich,
    backgroundTaskProviders: options.backgroundTaskProviders,
    serviceAPIProviders: options.serviceAPIProviders,
  });
  const pushNotifier =
    relayUrl && pushIdentity
      ? createPushNotifier({
          relayUrl,
          identity: pushIdentity,
          devices: deviceRegistry,
          dir: deviceDir,
          fetch: options.pushFetch,
          now: clock,
          async prepare(notice) {
            if (
              notice.category === "thebe.push_test" ||
              notice.category === "thebe.ticket"
            ) {
              const createdAt = notice.createdAt;
              if (
                createdAt === undefined ||
                clock().getTime() - createdAt >= APPROVAL_PUSH_MAX_AGE_MS
              ) {
                return { dropReason: "push notice expired" };
              }
              if (capabilities) {
                const support = await capabilities();
                if (support.relayStatus === "unknown")
                  throw new Error("Relay capabilities unavailable");
                const supported =
                  notice.category === "thebe.ticket"
                    ? support.ticketAlertsAvailable
                    : support.testPushAvailable;
                if (!supported)
                  return { dropReason: "Relay does not support this notice" };
              }
              return { createdAt: Math.floor(createdAt / 1000) };
            }
            if (!isApprovalPush(notice)) {
              return options.pushPairingRequired
                ? { dropReason: "official relay only accepts approval notices" }
                : undefined;
            }
            const record = await agent.getActivity(
              notice.id.slice(APPROVAL_PUSH_ID_PREFIX.length)
            );
            if (
              !record ||
              record.group !== "needs_approval" ||
              !isPendingApproval(record)
            ) {
              return { dropReason: "approval no longer pending" };
            }
            const createdAt = Date.parse(record.createdAt);
            if (
              !Number.isFinite(createdAt) ||
              clock().getTime() - createdAt >= APPROVAL_PUSH_MAX_AGE_MS
            ) {
              return { dropReason: "approval notice expired" };
            }
            return options.pushPairingRequired
              ? { createdAt: Math.floor(createdAt / 1000) }
              : undefined;
          },
        })
      : undefined;
  if (pushNotifier) {
    notifier = createQuietHoursNotifier({
      inner: pushNotifier,
      quiet: quietHours,
      dir: deviceDir,
      now: clock,
      expiresAt(notice) {
        if (
          notice.createdAt !== undefined &&
          (isApprovalPush(notice) ||
            notice.category === "thebe.ticket" ||
            notice.category === "thebe.push_test")
        ) {
          return notice.createdAt + APPROVAL_PUSH_MAX_AGE_MS;
        }
      },
    });
    void notifier.resume();
  }
  const imAgent = {
    askMainSession: (
      input: string | PromptInput,
      promptOptions?: { mode?: "prompt" | "followUp"; conversationId?: string }
    ) => agent.askMainSession(input, promptOptions),
    isMainSessionBusy: (id?: string) => agent.isBusy(id ?? agent.mainSessionId),
    isMainSessionStreaming: () => agent.isStreaming(agent.mainSessionId),
  };
  const im = options.im
    ? createImIntegration({
        agent: imAgent,
        dir:
          options.im.dir ??
          (options.agentStoreDir
            ? join(options.agentStoreDir, "im")
            : undefined),
        env: options.im.env,
        fetch: options.im.fetch,
        factories: options.im.factories,
        now: clock,
      })
    : undefined;
  // Startup is background: a channel that cannot connect must not delay the HTTP listener.
  void im?.start().catch(() => {});
  if (im) {
    // The IM gateway exists only after the agent, so add its notification transport once both exist.
    imNotificationAdapters = [
      createImNotificationAdapter({ im }),
      createWechatNotificationAdapter(im),
    ];
    notifications.setAdapters(
      combineAdapters(options.notificationAdapters ?? [])
    );
  }
  // Start delivery only after every adapter, including the IM transport, is registered. A queued
  // notice must not be dropped as adapter_missing during startup.
  notifications.start();
  const reports = createReportDelivery({
    notifications,
    now: clock,
    read: agent.operationsReport,
  });
  reports.start();
  const prompt: ThebeAppPrompt = async (text) => {
    const result = await agent.prompt(text);
    return { text: result.text, tools: result.tools };
  };
  // Notification delivery is app-level, so quiesce has to stop its timer too; otherwise a maintenance
  // window could still write outbox state while the rest of Core is idle.
  const quiesce = agent.quiesce.bind(agent);
  const unquiesce = agent.unquiesce.bind(agent);
  agent.quiesce = async () => {
    // Let an in-flight notice finish while its IM transport is still running, then stop the channel.
    await reports.stop();
    await notifications.stop();
    await pushRevocations?.stop();
    await im?.stop();
    notificationConfig?.stop();
    notifier?.close();
    await quiesce();
  };
  agent.unquiesce = async () => {
    await unquiesce();
    await notificationConfig?.start();
    pushRevocations?.start();
    await notifier?.resume();
    await im?.start();
    notifications.start();
    reports.start();
  };
  const handler = createThebeHttpHandler({
    version: options.version ?? "0.1.0",
    token: options.token,
    access: options.access,
    agent,
    runtimeSettings: options.runtimeSettings,
    onRestart: options.onRestart,
    restartMode: options.restartMode,
    plugins: options.plugins,
    files: options.files,
    homelab: options.homelabService,
    allowedHosts: options.allowedHosts ?? resolveAllowedHosts("127.0.0.1"),
    deviceRegistry,
    pushIdentity:
      pushIdentity && relayUrl
        ? {
            publicKey: pushIdentity.publicKey,
            relayUrl,
            ...(options.pushPairingRequired
              ? {
                  invitations: createPushInvitations(
                    pushIdentity.publicKey,
                    clock
                  ),
                  signPairingChallenge: (challenge: string) =>
                    pushIdentity.sign(
                      JSON.stringify([
                        "thebe-push-pairing-v1",
                        pushIdentity.publicKey,
                        challenge,
                      ])
                    ),
                }
              : {}),
          }
        : undefined,
    quietHours: {
      get: quietHours.get,
      async set(value) {
        const saved = await quietHours.set(value);
        await notifier?.reschedule();
        return saved;
      },
    },
    pushOutbox: notifier
      ? {
          status: notifier.status,
          history: notifier.history,
          ...(options.pushPairingRequired
            ? {
                capabilities,
                syncRevocations: pushRevocations?.flush,
                revocationCheck: pushRevocations?.revocationCheck,
                async sendTest(relayDeviceId: string) {
                  const id = `device-test-${randomUUID()}`;
                  await notifyPush({
                    id,
                    relayDeviceId,
                    category: "thebe.push_test",
                    title: "Thebe",
                    body: "Thebe push test",
                    deepLink: "thebe://push-test",
                    createdAt: clock().getTime(),
                  });
                  return id;
                },
              }
            : {}),
        }
      : undefined,
    notifications,
    notificationConfig,
    im,
    workspacePath: options.workspacePath,
    oauth: options.oauth,
    machines: options.machines
      ? createMachineServices({
          configDir: options.machines.configDir,
          env: options.machines.env,
          probeTimeoutMs: options.machines.probeTimeoutMs,
          media: {
            emby: options.emby,
            jellyfin: options.jellyfin,
            immich: options.immich,
            navidrome: options.navidrome,
          },
          uploadRoots: options.pipeline?.uploadRoots,
          downloads: options.pipeline?.downloads,
          integrations: options.machines.integrations,
          providers: {
            homelab: options.homelab,
            prowlarr: Boolean(options.pipeline?.search),
            webSearch: Boolean(options.webSearch),
            sqmusic: Boolean(options.musicSources?.sqmusic),
            netease: Boolean(options.musicSources?.netease),
          },
          containers: options.machines.containerConnection
            ? {
                via: options.machines.containerConnection,
                provider: options.provider,
              }
            : undefined,
          mcp,
          openapi: options.serviceAPIProviders,
          now: clock,
        })
      : undefined,
  });
  return { agent, prompt, send: prompt, handler, ...(im ? { im } : {}) };
}

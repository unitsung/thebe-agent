import { existsSync, mkdirSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import type {
  ModelRuntime,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import type {
  AgentRuntime,
  CreateRuntimeSessionOptions,
  NormalizedEvent,
} from "../../agent/runtime/interface.ts";
import { PI_RUNTIME_ID } from "../../agent/runtime/interface.ts";
import { createPiRuntimeAuth } from "./auth/oauth.ts";
import { classify } from "./classify.ts";
import { translator } from "./translator.ts";
import {
  modelKey,
  resolveModelRef as resolvePiModel,
  toRuntimeModel,
  withoutPlaceholderLimits,
} from "./config/model-config.ts";
import { syncAgentModelsFile } from "./config/provider-config.ts";
import { createProviderConfigurationStore } from "./config/provider-config.ts";
import {
  loadRuntimePreferences,
  thebeUserConfigPath,
} from "../../agent/settings/user-config.ts";
import { discoverProviderModels } from "./config/model-config.ts";
import { probeProviderDraft } from "./config/probe-provider.ts";
import { loadPiSdk } from "./sdk/load-pi.ts";
import {
  attachPiSessionWrapper,
  createSessionBashOperations,
  openPiSession,
  toolControllersFor,
  workspaceFor,
} from "./session/open-session.ts";
import { wrapSession as wrapPiSession } from "./session/wrap-session.ts";
import type { PiSession } from "./session/pi-tools.ts";
import {
  createBackgroundTaskRegistry,
  type BackgroundTaskRegistry,
} from "./session/background-tasks.ts";
import { httpError } from "../../agent/types.ts";

export { sanitizeBashEnv } from "../../agent/security/session-policies.ts";

export type PiCodingAgentRuntimeOptions = {
  cwd?: string;
  agentDir?: string;
  sessionDir?: string;
  userConfigPath?: string;
  inMemory?: boolean;
  modelRuntime?: ModelRuntime;
  model?: unknown;
  apiKey?: { providerId: string; key: string };
};

export async function createPiCodingAgentRuntime(
  options: PiCodingAgentRuntimeOptions = {}
): Promise<AgentRuntime & { dispose(): Promise<void> }> {
  const sdk = await loadPiSdk();
  const loadUserConfig = () => loadRuntimePreferences(options.userConfigPath);
  const cwd = options.cwd ?? process.cwd();
  const inMemory = options.inMemory ?? !options.sessionDir;
  if (options.sessionDir) {
    mkdirSync(options.sessionDir, { recursive: true });
  }
  if (options.agentDir) {
    try {
      syncAgentModelsFile(options.agentDir, loadUserConfig().providers);
    } catch (error) {
      // A corrupt models.json is left in place rather than replaced. Core can
      // still start, and the message says which file needs attention.
      console.error(
        `[thebe] could not sync provider settings: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  const modelRuntime =
    options.modelRuntime ??
    (await sdk.ModelRuntime.create({
      authPath: options.agentDir ? `${options.agentDir}/auth.json` : undefined,
      modelsPath: options.agentDir
        ? `${options.agentDir}/models.json`
        : undefined,
      allowModelNetwork: false,
      refreshOnCreate: false,
    }));

  if (options.apiKey) {
    await modelRuntime.setRuntimeApiKey(
      options.apiKey.providerId,
      options.apiKey.key
    );
  }

  function resolveModelRef(providerId: string, modelId: string) {
    return resolvePiModel(
      (p, m) => modelRuntime.getModel(p, m),
      providerId,
      modelId
    );
  }

  const live = new Map<
    string,
    { session: PiSession; cleanups: Set<() => void> }
  >();

  function acquireLive(session: PiSession, cleanup: () => void): () => void {
    let entry = live.get(session.sessionId);
    if (!entry || entry.session !== session) {
      entry = { session, cleanups: new Set() };
      live.set(session.sessionId, entry);
    }
    entry.cleanups.add(cleanup);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const current = live.get(session.sessionId);
      if (!current || current.session !== session) return;
      current.cleanups.delete(cleanup);
      if (current.cleanups.size === 0) {
        live.delete(session.sessionId);
        session.dispose();
      }
    };
  }

  function disposeLiveEntry(runtimeSessionId: string): boolean {
    const entry = live.get(runtimeSessionId);
    if (!entry) return false;
    live.delete(runtimeSessionId);
    for (const cleanup of entry.cleanups) {
      entry.cleanups.delete(cleanup);
      cleanup();
    }
    entry.session.dispose();
    return true;
  }
  const backgroundTasks = new Map<string, BackgroundTaskRegistry>();
  const backgroundTaskDir = options.sessionDir
    ? join(options.sessionDir, "background-tasks")
    : undefined;
  let quiesced = false;
  let shutdown: Promise<void> | undefined;
  async function close() {
    quiesced = true;
    try {
      for (const id of live.keys()) disposeLiveEntry(id);
      livenessRegistry.clear();
    } finally {
      if (!options.modelRuntime) await modelRuntime.dispose();
    }
  }
  const livenessRegistry = new Map<string, Set<() => boolean>>();
  const providerAgentDir =
    options.agentDir ?? join(process.env.HOME ?? ".", ".thebe", "agent");
  const auth = createPiRuntimeAuth(modelRuntime);
  const providerConfigurations = createProviderConfigurationStore(
    providerAgentDir,
    options.userConfigPath ?? thebeUserConfigPath()
  );

  function backgroundTasksFor(
    runtimeSessionId: string
  ): BackgroundTaskRegistry {
    let registry = backgroundTasks.get(runtimeSessionId);
    if (!registry) {
      registry = createBackgroundTaskRegistry({
        dir: backgroundTaskDir,
        sessionId: runtimeSessionId,
      });
      backgroundTasks.set(runtimeSessionId, registry);
    }
    return registry;
  }

  async function availableKeys(providerId?: string): Promise<Set<string>> {
    try {
      const available = await modelRuntime.getAvailable(providerId);
      return new Set(available.map(modelKey));
    } catch {
      return new Set();
    }
  }

  async function open(
    create: Parameters<AgentRuntime["createSession"]>[0],
    sessionManager: SessionManager
  ) {
    return openPiSession(sdk, {
      loadUserConfig,
      create,
      sessionManager,
      cwd,
      agentDir: options.agentDir,
      modelRuntime,
      defaultModel: options.model,
      resolveModelRef,
      acquireLive,
      backgroundTasks: backgroundTasksFor(sessionManager.getSessionId()),
    });
  }

  function wrapExistingSession(
    session: PiSession,
    create: CreateRuntimeSessionOptions
  ) {
    const listeners = new Set<(event: NormalizedEvent) => void>();
    const tasks = backgroundTasksFor(session.sessionId);
    const resolvedWorkspacePath = create.cwd ?? workspaceFor(session) ?? cwd;
    const hostHandle = attachPiSessionWrapper(session, {
      create,
      listeners,
      workspacePath: resolvedWorkspacePath,
    });
    return wrapPiSession(
      session,
      create,
      listeners,
      resolveModelRef,
      async () => {
        await modelRuntime.refresh({ allowNetwork: false }).catch(() => {});
      },
      toolControllersFor(session),
      tasks,
      createSessionBashOperations(sdk, {
        create,
        workspacePath: resolvedWorkspacePath,
        backgroundTasks: tasks,
        listeners,
      }),
      {
        onActivate: hostHandle.activate,
        onDetach: hostHandle.detach,
        attachLive: (cleanup) => acquireLive(session, cleanup),
      }
    );
  }

  return {
    runtimeId: PI_RUNTIME_ID,
    translator: (selection) =>
      quiesced ? undefined : translator(modelRuntime, selection),
    async classify(input) {
      if (quiesced || input.signal.aborted) return {};
      return classify(modelRuntime, input);
    },
    async loadSkillDirectory(directory) {
      return sdk
        .loadSkillsFromDir({ dir: directory, source: "path" })
        .skills.map(
          ({
            name,
            description,
            filePath,
          }: {
            name: string;
            description: string;
            filePath: string;
          }) => ({ name, description, filePath })
        );
    },
    async createSession(create) {
      const sessionManager =
        (create.inMemory ?? inMemory)
          ? sdk.SessionManager.inMemory(create.cwd ?? cwd)
          : sdk.SessionManager.create(create.cwd ?? cwd, options.sessionDir);
      return open(create, sessionManager);
    },
    async deleteSession(runtimeSessionId) {
      const active = live.get(runtimeSessionId)?.session;
      let sessionPath = active?.sessionManager.getSessionFile?.();
      if (!sessionPath && !inMemory) {
        const listed = await sdk.SessionManager.list(cwd, options.sessionDir);
        sessionPath = listed.find(
          (row: { id: string; path: string }) => row.id === runtimeSessionId
        )?.path;
      }
      disposeLiveEntry(runtimeSessionId);
      livenessRegistry.delete(runtimeSessionId);
      if (!sessionPath || !existsSync(sessionPath)) return;

      const trashArgs = sessionPath.startsWith("-")
        ? ["--", sessionPath]
        : [sessionPath];
      const trashed = spawnSync("trash", trashArgs, { encoding: "utf8" });
      if (trashed.status === 0 || !existsSync(sessionPath)) return;
      await unlink(sessionPath);
    },
    async resumeSession(runtimeSessionId, create) {
      const existing = live.get(runtimeSessionId)?.session;
      if (existing) {
        return wrapExistingSession(existing, create);
      }
      let info: { id: string; path: string } | undefined;
      if (!inMemory) {
        const listed = (await sdk.SessionManager.list(
          create.cwd ?? cwd,
          options.sessionDir
        )) as Array<{ id: string; path: string }>;
        info = listed.find((row) => row.id === runtimeSessionId);
        if (!info) {
          const all = (await sdk.SessionManager.listAll(
            options.sessionDir
          )) as Array<{ id: string; path: string }>;
          info = all.find((row) => row.id === runtimeSessionId);
        }
      }
      if (info) {
        return open(
          create,
          sdk.SessionManager.open(info.path, options.sessionDir)
        );
      }
      const sessionManager = inMemory
        ? sdk.SessionManager.inMemory(create.cwd ?? cwd, {
            id: runtimeSessionId,
          })
        : sdk.SessionManager.create(create.cwd ?? cwd, options.sessionDir, {
            id: runtimeSessionId,
          });
      return open(create, sessionManager);
    },
    async listSessions() {
      if (inMemory) {
        return [...live.keys()].map((runtimeSessionId) => ({
          runtimeSessionId,
        }));
      }
      const listed = await sdk.SessionManager.list(cwd, options.sessionDir);
      return listed.map((row: { id: string }) => ({
        runtimeSessionId: row.id,
      }));
    },
    async listBackgroundTasksForSession(runtimeSessionId: string) {
      return backgroundTasksFor(runtimeSessionId).list();
    },
    async listModels(query?: {
      all?: boolean;
      providerId?: string;
      refresh?: boolean;
    }) {
      await modelRuntime.refresh({ allowNetwork: false }).catch(() => {});
      if (query?.refresh && query.providerId) {
        const providerId = query.providerId;
        const sample = modelRuntime.getModels(providerId)[0];
        const saved = await providerConfigurations.get(providerId);
        const api = saved?.api ?? sample?.api;
        const baseUrl = saved?.baseUrl ?? sample?.baseUrl;
        if (
          !baseUrl ||
          !api ||
          ![
            "openai-completions",
            "openai-responses",
            "anthropic-messages",
            "google-generative-ai",
          ].includes(api)
        ) {
          throw new Error(
            "This provider does not expose a supported model discovery endpoint"
          );
        }
        const configuration = saved ?? {
          providerId,
          baseUrl,
          api: api as import("../../agent/runtime/interface.ts").RuntimeProviderConfiguration["api"],
          models: modelRuntime.getModels(providerId).map((model) => ({
            id: model.id,
            name: model.name,
            contextWindow: model.contextWindow,
            maxTokens: model.maxTokens,
            reasoning: model.reasoning,
          })),
        };
        const resolved = await modelRuntime.getAuth(providerId);
        const discovered = await discoverProviderModels(
          configuration,
          resolved?.auth ?? {}
        );
        // An empty service list remains empty; never substitute the shared catalogue.
        if (!discovered.length) return [];
        const discoveredIds = new Set(discovered.map((model) => model.id));
        // Explicitly configured aliases can be callable even when the service
        // omits them from discovery. Retain them for existing sessions.
        await providerConfigurations.save({
          ...configuration,
          models: [
            ...configuration.models.filter(
              (model) => !discoveredIds.has(model.id)
            ),
            ...discovered,
          ],
        });
        await modelRuntime.refresh({ allowNetwork: false });
        const keys = await availableKeys(providerId);
        return discovered.map((model) => {
          const registered = modelRuntime.getModel(providerId, model.id);
          return withoutPlaceholderLimits(
            toRuntimeModel(
              registered ?? { ...model, provider: providerId },
              keys
            )
          );
        });
      }
      const models = modelRuntime.getModels(query?.providerId);
      const keys = await availableKeys(query?.providerId);
      const filtered =
        query?.all === false
          ? models.filter((model) => keys.has(modelKey(model)))
          : models;
      const list = filtered.map((model) => toRuntimeModel(model, keys));
      return list;
    },
    async listAvailableModels(query?: { providerId?: string }) {
      await modelRuntime.refresh({ allowNetwork: false }).catch(() => {});
      const available = await modelRuntime.getAvailable(query?.providerId);
      const keys = new Set(available.map(modelKey));
      const list = available.map((model) => toRuntimeModel(model, keys));
      return list;
    },
    async listProviders() {
      await modelRuntime.refresh({ allowNetwork: false }).catch(() => {});
      return auth.listProviders();
    },
    async providerConfiguration(providerId) {
      return providerConfigurations.get(providerId);
    },
    async checkProviderDraft(configuration, apiKey, modelId) {
      const { providerId, baseUrl, api } = configuration;
      const saved = await providerConfigurations.get(providerId);
      const same =
        saved &&
        saved.baseUrl.replace(/\/+$/, "") === baseUrl.replace(/\/+$/, "") &&
        saved.api === api;
      if (saved && !same && !apiKey)
        throw new Error("Enter a key for this endpoint");
      const credentials = apiKey
        ? { apiKey }
        : same
          ? ((await modelRuntime.getAuth(providerId))?.auth ?? {})
          : {};
      if (modelId)
        return probeProviderDraft(configuration, modelId, credentials.apiKey);
      const rows = await discoverProviderModels(
        same ? saved : configuration,
        credentials
      );
      return {
        models: rows.map((m) => ({
          providerId,
          modelId: m.id,
          displayName: typeof m.name === "string" ? m.name : m.id,
          contextWindow: m.contextWindow,
          maxOutputTokens: m.maxTokens,
        })),
      };
    },
    async saveProviderConfiguration(configuration, apiKey) {
      await providerConfigurations.save(configuration);
      await modelRuntime.refresh({ allowNetwork: false });
      if (apiKey?.trim())
        await auth.setApiKey(configuration.providerId, apiKey.trim());
      await modelRuntime.refresh({ allowNetwork: false });
    },
    async deleteProviderConfiguration(providerId) {
      await providerConfigurations.delete(providerId);
      await auth.logout(providerId);
      await modelRuntime.refresh({ allowNetwork: false });
    },
    async forkSession(runtimeSessionId, create, fork) {
      const parent = live.get(runtimeSessionId)?.session;
      if (parent && fork?.mode === "branch_in_place") {
        if (fork.atEntryId) {
          await parent.navigateTree(fork.atEntryId);
        }
        return wrapExistingSession(parent, create);
      }

      let manager: SessionManager;
      const livePath = parent?.sessionManager.getSessionFile?.();
      if (parent && !livePath) {
        manager = sdk.SessionManager.inMemory(
          create.cwd ?? cwd,
          undefined,
          structuredClone(parent.sessionManager.getEntries())
        );
      } else {
        const path =
          livePath ??
          (!inMemory &&
            sdk.SessionManager.findById(
              create.cwd ?? cwd,
              runtimeSessionId,
              options.sessionDir
            ));
        if (!path) {
          throw httpError(404, `unknown runtime session: ${runtimeSessionId}`);
        }
        manager = sdk.SessionManager.open(path, options.sessionDir);
      }
      if (fork?.mode === "branch_in_place") {
        const branched = await open(create, manager);
        if (fork.atEntryId) {
          await branched.navigateTo?.(fork.atEntryId);
        }
        return branched;
      }

      const leaf =
        fork?.atEntryId ?? (parent?.sessionManager ?? manager).getLeafId();
      if (!leaf) {
        throw new Error("cannot fork empty session");
      }
      manager.createBranchedSession(leaf);
      return open(create, manager);
    },
    auth() {
      return auth;
    },
    async quiesce(): Promise<void> {
      quiesced = true;
    },
    async unquiesce(): Promise<void> {
      if (shutdown) throw new Error("runtime has been disposed");
      quiesced = false;
    },
    dispose() {
      return (shutdown ??= close());
    },
    isQuiesced(): boolean {
      return quiesced;
    },
    registerSessionLiveness(
      sessionId: string,
      isActive: () => boolean
    ): () => void {
      let callbacks = livenessRegistry.get(sessionId);
      if (!callbacks) {
        callbacks = new Set();
        livenessRegistry.set(sessionId, callbacks);
      }
      callbacks.add(isActive);
      return () => {
        const current = livenessRegistry.get(sessionId);
        if (!current) return;
        current.delete(isActive);
        if (current.size === 0) {
          livenessRegistry.delete(sessionId);
        }
      };
    },
    reapInactiveSessions(): number {
      let reaped = 0;
      for (const [sessionId, callbacks] of livenessRegistry.entries()) {
        const anyActive = Array.from(callbacks).some((isActive) => isActive());
        if (anyActive) {
          continue;
        }
        livenessRegistry.delete(sessionId);
        disposeLiveEntry(sessionId);
        reaped += 1;
      }
      return reaped;
    },
  };
}

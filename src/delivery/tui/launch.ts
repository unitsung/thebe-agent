import type { ThebeAgent } from "../../agent/index.ts";
import type { TuiMode } from "./rendering/adapter.ts";
import type { ThebeUserConfig } from "./settings/config.ts";
import {
  startThebeTui,
  type ThebeOAuthConnection,
  type ThebeTuiOptions,
} from "./types.ts";

export type TuiOAuthGateway = {
  issuer?: string;
  resource?: string;
  issuePairingCode: () => { code: string; expiresAt: string };
  listConnections: () => Promise<ThebeOAuthConnection[]>;
  revokeConnection: (id: string) => Promise<boolean>;
};

export type LaunchThebeTuiParams = {
  agent: ThebeAgent;
  sessionId?: string;
  title?: string;
  model?: { providerId: string; modelId: string };
  version?: string;
  tuiMode?: TuiMode;
  workspacePath: string;
  userConfig: ThebeUserConfig;
  oauth?: TuiOAuthGateway;
  disposeSandboxVms?: () => Promise<void>;
  startTui?: (options: ThebeTuiOptions) => unknown;
};

/** Apply persisted TUI settings and launch with uniform CLI and TUI entry options. */
export async function launchThebeTuiSession(
  params: LaunchThebeTuiParams
): Promise<ThebeTuiOptions> {
  const {
    agent,
    sessionId,
    title,
    model,
    version,
    tuiMode,
    workspacePath,
    userConfig,
    oauth,
    disposeSandboxVms,
    startTui = startThebeTui,
  } = params;

  if (sessionId && typeof userConfig.autoCompact === "boolean") {
    await agent.setAutoCompactionEnabled(sessionId, userConfig.autoCompact);
  }
  if (typeof userConfig.autoSummary === "boolean") {
    await agent.setAutoSummaryEnabled(userConfig.autoSummary);
  }
  if (typeof userConfig.autoSummaryDelayMs === "number") {
    await agent.setAutoSummaryDelayMs(userConfig.autoSummaryDelayMs);
  }

  const tuiOptions: ThebeTuiOptions = {
    agent,
    sessionId,
    title,
    model: model ? `${model.providerId}/${model.modelId}` : undefined,
    version,
    tuiMode: tuiMode ?? userConfig.tuiMode ?? "regular",
    theme: userConfig.theme,
    cwd: workspacePath,
    disposeSandboxVms,
    issueOAuthPairingCode: oauth
      ? () => ({
          ...oauth.issuePairingCode(),
          issuer: oauth.issuer,
          resource: oauth.resource,
        })
      : undefined,
    oauthConnectors: oauth
      ? {
          list: () => oauth.listConnections(),
          revoke: (id) => oauth.revokeConnection(id),
        }
      : undefined,
  };

  startTui(tuiOptions);
  return tuiOptions;
}

import type { TuiMode } from "./rendering/adapter.ts";
import type { ThebeAgent } from "../../agent/index.ts";
import type { ThemeName } from "./theme.ts";

// --- app.ts ---

/**
 * TUI delivery Interface. Implementation lives under src/delivery/tui/.
 */
export type { SlashCategory, ThebeSlashCommand } from "./commands/registry.ts";
export {
  SLASH_COMMANDS,
  resolveSlashName,
  THINKING_DESCRIPTIONS,
} from "./commands/registry.ts";
export {
  formatTokens,
  formatCwd,
  formatCwdForFooter,
  formatSessionTree,
  renderStartScreen,
} from "./display/display.ts";
export { copyToClipboard, openBrowser } from "./display/display.ts";
export { attachPromptInput, attachSelectList } from "./overlays/index.ts";
export { parseModelRef, resolveListedProvider } from "./overlays/primitives.ts";
export { attachThebeChat, type ChatHandle } from "./chat/controller.ts";
export { startThebeTui } from "./chat/shell.ts";

// --- types.ts ---

export type ThebeTuiSend = (text: string) => Promise<string>;

export type ThebeOAuthPairingCode = {
  code: string;
  expiresAt: string;
  issuer?: string;
  resource?: string;
};

export type ThebeOAuthConnection = {
  id: string;
  clientId: string;
  clientName: string;
  scopes: string[];
  createdAt: string;
  expiresAt?: string;
  refreshToken: boolean;
};

export type ThebeOAuthConnectorAdmin = {
  list(): Promise<ThebeOAuthConnection[]>;
  revoke(id: string): Promise<boolean>;
};

export type ThebeTuiOptions = {
  agent?: ThebeAgent;
  sessionId?: string;
  title?: string;
  model?: string;
  version?: string;
  /** Simple reply adapter used by unit tests / demos. */
  send?: ThebeTuiSend;
  tuiMode?: TuiMode;
  theme?: ThemeName;
  /** Thebe workspace shown in the TUI and used by direct shell commands. */
  cwd?: string;
  /** Invoked after `/tui` persists a mode so the host can swap the live screen. */
  onTuiModeChange?: (mode: TuiMode) => void | Promise<void>;
  /** Issues a one-time pairing code when the MCP OAuth gateway is enabled. */
  issueOAuthPairingCode?: () =>
    | ThebeOAuthPairingCode
    | Promise<ThebeOAuthPairingCode>;
  /** Lists and revokes authorised MCP OAuth connectors when the gateway is enabled. */
  oauthConnectors?: ThebeOAuthConnectorAdmin;
  /**
   * Stops the OS-sandbox proxies. The host that bootstrapped Core supplies it;
   * delivery never imports the sandbox library (see `architecture.test.ts`).
   */
  disposeSandboxVms?: () => Promise<void>;
  /** Exit handler override used by tests instead of terminating the process. */
  onExit?: (code: number) => void;
};

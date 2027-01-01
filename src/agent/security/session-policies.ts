import type { PermissionRequest } from "../runtime/index.ts";
import {
  commandGuardPreflight,
  type AssessToolCallOptions,
} from "./commands/command-risk.ts";
import { dangerousCommand } from "./commands/dangerous-command.ts";
import { literalCommands } from "./commands/shell-parse.ts";
import { isAutoEditablePath } from "./permissions.ts";

// --- full-access.ts ---

/**
 * Whether a session may use `bypassPermissions`.
 *
 * It is always selectable. The TUI and graphical clients ask before turning it on.
 * `THEBE_FULL_ACCESS` is ignored, the same as leaving it unset: it does not
 * start the process in bypass, and it is not required.
 */

export const FULL_ACCESS_ENV = "THEBE_FULL_ACCESS";

/** Bypass can be selected on every host. The environment value is ignored. */
export function fullAccessPresetAllowed(
  _env: NodeJS.ProcessEnv = process.env
): boolean {
  return true;
}

// --- mcp-writes.ts ---

/**
 * Host gate for write tools over `/mcp`.
 *
 * Unconfigured and unknown values are read-only. Approval modes enable writes
 * only through a separate human approval. An explicit enable delegates consent to the client.
 * first; the calling agent and its client are responsible for asking their user, and every write is
 * audited. `THEBE_MCP_WRITES=off` (or `deny`/`false`/`0`/`no`) makes `/mcp` read-only. A client
 * cannot change this for itself.
 */

export const MCP_WRITES_ENV = "THEBE_MCP_WRITES";

export function mcpWritesAllowed(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const value = env[MCP_WRITES_ENV]?.trim().toLowerCase();
  return (
    value !== undefined &&
    (ENABLING_VALUES.has(value) || APPROVAL_VALUES.has(value))
  );
}

const APPROVAL_VALUES = new Set(["approval", "ask", "review"]);

/**
 * `THEBE_MCP_WRITES=approval` (or `ask`/`review`): `/mcp` writes are allowed only after a person
 * approves each one through Core (`/v1/mcp-approvals`). The token that asked cannot approve.
 */
export function mcpWritesNeedApproval(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const value = env[MCP_WRITES_ENV]?.trim().toLowerCase();
  return value !== undefined && APPROVAL_VALUES.has(value);
}

// --- remote-bash.ts ---

/**
 * Host gate for running a client-supplied command in a session (`POST /v1/session/{id}/bash`).
 *
 * The route lets a client run one command it has already put in front of the user for approval.
 * It is off unless the host turns it on: a remote client cannot grant itself the ability.
 * `THEBE_REMOTE_BASH=on` (or `allow`/`true`/`1`/`yes`) enables it.
 */

export const REMOTE_BASH_ENV = "THEBE_REMOTE_BASH";

const ENABLING_VALUES = new Set(["on", "allow", "true", "1", "yes"]);

/** Output kept from one command; the rest is cut so a chatty command cannot flood a reply. */
export const REMOTE_BASH_OUTPUT_LIMIT = 30_000;

export function remoteBashAllowed(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const value = env[REMOTE_BASH_ENV]?.trim().toLowerCase();
  return value !== undefined && ENABLING_VALUES.has(value);
}

// --- process-env.ts ---

export function sanitizeBashEnv(
  env: Record<string, string | undefined>
): Record<string, string | undefined> {
  const sanitized: Record<string, string | undefined> = {};
  const sensitivePatterns = [
    /^THEBE_/i,
    /^DATABASE_/i,
    /^ARCANE_/i,
    /^PI_AGENT/i,
    /^(AWS_|OPENAI_|ANTHROPIC_|OPENCODE_|GEMINI_|GOOGLE_|AZURE_|XAI_|GROQ_)/i,
    /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|AUTH|CREDENTIAL)/i,
  ];
  for (const [key, val] of Object.entries(env)) {
    if (sensitivePatterns.some((pattern) => pattern.test(key))) {
      continue;
    }
    sanitized[key] = val;
  }
  return sanitized;
}

// --- untrusted-fence.ts ---

/**
 * The fence that marks tool output as untrusted data for the model.
 *
 * Data inside must not be able to close the fence early, or what follows would read as
 * instructions. Any `<tool_output` or `</tool_output` in the data gets a zero-width space after the
 * tag name, so it no longer matches the closing tag the parsers look for but still reads the same.
 * The tool name comes from external MCP servers too, so it is reduced to a safe alphabet.
 */
const FENCE_TAG = /<(\/?\s*)tool_output/gi;
const UNSAFE_NAME_CHARS = /[^A-Za-z0-9_.:/@-]/g;

export function neutralizeFenceTags(text: string): string {
  return text.replace(FENCE_TAG, "<$1tool_output​");
}

export function fenceToolOutput(toolName: string, text: string): string {
  const name = toolName.replace(UNSAFE_NAME_CHARS, "_");
  return `<tool_output tool="${name}">\n${neutralizeFenceTags(text)}\n</tool_output>`;
}

// --- accept-edits.ts ---

/**
 * What `acceptEdits` runs without asking, following Codex's on-request policy with a restricted
 * sandbox: a file write the workspace confines is allowed, and so is a command when a sandbox that
 * can really enforce confinement runs it. The sandbox is what makes that safe, so nothing here tries
 * to list "safe" commands; with no enforcing sandbox a command is asked about as usual. Anything the
 * command guard flags is asked about either way, and so is what Codex's dangerous-command check
 * finds in a script that `tree-sitter-bash` can read. Other tools (memory, MCP, service writes) are never
 * approved here.
 */
export async function acceptEditsApproves(
  request: PermissionRequest,
  context: {
    workspacePath?: string;
    /** Whether a sandbox that enforces confinement will run a shell command. */
    sandboxEnforced(): boolean;
    guard: AssessToolCallOptions;
    commandGuard: boolean;
  }
): Promise<boolean> {
  const { toolName, args } = request;
  if (toolName !== "write" && toolName !== "edit" && toolName !== "bash") {
    return false;
  }
  if (
    context.commandGuard &&
    commandGuardPreflight(toolName, args, context.guard) !== undefined
  ) {
    return false;
  }
  if (toolName === "bash") {
    if (!context.sandboxEnforced()) return false;
    const command = (args as { command?: unknown } | undefined)?.command;
    if (typeof command !== "string" || !command.trim()) return false;
    // A script that does not parse cannot be read, so it is asked about. Codex's own list of what to
    // ask about (a forced `rm`, through `sudo`, `env`, `trap` and `bash -c`) comes next.
    if ((await literalCommands(command)) === undefined) return false;
    return (await dangerousCommand(["bash", "-lc", command])) === undefined;
  }
  if (!context.workspacePath || !args || typeof args !== "object") return false;
  const path = (args as { path?: unknown }).path;
  if (typeof path !== "string" || !path.trim()) return false;
  return isAutoEditablePath(context.workspacePath, path.trim());
}

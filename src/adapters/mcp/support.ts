import {
  McpClient,
  StdioTransport,
  StreamableHttpTransport,
  toLlmContent,
} from "@earendil-works/pi-mcp";
import type { CallToolResult, Tool } from "@earendil-works/pi-mcp";
import type { McpServerConfig } from "./config.ts";
import { openListCredentialsFromEnv } from "../openlist/index.ts";

// --- env.ts ---

const SAFE_KEYS = [
  "HOME",
  "LOGNAME",
  "PATH",
  "SHELL",
  "TERM",
  "USER",
  "LANG",
  "TMPDIR",
] as const;

/**
 * The environment a stdio MCP server starts with: a few basics plus its own `env`. Core's process
 * environment holds provider keys and service tokens, so it is never inherited.
 */
export function mcpServerEnv(
  extra?: Record<string, string>
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of SAFE_KEYS) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return { ...env, ...extra };
}

// --- connection.ts ---

/**
 * A lazy connection through Pi's MCP client, for the product inventory outside any session.
 * Model calls never use it: the runtime connects its own servers.
 */
export class McpConnection {
  private readonly client: McpClient;
  private opening?: Promise<void>;
  private closed = false;

  constructor(
    private readonly config: McpServerConfig,
    private readonly timeoutMs: number,
    private readonly cwd?: string
  ) {
    this.client = new McpClient({
      name: "thebe-core",
      version: "0.1.0",
      requestTimeoutMs: timeoutMs,
    });
  }

  private connect(): Promise<void> {
    if (this.closed) throw new Error("MCP client closed");
    this.opening ??= (async () => {
      const transport = this.config.command
        ? new StdioTransport({
            command: this.config.command,
            args: this.config.args,
            env: mcpServerEnv(this.config.env),
            inheritEnv: false,
            cwd: this.cwd,
          })
        : this.config.url
          ? new StreamableHttpTransport({
              url: this.config.url,
              headers: this.config.headers,
            })
          : undefined;
      if (!transport) throw new Error("MCP server has neither command nor url");
      await this.client.connect(transport);
      if (this.closed) await this.client.close();
    })().catch((error) => {
      this.opening = undefined;
      throw error;
    });
    return this.opening;
  }

  async listTools(): Promise<Tool[]> {
    await this.connect();
    return this.client.listTools();
  }

  async callToolResult(
    name: string,
    args: unknown,
    signal?: AbortSignal
  ): Promise<CallToolResult> {
    await this.connect();
    // Never automatically replay a call: it may already have changed state.
    return this.client.callTool(
      name,
      args && typeof args === "object" && !Array.isArray(args)
        ? (args as Record<string, unknown>)
        : {},
      { signal }
    );
  }

  close(): void {
    this.closed = true;
    void this.client.close().catch(() => {});
  }
}

export { toLlmContent };

// --- presets.ts ---

export const OPENLIST_MCP_SERVER_NAME = "openlist";
export const OPENLIST_MCP_DESCRIPTION =
  "OpenList file manager (official MCP server): list, inspect and link files.";
/** The tools OpenList's built-in MCP server documents as its whole surface; all three only read. */
export const OPENLIST_MCP_READ_TOOLS = [
  "openlist.fs.list",
  "openlist.fs.get",
  "openlist.fs.link",
] as const;

const ENABLING_VALUES = new Set(["on", "true", "1", "yes", "enabled"]);

/**
 * OpenList's built-in MCP server is opt-in (`THEBE_OPENLIST_MCP=on`) because it duplicates part of
 * the native OpenList adapters. It also requires the server-side `"mcp": {"enable": true}` and a
 * user token: the token goes in `Authorization` verbatim, without a Bearer prefix.
 */
export function openListMcpEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  const value = env.THEBE_OPENLIST_MCP?.trim().toLowerCase();
  return value !== undefined && ENABLING_VALUES.has(value);
}

/** `https://openlist.example.com` becomes its official MCP endpoint at `/mcp`. */
export function openListMcpEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  return /\/mcp$/i.test(trimmed) ? trimmed : `${trimmed}/mcp`;
}

export function openListMcpServerConfig(
  env: Record<string, string | undefined> = process.env
): McpServerConfig | undefined {
  if (!openListMcpEnabled(env)) return undefined;
  const credentials = openListCredentialsFromEnv(env);
  if (!credentials) return undefined;
  return {
    name: OPENLIST_MCP_SERVER_NAME,
    url: openListMcpEndpoint(credentials.baseUrl),
    headers: { Authorization: credentials.token },
    description: OPENLIST_MCP_DESCRIPTION,
    exposure: "deferred",
    service: "openlist",
    category: "files",
    readTools: [...OPENLIST_MCP_READ_TOOLS],
    disabled: false,
  };
}

/** Servers Core knows without a configuration-file entry. A file entry of the same name wins. */
export function presetMcpServers(
  env: Record<string, string | undefined> = process.env
): McpServerConfig[] {
  const openList = openListMcpServerConfig(env);
  return openList ? [openList] : [];
}

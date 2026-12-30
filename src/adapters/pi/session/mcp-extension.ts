import { randomUUID } from "node:crypto";
import type {
  PermissionRequest,
  RuntimeMcpOptions,
  RuntimeMcpServer,
} from "../../../agent/runtime/interface.ts";
import {
  REDACTED,
  redactStructured,
  redactToolOutput,
  summarizeArgs,
} from "../../../agent/security/redaction.ts";
import {
  createMcpToolName,
  STATELESS_PROTOCOL_VERSION,
  StdioTransport,
} from "@earendil-works/pi-mcp";
import { mcpServerEnv } from "../../../agent/extensions/mcp-env.ts";
import { fenceToolOutput } from "../../../agent/security/session-policies.ts";
import type { PiSdk } from "../sdk/load-pi.ts";

type ResultBlock = { type: string; text?: string };

type GuardPi = {
  on(event: string, handler: (event: any) => unknown): void;
};

type PermissionPort = {
  preflight(request: PermissionRequest): Promise<"allow" | "deny" | "ask">;
  request(request: PermissionRequest): Promise<"allow" | "deny">;
};

/** Pi's MCP config shape for the servers Core hands to the runtime. */
export function toPiMcpConfig(servers: readonly RuntimeMcpServer[]) {
  return {
    servers: servers.map((server) => ({
      name: server.name,
      source: "thebe://mcp",
      scope: "extension" as const,
      config: {
        ...(server.command
          ? {
              type: "stdio" as const,
              command: server.command,
              args: server.args,
              env: server.env,
            }
          : {
              type: "http" as const,
              url: server.url ?? "",
              headers: server.headers,
            }),
        enabled: server.enabled,
        ...(server.disabledTools?.length && {
          // Pi treats '*' as a pattern. Keep literal wildcard names in the call guard only.
          toolExposure: Object.fromEntries(
            server.disabledTools
              .filter((tool) => !tool.includes("*"))
              .map((tool) => [tool, "hidden" as const])
          ),
        }),
        ...(server.description ? { description: server.description } : {}),
        ...(server.exposure ? { exposure: server.exposure } : {}),
        ...((server.protocol === STATELESS_PROTOCOL_VERSION ||
          server.protocol === "auto") &&
          ({ protocol: server.protocol } as const)),
      },
    })),
    errors: [] as string[],
  };
}

function redactBlocks(
  blocks: ResultBlock[],
  wrap?: string
): { blocks: ResultBlock[]; redacted: boolean } {
  let redacted = false;
  const next = blocks.map((block) => {
    if (block.type !== "text" || typeof block.text !== "string") return block;
    const text = redactToolOutput(block.text);
    if (text.includes(REDACTED)) redacted = true;
    return { ...block, text: wrap ? fenceToolOutput(wrap, text) : text };
  });
  return { blocks: next, redacted };
}

/**
 * Guards for the runtime's own MCP client: policy, approval, audit and redaction ride on Pi's
 * `tool_call` and `tool_result` hooks, which also see calls made from a codemode script.
 */
export function createToolGuardExtension(
  sdk: PiSdk,
  mcp: RuntimeMcpOptions | undefined,
  permission?: PermissionPort
) {
  const started = new Map<string, number>();
  // Pi sanitizes names and may append a hash for collisions or long names.
  // Match both aliases so neither a trusted read nor a codemode call can bypass a deny.
  const disabled = (servers: RuntimeMcpServer[], toolName: string) =>
    servers.some(
      (server) =>
        (!server.enabled &&
          toolName.startsWith(`${sdk.mcpNamespace(server.name)}__`)) ||
        server.disabledTools?.some(
          (tool) =>
            createMcpToolName(server.name, tool) === toolName ||
            createMcpToolName(server.name, tool, () => true) === toolName
        )
    );

  return (pi: GuardPi): void => {
    if (mcp) {
      pi.on("tool_execution_end", ({ toolCallId }) => {
        started.delete(toolCallId);
      });
      pi.on("agent_settled", () => started.clear());
    }
    pi.on(
      "tool_call",
      async (event: {
        toolName: string;
        toolCallId?: string;
        parentToolCallId?: string;
        input?: unknown;
      }) => {
        if (!mcp || !sdk.isMcpToolName(event.toolName)) return undefined;
        const toolCallId = event.toolCallId ?? randomUUID();
        const call = {
          toolName: event.toolName,
          toolCallId,
          parentToolCallId: event.parentToolCallId,
          input: event.input,
        };
        const blocked = await mcp.beforeCall(call);
        if (blocked)
          return { block: true, reason: redactToolOutput(blocked.block) };
        const servers = mcp.servers();
        const denied = { block: true, reason: "MCP tool disabled" };
        if (disabled(servers, event.toolName)) return denied;
        started.set(toolCallId, Date.now());
        const server = servers.find((entry) =>
          event.toolName.startsWith(`${sdk.mcpNamespace(entry.name)}__`)
        );
        if (!server) return undefined; // MCP resource tools only read.
        // A provider's own read-only claim is not the operator's confirmation: only a tool the
        // operator named read (or a server configured read) runs without asking.
        const prefix = `${sdk.mcpNamespace(server.name)}__`;
        const originalName = event.toolName.startsWith(prefix)
          ? event.toolName.slice(prefix.length)
          : event.toolName;
        const operatorRead = server.readTools?.includes(originalName) === true;
        const needsApproval = server.permission
          ? server.permission !== "read"
          : !operatorRead;
        if (!needsApproval || !permission) return undefined;

        const request: PermissionRequest = {
          permissionId: randomUUID(),
          toolName: event.toolName,
          toolCallId,
          parentToolCallId: event.parentToolCallId,
          args: event.input,
          argsSummary: summarizeArgs(event.input),
          risk: "high",
        };
        const preflight = await permission.preflight(request);
        if (preflight === "deny")
          return { block: true, reason: "denied by policy" };
        if (
          preflight === "ask" &&
          (await permission.request(request)) !== "allow"
        )
          return { block: true, reason: "denied by user" };
        return disabled(mcp.servers(), event.toolName) ? denied : undefined;
      }
    );

    pi.on(
      "tool_result",
      async (event: {
        toolName: string;
        toolCallId: string;
        parentToolCallId?: string;
        content: ResultBlock[];
        isError: boolean;
        input?: unknown;
        structuredContent?: unknown;
        details?: unknown;
      }) => {
        const isMcp = mcp && sdk.isMcpToolName(event.toolName);
        const isShell = event.toolName === "bash";
        if (!isMcp && !isShell && event.toolName !== "codemode")
          return undefined;
        // A direct call is fenced as untrusted data. A nested call hands raw data to a script, whose own
        // result is fenced when the script finishes.
        const direct = event.parentToolCallId === undefined;
        const { blocks, redacted } = redactBlocks(
          event.content,
          direct && !isShell ? event.toolName : undefined
        );
        const structured = redactStructured(event.structuredContent);
        const details = redactStructured(event.details);
        if (isMcp) {
          const startedAt = started.get(event.toolCallId);
          started.delete(event.toolCallId);
          const text = blocks.map((block) => block.text ?? "").join("\n");
          await mcp.afterCall(
            {
              toolName: event.toolName,
              toolCallId: event.toolCallId,
              parentToolCallId: event.parentToolCallId,
              input: event.input,
            },
            {
              bytes: Buffer.byteLength(text),
              isError: event.isError,
              redacted:
                redacted ||
                JSON.stringify([structured, details]).includes(REDACTED),
              durationMs: startedAt ? Date.now() - startedAt : 0,
            }
          );
        }
        return {
          content: blocks,
          ...(details === undefined ? {} : { details }),
          ...(structured === undefined
            ? {}
            : { structuredContent: structured }),
        };
      }
    );
  };
}

/**
 * Pi starts stdio servers with Core's whole environment. Core's holds credentials, so stdio servers
 * get a minimal one here; HTTP servers keep Pi's own transport.
 */
export function createMcpTransportFactory(sdk: PiSdk) {
  return ((
    entry: { config: Record<string, any>; name: string },
    cwd: string,
    authProvider: unknown
  ) => {
    const config = entry.config;
    if (!("command" in config))
      return sdk.createDefaultMcpTransport(
        entry as never,
        cwd,
        authProvider as never
      );
    return new StdioTransport({
      command: config.command,
      args: config.args,
      cwd,
      env: mcpServerEnv(config.env),
      inheritEnv: false,
      stderr: "pipe",
    });
  }) as never;
}

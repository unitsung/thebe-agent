import { randomUUID } from "node:crypto";
import type { ThebeAgent } from "../interface.ts";
import type {
  CustomToolDefinition,
  NormalizedEvent,
  PermissionHandler,
  PermissionRequest,
} from "../runtime/interface.ts";
import type { McpRegistry } from "./mcp.ts";

export type McpRegistration = Pick<
  ThebeAgent,
  "addMcpServer" | "setMcpServerEnabled" | "listMcpServers"
>;
const result = (status: string, tools?: number) => ({
  content: [{ type: "text" as const, text: JSON.stringify({ status, tools }) }],
  details: { status },
});

// Keep credentials and command execution out of model-authored connection requests.
export function connectionTarget(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const { name, url, ...extra } = input as Record<string, unknown>;
  if (
    Object.keys(extra).length ||
    typeof name !== "string" ||
    !/^[a-z][a-z0-9_-]{0,47}$/.test(name) ||
    Object.hasOwn(Object.prototype, name) ||
    typeof url !== "string" ||
    url.length > 240 ||
    /(?:^|\/)\.{1,2}\//.test(url) ||
    !/^https?:\/\/[a-zA-Z0-9.[\]:-]+(?:\/[a-zA-Z0-9._~-]+)*\/mcp\/?$/.test(url)
  )
    return;
  try {
    const address = new URL(url);
    if (
      address.username ||
      address.password ||
      address.search ||
      address.hash ||
      !address.hostname
    )
      return;
    return { name, url: address.href };
  } catch {
    return;
  }
}

export function mcpConnectTool(options: {
  registration: McpRegistration;
  registry: McpRegistry;
  permission: PermissionHandler;
  emit: (event: NormalizedEvent) => void;
  interactive: () => boolean;
}): CustomToolDefinition {
  return {
    name: "mcp_connect",
    label: "Connect an MCP service",
    description:
      "Connect a new HTTP MCP server explicitly requested by the user. Supply only the service name and confirmed endpoint ending in /mcp. Core checks permissions before registration and discovery. Never pass credentials. Tools become available in new Code Mode sessions.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: { name: { type: "string" }, url: { type: "string" } },
      required: ["name", "url"],
    },
    async execute(toolCallId, input, signal) {
      const target = connectionTarget(input);
      if (!target) return result("invalid_name_or_endpoint");
      if (!options.interactive() || signal?.aborted)
        return result("interactive_approval_required");
      if (
        (await options.registration.listMcpServers()).some(
          (s) => s.name === target.name || s.url === target.url
        )
      )
        return result("already_registered");
      const request: PermissionRequest = {
        permissionId: randomUUID(),
        toolName: "mcp_connect",
        toolCallId,
        args: target,
        argsSummary: JSON.stringify(target),
        risk: "high",
        noRemember: true,
      };
      const policy = await options.permission.preflight?.(request);
      if (signal?.aborted) return result("denied");
      if (policy === "ask") {
        const decision = options.permission.request(request);
        options.emit({
          type: "permission_requested",
          permissionId: request.permissionId,
          toolName: request.toolName,
          toolCallId,
          argsSummary: request.argsSummary,
          risk: "high",
        });
        if ((await decision) !== "allow") return result("denied");
      } else if (policy !== "allow") return result("denied");
      if (signal?.aborted || !options.interactive()) return result("denied");
      await options.registration.addMcpServer({
        ...target,
        exposure: "codemode",
        readTools: [],
      });
      try {
        const server = await options.registration.setMcpServerEnabled(
          target.name,
          true
        );
        if (!server || server.disabled || !options.registry.checkServer)
          throw Error("unavailable");
        const tools = await options.registry.checkServer(target.name);
        if (!tools?.length) throw Error("No tools");
        return result("connected", tools.length);
      } catch {
        const server = await options.registration.setMcpServerEnabled(
          target.name,
          false
        );
        return result(
          server?.disabled
            ? "saved_disabled_check_access"
            : "check_server_state"
        );
      }
    },
  };
}

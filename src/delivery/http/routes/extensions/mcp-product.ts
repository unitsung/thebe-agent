import { EXTERNAL_CAPABILITY_SOURCE } from "../../../../agent/extensions/mcp.ts";
import {
  toProductCapability,
  toProductMcpServer,
} from "../../../../agent/extensions/product.ts";
import {
  agentUnavailable,
  quiescedWrite,
  type ThebeHttpContext,
} from "../../context.ts";
import { json, readJson } from "../../http-helpers.ts";
import {
  agentError,
  decodeSegment,
  invalidBody,
  notFound,
} from "../../protocol/parsing.ts";
import { PRODUCT_HTTP_PATH, PRODUCT_HTTP_SEGMENT } from "../../http-helpers.ts";

export async function handleMcpProductRoutes(
  context: ThebeHttpContext
): Promise<Response | undefined> {
  if (!context.path.startsWith(PRODUCT_HTTP_PATH.mcpExtensions)) {
    return undefined;
  }
  if (!context.agent) return agentUnavailable();
  const { request, parts, agent } = context;
  try {
    if (
      request.method === "POST" &&
      parts.length === 4 &&
      parts[3] === PRODUCT_HTTP_SEGMENT.servers
    ) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const body = await readJson(request);
      if (
        typeof body.name !== "string" ||
        (body.url !== undefined && typeof body.url !== "string") ||
        (body.command !== undefined && typeof body.command !== "string") ||
        (body.readTools !== undefined &&
          (!Array.isArray(body.readTools) ||
            body.readTools.some((tool) => typeof tool !== "string")))
      ) {
        return invalidBody(
          "name, url, command and readTools must match their types"
        );
      }
      const input = {
        name: body.name,
        url: body.url as string | undefined,
        command: body.command as string | undefined,
        args: body.args as string[] | undefined,
        env: body.env as Record<string, string> | undefined,
        headers: body.headers as Record<string, string> | undefined,
        description: body.description as string | undefined,
        exposure: body.exposure as
          | "codemode"
          | "deferred"
          | "direct"
          | "hidden"
          | undefined,
        readTools: body.readTools as string[] | undefined,
      };
      try {
        return json(toProductMcpServer(await agent.addMcpServer(input)), 201);
      } catch (error) {
        return invalidBody(
          error instanceof Error ? error.message : "MCP registration failed"
        );
      }
    }
    if (
      request.method === "GET" &&
      parts.length === 4 &&
      parts[3] === PRODUCT_HTTP_SEGMENT.servers
    ) {
      const servers = (await agent.listMcpServers()).map(toProductMcpServer);
      return json({ servers });
    }
    if (
      request.method === "GET" &&
      parts.length === 4 &&
      parts[3] === PRODUCT_HTTP_SEGMENT.tools
    ) {
      const tools = (await agent.listMcpTools())
        .filter((tool) => tool.source === EXTERNAL_CAPABILITY_SOURCE)
        .map(toProductCapability);
      return json({ tools });
    }
    if (
      request.method === "PATCH" &&
      parts.length === 5 &&
      parts[3] === PRODUCT_HTTP_SEGMENT.servers
    ) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const decodedName = decodeSegment(parts[4], "MCP server name");
      if (!decodedName.ok) return decodedName.response;
      const name = decodedName.value;
      if (!name) return undefined;
      const body = await readJson(request);
      if ("tool" in body || "toolEnabled" in body) {
        if (
          Object.keys(body).length !== 2 ||
          typeof body.tool !== "string" ||
          !body.tool.trim() ||
          body.tool.length > 256 ||
          /[\p{Cc}\p{Cs}]/u.test(body.tool) ||
          typeof body.toolEnabled !== "boolean"
        )
          return invalidBody(
            "Provide an original tool name and boolean toolEnabled only"
          );
        const server = await agent.setMcpToolEnabled(
          name,
          body.tool,
          body.toolEnabled
        );
        if (!server) return notFound("MCP server not found");
        return json(toProductMcpServer(server));
      }
      if (Object.keys(body).length !== 1 || typeof body.enabled !== "boolean") {
        return invalidBody("enabled must be a boolean");
      }
      const server = await agent.setMcpServerEnabled(name, body.enabled);
      if (!server) return notFound("MCP server not found");
      return json(toProductMcpServer(server));
    }
    if (
      request.method === "DELETE" &&
      parts.length === 5 &&
      parts[3] === PRODUCT_HTTP_SEGMENT.servers
    ) {
      const blocked = quiescedWrite(context);
      if (blocked) return blocked;
      const decodedName = decodeSegment(parts[4], "MCP server name");
      if (!decodedName.ok) return decodedName.response;
      const name = decodedName.value;
      if (!name) return undefined;
      if (!(await agent.removeMcpServer(name)))
        return notFound("MCP server not found");
      return json({ ok: true });
    }
    return undefined;
  } catch (error) {
    return agentError(error);
  }
}

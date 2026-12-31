import { createInterface } from "node:readline";

export async function serveTools(serverName, tools, run, onError) {
  async function handle(message) {
    switch (message.method) {
      case "initialize":
        return {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: serverName, version: "1" },
        };
      case "ping":
        return {};
      case "tools/list":
        return { tools };
      case "tools/call": {
        const name = message.params?.name;
        const result = await run(name, message.params?.arguments ?? {}).catch(
          (error) => onError(name, error)
        );
        return {
          isError: Boolean(result.error),
          structuredContent: result,
          content: [{ type: "text", text: JSON.stringify(result) }],
        };
      }
      default:
        return undefined;
    }
  }

  for await (const line of createInterface({ input: process.stdin })) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      console.log(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        })
      );
      continue;
    }
    if (message?.id === undefined) continue;
    const result = await handle(message);
    console.log(
      JSON.stringify({
        jsonrpc: "2.0",
        id: message.id,
        ...(result
          ? { result }
          : { error: { code: -32601, message: "Method not found" } }),
      })
    );
  }
}

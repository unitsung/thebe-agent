import { describe, expect, it } from "vitest";
import {
  AgentResponseError,
  connectionError,
  createSseParser,
  sendError,
} from "../../../web/agent-client.js";
import { sanitizeUrl, toMdAst } from "../../../web/chat-demo/markdown/parse.ts";

describe("agent-web client helpers", () => {
  it("parses incremental SSE frames across splits, CRLF, comments, and malformed JSON", () => {
    const events: Array<Record<string, unknown>> = [];
    const parser = createSseParser((event) => events.push(event));

    parser.push(": connected\r\n\r\n");
    parser.push('id: 0\nevent: text_delta\ndata: {"type":"text_');
    parser.push('delta","text":"你"}\n\n');
    parser.push(
      'id: 1\r\nevent: tool_start\r\ndata: {"type":"tool_start","toolName":"bash",\r\ndata: "toolCallId":"call-1"}\r\n\r\n'
    );
    parser.push("id: 2\nevent: broken\ndata: {not-json}\n\n");
    parser.push(
      'id: 3\nevent: tool_end\ndata: {"type":"tool_end","toolName":"bash","toolCallId":"call-1","isError":false,"text":"ok"}'
    );
    parser.flush();

    expect(events).toEqual([
      { type: "text_delta", text: "你" },
      { type: "tool_start", toolName: "bash", toolCallId: "call-1" },
      {
        type: "tool_end",
        toolName: "bash",
        toolCallId: "call-1",
        isError: false,
        text: "ok",
      },
    ]);
  });

  it("maps connectionError and sendError across HTTP statuses and network failures", () => {
    expect(connectionError(new AgentResponseError(401))).toBe(
      "Core token 无效，请检查后重试。"
    );
    expect(connectionError(new AgentResponseError(403))).toBe(
      "此 token 无权访问网页端，请使用 Core 的完整访问 token。"
    );
    expect(connectionError(new AgentResponseError(503))).toBe(
      "Agent 暂时不可用，稍后再试。"
    );

    const longMessage = "x".repeat(300);
    const truncated = new AgentResponseError(400, {
      serverMessage: longMessage,
      code: "invalid_request",
    });
    expect(truncated.serverMessage.length).toBe(240);
    expect(truncated.code).toBe("invalid_request");

    expect(
      connectionError(
        new AgentResponseError(400, { serverMessage: "text is required" })
      )
    ).toBe("Agent 返回错误 400：text is required");
    expect(
      sendError(
        new AgentResponseError(400, { serverMessage: "text is required" })
      )
    ).toBe("Agent 返回错误 400：text is required");
    expect(
      sendError(
        new AgentResponseError(502, { serverMessage: "upstream unavailable" })
      )
    ).toBe("Agent 返回错误 502：upstream unavailable");
    expect(sendError(new AgentResponseError(500))).toBe(
      "无法确认消息是否发出。请先刷新历史，再决定是否重发。"
    );
    expect(sendError(new TypeError("Failed to fetch"))).toBe(
      "无法确认消息是否发出。请先刷新历史，再决定是否重发。"
    );
    expect(connectionError(new TypeError("Failed to fetch"))).toBe(
      "无法连接 Agent，请检查网络后重试。"
    );
    expect(
      connectionError(
        Object.assign(new Error("timeout"), { name: "TimeoutError" })
      )
    ).toBe("连接超时，请重试。");
  });

  it("parses GFM tables, code blocks, inline math, and sanitizes unsafe URLs", () => {
    const md = [
      "| A | B |",
      "| - | - |",
      "| 1 | 2 |",
      "",
      "```ts",
      "const x = 1",
      "```",
      "",
      "Formula $E = mc^2$ and [safe](https://example.com/docs).",
    ].join("\n");

    const ast = toMdAst(md);
    const blockTypes = ast.children.map((node) => node.type);
    expect(blockTypes).toEqual(["table", "code", "paragraph"]);

    const paragraph = ast.children[2];
    expect(paragraph?.type).toBe("paragraph");
    if (paragraph?.type === "paragraph") {
      const inlineTypes = paragraph.children.map((node) => node.type);
      expect(inlineTypes).toContain("inlineMath");
      expect(inlineTypes).toContain("link");
    }

    expect(sanitizeUrl("https://example.com/a?b=1")).toBe(
      "https://example.com/a?b=1"
    );
    expect(sanitizeUrl("example.com/docs")).toBe("https://example.com/docs");
    expect(sanitizeUrl("javascript:alert(1)")).toBeUndefined();
    expect(sanitizeUrl("  JAVASCRIPT:alert(1)")).toBeUndefined();
    expect(
      sanitizeUrl("data:text/html,<script>alert(1)</script>")
    ).toBeUndefined();
    expect(sanitizeUrl("vbscript:msgbox(1)")).toBeUndefined();
  });
});

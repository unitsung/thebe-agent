import { describe, expect, it } from "vitest";
import {
  AgentResponseError,
  connectionError,
  createSseParser,
  normalizeTranscript,
  sendError,
} from "../../../web/lib/agent-client.js";
import { sanitizeUrl, toMdAst } from "../../../web/chat-demo/markdown/parse.ts";
import {
  buildPromptFilePayload,
  resolveSupportedMediaType,
} from "../../../web/chat-demo/chatInput/attachments.ts";
import { splitFollowUps } from "../../../web/chat-demo/messages/followUps.ts";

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
      'id: 3\nevent: tool_end\ndata: {"type":"tool_end","toolName":"bash","toolCallId":"call-1","isError":false,"text":"ok"}\n\n'
    );
    parser.push(
      'id: 4\nevent: thinking_delta\ndata: {"type":"thinking_delta","text":"先检查目录"}\n\n'
    );
    parser.push(
      'id: 5\nevent: tool_update\ndata: {"type":"tool_update","toolName":"bash","toolCallId":"call-2","text":"running..."}\n\n'
    );
    parser.push(
      'id: 6\nevent: permission_requested\ndata: {"type":"permission_requested","permissionId":"perm-1","toolName":"bash","toolCallId":"call-3","argsSummary":"rm -rf tmp","risk":"high"}'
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
      { type: "thinking_delta", text: "先检查目录" },
      {
        type: "tool_update",
        toolName: "bash",
        toolCallId: "call-2",
        text: "running...",
      },
      {
        type: "permission_requested",
        permissionId: "perm-1",
        toolName: "bash",
        toolCallId: "call-3",
        argsSummary: "rm -rf tmp",
        risk: "high",
      },
    ]);
  });

  it("normalizes transcript thinking, tool outputs, error states, truncation, and empty noise", () => {
    const oversizedOutput = "a".repeat(2500);
    const normalized = normalizeTranscript([
      { id: "u1", role: "user", text: "检查仓库" },
      { id: "a0", role: "assistant", text: "   " },
      {
        id: "a1-think",
        role: "assistant",
        text: "",
        thinking: "先列出文件",
      },
      {
        id: "t1",
        role: "tool",
        toolName: "bash",
        toolCallId: "call-1",
        text: oversizedOutput,
        isError: false,
      },
      {
        id: "t2",
        role: "tool",
        toolName: "read",
        toolCallId: "call-2",
        text: "ENOENT",
        isError: true,
      },
      {
        id: "a1",
        role: "assistant",
        text: "检查完成。",
        thinking: "整理结果",
      },
      { id: "u2", role: "user", text: "再运行一次" },
      { id: "a2", role: "assistant", text: "好的，正在执行。" },
      {
        id: "t3",
        role: "tool",
        toolName: "bash",
        toolCallId: "call-3",
        text: "done",
        isError: false,
      },
      { id: "a-empty", role: "assistant", text: "" },
    ]);

    expect(normalized).toHaveLength(4);
    expect(normalized[0]).toEqual({
      id: "u1",
      role: "user",
      text: "检查仓库",
    });

    const firstReply = normalized[1];
    expect(firstReply?.role).toBe("assistant");
    if (firstReply?.role === "assistant") {
      expect(firstReply.id).toBe("a1");
      expect(firstReply.text).toBe("检查完成。");
      expect(firstReply.thinking).toBe("先列出文件\n\n整理结果");
      expect(firstReply.tools).toHaveLength(2);
      expect(firstReply.tools?.[0]).toMatchObject({
        id: "call-1",
        name: "bash",
        status: "done",
      });
      expect(firstReply.tools?.[0]?.output?.length).toBe(2000);
      expect(firstReply.tools?.[0]?.output?.endsWith("…")).toBe(true);
      expect(firstReply.tools?.[1]).toEqual({
        id: "call-2",
        name: "read",
        status: "error",
        output: "ENOENT",
      });
    }

    expect(normalized[2]).toEqual({
      id: "u2",
      role: "user",
      text: "再运行一次",
    });
    expect(normalized[3]).toEqual({
      id: "a2",
      role: "assistant",
      text: "好的，正在执行。",
      tools: [
        {
          id: "call-3",
          name: "bash",
          status: "done",
          output: "done",
        },
      ],
    });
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

  it("extracts thebe:suggest follow-up items cleanly across settled, streaming, and malformed inputs", () => {
    const settled = splitFollowUps(
      [
        "你好呀，我是 Thebe。",
        "",
        "```thebe:suggest",
        '{"items":["帮我看看库里有没有这部片","推荐点适合现在听的歌","帮我找一张照片","多余第四条"]}',
        "```",
      ].join("\n")
    );
    expect(settled).toEqual({
      visible: "你好呀，我是 Thebe。",
      items: [
        "帮我看看库里有没有这部片",
        "推荐点适合现在听的歌",
        "帮我找一张照片",
      ],
    });

    const unclosed = splitFollowUps(
      '正文内容\n\n```thebe:suggest\n{"items":["还没发完',
      { streaming: true }
    );
    expect(unclosed).toEqual({ visible: "正文内容", items: [] });

    const partialMarker = splitFollowUps("正文内容\n```thebe:sug", {
      streaming: true,
    });
    expect(partialMarker).toEqual({ visible: "正文内容", items: [] });

    const normalCodeBlock = splitFollowUps("```js\nconst ok = true;\n```", {
      streaming: false,
    });
    expect(normalCodeBlock).toEqual({
      visible: "```js\nconst ok = true;\n```",
      items: [],
    });

    const malformed = splitFollowUps(
      "回复正文\n\n```thebe:suggest\n{not-json}\n```"
    );
    expect(malformed).toEqual({ visible: "回复正文", items: [] });

    const deduped = splitFollowUps(
      '你好\n```thebe:suggest\n["  Check logs  ","check logs","","' +
        "长".repeat(61) +
        '","继续"]\n```'
    );
    expect(deduped).toEqual({ visible: "你好", items: ["Check logs", "继续"] });
  });

  it("infers supported media types and keeps inline payload safe from >12KB reference degradation", () => {
    expect(resolveSupportedMediaType({ name: "notes.md", type: "" })).toBe(
      "text/markdown"
    );
    expect(resolveSupportedMediaType({ name: "app.ts", type: "" })).toBe(
      "text/plain"
    );
    expect(
      resolveSupportedMediaType({
        name: "config.json",
        type: "application/json; charset=utf-8",
      })
    ).toBe("application/json");
    expect(
      resolveSupportedMediaType({ name: "shot.png", type: "image/png" })
    ).toBe("image/png");
    expect(
      resolveSupportedMediaType({
        name: "report.pdf",
        type: "application/pdf",
      })
    ).toBeNull();

    expect(
      buildPromptFilePayload({
        mediaType: "text/plain",
        base64: "aGVsbG8=",
        decodedBytes: 5,
        filename: "app.log",
      })
    ).toEqual({
      mode: "inline",
      mediaType: "text/plain",
      data: "aGVsbG8=",
      filename: "app.log",
    });

    expect(
      buildPromptFilePayload({
        mediaType: "text/plain",
        base64: "AAAA",
        decodedBytes: 20_000,
        filename: "big.log",
      })
    ).toEqual({
      mode: "inline",
      mediaType: "text/plain",
      data: "AAAA",
    });

    expect(
      buildPromptFilePayload({
        mediaType: "image/png",
        base64: "iVBORw==",
        decodedBytes: 50_000,
        filename: "photo.png",
      })
    ).toEqual({
      mode: "inline",
      mediaType: "image/png",
      data: "iVBORw==",
    });
  });
});

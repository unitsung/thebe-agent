import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AgentResponseError,
  auditQueryString,
  connectionError,
  createAgentClient,
  createSseParser,
  normalizeTranscript,
  sendError,
} from "../../../web/lib/agent-client.ts";
import {
  decisionTitle,
  matchedRuleTexts,
  parsePolicyModel,
  pendingDecisions,
  policyModelChoice,
  type DecisionView,
} from "../../../web/lib/decision-inbox.ts";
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

describe("agent-web Ticket workbench client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads running sessions and toggles background scheduling", async () => {
    const calls: Array<{ path: string; method?: string }> = [];
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      calls.push({ path: String(path), method: init?.method });
      return new Response(JSON.stringify({ sessions: [], ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const client = createAgentClient("test-token");

    await client.getRunningSessions();
    await client.quiesceSystem();
    await client.unquiesceSystem();

    expect(calls).toEqual([
      { path: "/v1/agent/running", method: "GET" },
      { path: "/v1/system/quiesce", method: "POST" },
      { path: "/v1/system/unquiesce", method: "POST" },
    ]);
    client.close();
  });

  it("builds audit queries from only the set filters", () => {
    expect(auditQueryString()).toBe("");
    expect(
      auditQueryString({
        limit: 50,
        result: "denied",
        method: "  /v1/tickets  ",
        identity: "",
        sessionId: "s1",
      })
    ).toBe("?limit=50&sessionId=s1&method=%2Fv1%2Ftickets&result=denied");
  });

  it("reads audit pages and single records from the audit routes", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (path: string) => {
      calls.push(String(path));
      const body = String(path).includes("/v1/audit/")
        ? { id: "a1", method: "/v1/tickets" }
        : { entries: [], nextCursor: "7" };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const client = createAgentClient("test-token");

    expect(await client.listAudit({ limit: 50, result: "ok" })).toEqual({
      entries: [],
      nextCursor: "7",
    });
    expect(await client.getAudit("a1")).toEqual({
      id: "a1",
      method: "/v1/tickets",
    });
    expect(calls).toEqual(["/v1/audit?limit=50&result=ok", "/v1/audit/a1"]);
    client.close();
  });

  function sseResponse(frames: string): Response {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(frames));
        controller.close();
      },
    });
    return new Response(body, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  }

  it("follows the Ticket log and stops when the Ticket completes", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (path: string) => {
      calls.push(String(path));
      return sseResponse(
        [
          'id: 3\nevent: ticket_iteration\ndata: {"type":"ticket_iteration","ticketId":"t1","iteration":2,"maxIterations":5}\n\n',
          'id: 4\nevent: ticket_completed\ndata: {"type":"ticket_completed","ticketId":"t1","status":"succeeded","summary":"done"}\n\n',
        ].join("")
      );
    });
    const client = createAgentClient("test-token");
    const events: Array<Record<string, unknown>> = [];

    await client.streamTicketLog(
      "t1",
      0,
      (event) => events.push(event),
      new AbortController().signal
    );

    expect(calls).toEqual(["/v1/tickets/t1/log?follow=true&after=0"]);
    expect(events.map((event) => event.type)).toEqual([
      "ticket_iteration",
      "ticket_completed",
    ]);
    client.close();
  });

  it("reconnects from the last sequence after a dropped stream", async () => {
    const calls: string[] = [];
    let responses = 0;
    vi.stubGlobal("fetch", async (path: string) => {
      calls.push(String(path));
      responses += 1;
      return responses === 1
        ? sseResponse(
            'id: 7\nevent: ticket_iteration\ndata: {"type":"ticket_iteration","ticketId":"t1"}\n\n'
          )
        : sseResponse(
            'id: 8\nevent: ticket_completed\ndata: {"type":"ticket_completed","ticketId":"t1"}\n\n'
          );
    });
    const client = createAgentClient("test-token");
    const events: Array<Record<string, unknown>> = [];

    await client.streamTicketLog(
      "t1",
      0,
      (event) => events.push(event),
      new AbortController().signal
    );

    expect(calls).toEqual([
      "/v1/tickets/t1/log?follow=true&after=0",
      "/v1/tickets/t1/log?follow=true&after=8",
    ]);
    expect(events.map((event) => event.type)).toEqual([
      "ticket_iteration",
      "ticket_completed",
    ]);
    client.close();
  });

  it("keeps only positive, undismissed Decisions as pending", () => {
    const base = {
      reason: "Container stopped",
      at: "2026-12-05T00:00:00.000Z",
      outcome: "ignore",
    };
    const decisions: DecisionView[] = [
      { ...base, id: "pending", candidate: true },
      { ...base, id: "dismissed", candidate: true, dismissed: true },
      { ...base, id: "not-candidate", candidate: false },
    ];

    expect(pendingDecisions(decisions).map((item) => item.id)).toEqual([
      "pending",
    ]);
  });

  it("prefers a Decision's intent and reads its matched rule text", () => {
    expect(
      decisionTitle({
        id: "d1",
        intent: "Restart the media server",
        reason: "It stopped",
        at: "2026-12-05T00:00:00.000Z",
        outcome: "ignore",
      })
    ).toBe("Restart the media server");
    expect(
      decisionTitle({
        id: "d2",
        reason: "It stopped",
        at: "2026-12-05T00:00:00.000Z",
        outcome: "ignore",
      })
    ).toBe("It stopped");
    expect(
      matchedRuleTexts({
        id: "d3",
        reason: "It stopped",
        at: "2026-12-05T00:00:00.000Z",
        outcome: "ignore",
        matchedRules: [
          { id: "r1", text: "  restart media servers  " },
          { id: "r2", text: "   " },
        ],
      })
    ).toEqual(["restart media servers"]);
  });

  it("round-trips the policy model choice and treats default as Core's model", () => {
    expect(parsePolicyModel("default")).toBeNull();
    expect(parsePolicyModel("")).toBeNull();
    expect(parsePolicyModel("noseparator")).toBeNull();
    expect(parsePolicyModel("deepseek/")).toBeNull();
    expect(parsePolicyModel("deepseek/deepseek-chat")).toEqual({
      providerId: "deepseek",
      modelId: "deepseek-chat",
    });
    expect(
      policyModelChoice({ providerId: "deepseek", modelId: "deepseek-chat" })
    ).toBe("deepseek/deepseek-chat");
    expect(policyModelChoice()).toBe("default");
  });

  it("reads an Artifact by id from the content route", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (path: string) => {
      calls.push(String(path));
      return new Response(
        JSON.stringify({
          artifact: { artifactId: "a1", title: "Goal report" },
          content: "Everything passed.",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });
    const client = createAgentClient("test-token");

    const result = await client.getArtifactContent("a1");

    expect(calls).toEqual(["/v1/artifacts/a1/content"]);
    expect(result).toEqual({
      artifact: { artifactId: "a1", title: "Goal report" },
      content: "Everything passed.",
    });
    client.close();
  });

  it("lists capabilities and diagnoses a container by resource id", async () => {
    const calls: Array<{ path: string; method?: string; body?: string }> = [];
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      calls.push({
        path: String(path),
        method: init?.method,
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      const body = String(path).startsWith("/v1/diagnosis/")
        ? { runId: "d1", status: "completed" }
        : { capabilities: [], runId: "d1" };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const client = createAgentClient("test-token");

    await client.listCapabilities();
    await client.diagnoseContainer("ctr-emby", {
      name: "emby",
      provider: "arcane",
      question: "  Why is it unhealthy?  ",
    });
    await client.diagnoseContainer("ctr-raw");
    await client.getDiagnosis("d1");

    expect(calls).toEqual([
      { path: "/v1/capabilities", method: "GET", body: undefined },
      {
        path: "/v1/diagnosis",
        method: "POST",
        body: JSON.stringify({
          resource: {
            kind: "container",
            id: "ctr-emby",
            name: "emby",
            provider: "arcane",
          },
          question: "Why is it unhealthy?",
        }),
      },
      {
        path: "/v1/diagnosis",
        method: "POST",
        body: JSON.stringify({
          resource: { kind: "container", id: "ctr-raw", provider: "unknown" },
        }),
      },
      { path: "/v1/diagnosis/d1", method: "GET", body: undefined },
    ]);
    client.close();
  });

  it("submits a diagnosis recommendation as an explicitly approved action", async () => {
    const calls: Array<{ path: string; body?: string }> = [];
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      calls.push({
        path: String(path),
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      return new Response(
        JSON.stringify({ action: { status: "completed", id: "r1" } }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });
    const client = createAgentClient("test-token");

    await client.runApprovedAction({
      actionId: "container_restart",
      resource: { kind: "container", id: "ctr-1", provider: "arcane" },
      diagnosisRunId: "d1",
      idempotencyKey: "web-1",
    });

    expect(calls).toEqual([
      {
        path: "/v1/action",
        body: JSON.stringify({
          actionId: "container_restart",
          resource: { kind: "container", id: "ctr-1", provider: "arcane" },
          diagnosisRunId: "d1",
          idempotencyKey: "web-1",
          approval: { approved: true, client: "web" },
        }),
      },
    ]);
    client.close();
  });

  it("calls integrations, security, skill directory, capability invoke, downloads, and personal routes", async () => {
    const calls: Array<{ path: string; method: string; body?: string }> = [];
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      calls.push({
        path: String(path),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const client = createAgentClient("test-token");

    await client.getIntegrationsSettings();
    await client.putIntegrationsSettings({ revision: "r1", services: {} });
    await client.testIntegration("prowlarr");
    await client.getSecuritySettings();
    await client.reapIdleSessions();
    await client.searchSkillDirectory("docker", 10);
    await client.installRemoteSkill({ source: "owner/repo", name: "docker" });
    await client.invokeCapability("containers/list", {
      arguments: { all: true },
      mode: "direct",
    });
    await client.listCapabilityRuns();
    await client.listDownloads({
      filter: "downloading",
      engine: "qbittorrent",
    });
    await client.addDownload({ urls: ["magnet:?xt=urn:btih:1"] });
    await client.pauseDownload("h1");
    await client.resumeDownload("h1");
    await client.removeDownload("h1", true);
    await client.searchResources({ q: "dune", source: "prowlarr" });
    await client.getPersonalStatus();

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "GET /v1/settings/integrations",
      "PUT /v1/settings/integrations",
      "POST /v1/settings/integrations/test",
      "GET /v1/settings/security",
      "POST /v1/system/reap",
      "GET /v1/skills/directory?q=docker&limit=10",
      "POST /v1/skills/directory/install",
      "POST /v1/capabilities/containers/list/invoke",
      "GET /v1/capabilities/runs",
      "GET /v1/downloads?filter=downloading&engine=qbittorrent",
      "POST /v1/downloads",
      "POST /v1/downloads/h1/pause",
      "POST /v1/downloads/h1/resume",
      "DELETE /v1/downloads/h1?deleteFiles=true",
      "GET /v1/resources/search?q=dune&source=prowlarr",
      "GET /v1/personal/status",
    ]);
    client.close();
  });

  it("calls system restart, plugins, files, and session bash routes", async () => {
    const calls: Array<{ path: string; method: string; body?: string }> = [];
    vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
      calls.push({
        path: String(path),
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const client = createAgentClient("test-token");

    await client.restartSystem();
    await client.getPlugins();
    await client.setBuiltinPlugin("nas-codemode", true);
    await client.installCommunityPlugin("npm:@earendil-works/pi-octop", "user");
    await client.removeCommunityPlugin("npm:@earendil-works/pi-octop", "user");
    await client.updateCommunityPlugins();
    await client.listFileBackends();
    await client.listFiles({ backend: "outputs", path: "/" });
    await client.readFileText("/presentations/a.html", "outputs");
    await client.mkdirFiles("/reports", "outputs");
    await client.removeFiles("/reports", ["a.txt"], "outputs", true);
    await client.runSessionBash("s-1", "uptime");

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /v1/system/restart",
      "GET /v1/plugins",
      "PATCH /v1/plugins/builtin/nas-codemode",
      "POST /v1/plugins/install",
      "DELETE /v1/plugins/packages",
      "POST /v1/plugins/update",
      "GET /v1/files/backends",
      "GET /v1/files/list?backend=outputs&path=%2F",
      "GET /v1/files/read?backend=outputs&path=%2Fpresentations%2Fa.html",
      "POST /v1/files/mkdir",
      "DELETE /v1/files",
      "POST /v1/session/s-1/bash",
    ]);
    client.close();
  });
});

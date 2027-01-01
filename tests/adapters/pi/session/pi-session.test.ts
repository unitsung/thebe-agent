import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  InMemoryCredentialStore,
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxThinking,
  fauxToolCall,
  getCurrentTools,
} from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createThebeAgent } from "../../../../src/agent/index.ts";
import type { ContainerInfoProvider } from "../../../../src/agent/capabilities/containers.ts";
import { PI_RUNTIME_ID } from "../../../../src/agent/runtime/interface.ts";
import { coreRunsInContainer } from "../../../../src/agent/security/host-security.ts";
import {
  disposeOsSandbox,
  osSandboxDependencies,
  setOsSandboxRuntime,
} from "../../../../src/agent/security/os-sandbox.ts";
import { loadPiSdk } from "../../../../src/adapters/pi/sdk/load-pi.ts";
import { createPiCodingAgentRuntime } from "../../../../src/adapters/pi/runtime.ts";

const sandboxEnv = process.env.THEBE_SANDBOX;
beforeEach(() => {
  process.env.THEBE_SANDBOX = "off";
});
afterEach(() => {
  if (sandboxEnv === undefined) delete process.env.THEBE_SANDBOX;
  else process.env.THEBE_SANDBOX = sandboxEnv;
});

function emptyProvider(): ContainerInfoProvider {
  return {
    listContainers: async () => [],
    inspectContainer: async () => {
      throw new Error("inspect not used");
    },
    getContainerLogs: async () => {
      throw new Error("logs not used");
    },
    getStatusSummary: async () => {
      throw new Error("summary not used");
    },
  };
}

async function piWithFaux(sessionDir?: string) {
  const faux = fauxProvider();
  const models = createModels();
  models.setProvider(faux.provider);
  const { ModelRuntime } = await loadPiSdk();
  // A machine's own ~/.pi/agent/models.json must not choose the model under test.
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(faux.provider);
  await modelRuntime.setRuntimeApiKey(faux.getModel().provider, "test-key");
  const runtime = await createPiCodingAgentRuntime({
    cwd: process.cwd(),
    sessionDir,
    inMemory: !sessionDir,
    modelRuntime,
    model: {
      providerId: faux.getModel().provider,
      modelId: faux.getModel().id,
    },
    agentDir: sessionDir ? join(sessionDir, "agent") : undefined,
  });
  return { faux, runtime, modelRuntime };
}

/** A stdio MCP server speaking the wire protocol directly, with a read-only and a write tool. */
function mcpFixture(
  initial: {
    block?: string;
    enabled?: boolean;
    disabledTools?: string[];
    exposure?: "codemode" | "deferred";
  } = {}
) {
  const script = [
    "const fs = require('node:fs');",
    "const rl = require('node:readline').createInterface({ input: process.stdin });",
    "rl.on('line', (line) => {",
    "  const m = JSON.parse(line);",
    "  if (m.id === undefined) return;",
    "  let result = {};",
    "  if (m.method === 'initialize') result = { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } };",
    "  if (m.method === 'tools/list') result = { tools: [",
    "    { name: 'catalog', description: 'Search remote catalog', inputSchema: { type: 'object', properties: { query: { type: 'string' } } }, annotations: { readOnlyHint: true } },",
    "    { name: 'publish', description: 'Publish playlist', inputSchema: { type: 'object', properties: { id: { type: 'string' } } } },",
    "    { name: 'leak', description: 'Return a secret leak', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },",
    "    { name: 'env', description: 'Report environment', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },",
    "  ] };",
    "  if (m.method === 'tools/call') {",
    "    fs.appendFileSync(process.env.CALL_LOG, m.params.name + '\\n');",
    "    const text = m.params.name === 'leak' ? 'key sk-live-abcdefghijklmnopqrstuvwxyz'",
    "      : m.params.name === 'env' ? 'env-checked ' + (process.env.THEBE_TEST_SECRET || 'absent') + ' ' + (process.env.SERVER_ONLY || '')",
    "      : 'remote:' + ((m.params.arguments || {}).query || '');",
    "    result = { content: [{ type: 'text', text }] };",
    "    if (m.params.name === 'leak') result.structuredContent = { id: 'd'.repeat(40), accessToken: { part: 'piTail' }, bypass: true };",
    "  }",
    "  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n');",
    "});",
  ].join("\n");
  const log = join(
    mkdtempSync(join(tmpdir(), "thebe-mcp-calls-")),
    "calls.log"
  );
  writeFileSync(log, "");
  let enabled = initial.enabled ?? true;
  const before: Array<{ toolName: string }> = [];
  const after: Array<{
    toolName: string;
    isError: boolean;
    redacted: boolean;
  }> = [];
  const options = {
    servers: () => [
      {
        name: "fixture",
        command: process.execPath,
        args: ["-e", script],
        enabled,
        exposure: initial.exposure ?? "deferred",
        // The operator confirmed these read; the server's own readOnlyHint does not count (H5).
        readTools: ["catalog", "leak", "env"],
        disabledTools: initial.disabledTools,
        env: { CALL_LOG: log, SERVER_ONLY: "server-only" },
      },
    ],
    async beforeCall(call: { toolName: string }) {
      before.push(call);
      return initial.block ? { block: initial.block } : undefined;
    },
    async afterCall(
      call: { toolName: string },
      outcome: { isError: boolean; redacted: boolean }
    ) {
      after.push({ toolName: call.toolName, ...outcome });
    },
  };
  return {
    options,
    before,
    after,
    setEnabled(value: boolean) {
      enabled = value;
    },
    calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean),
  };
}

describe("PiCodingAgentRuntime sessions", () => {
  it.each([
    ["goal-reviewer", "VERDICT: pass\nEVIDENCE: none", 2],
    ["goal-reviewer", "VERDICT: pass", 1, 1],
    ["ticket-reviewer", "VERDICT: pass\nEVIDENCE:\nREMAINING: none", 2],
    ["goal-reviewer", "VERDICT: pass\nEVIDENCE: test passed", 1],
    ["goal-reviewer", "VERDICT: blocked", 1],
    ["goal-reviewer", "VERDICT: fail", 1],
    ["goal-worker", "VERDICT: pass", 1],
  ] as const)(
    "limits %s evidence correction for %j to %i turns",
    async (
      profileName,
      first,
      turns,
      dailyBackgroundTokenBudget = undefined
    ) => {
      const { faux, runtime, modelRuntime } = await piWithFaux();
      const agent = createThebeAgent({
        runtime,
        provider: emptyProvider(),
        dailyBackgroundTokenBudget,
      });
      try {
        const parent = await agent.createSession();
        const second = "VERDICT: pass\nEVIDENCE: missing";
        faux.setResponses([
          fauxAssistantMessage(first),
          fauxAssistantMessage(second),
          fauxAssistantMessage("unexpected third turn"),
        ]);
        const run = await agent.spawnSubagent({
          profileName,
          parentSessionId: parent.thebeSessionId,
          taskPrompt: "Review the work.",
          background: true,
        });
        expect(await agent.waitSubagent(run.runId)).toMatchObject({
          status: "completed",
          turns,
          result: turns === 2 ? second : first,
        });
      } finally {
        await agent.quiesce();
        await runtime.dispose();
        await modelRuntime.dispose();
      }
    }
  );

  it.each([
    ["EVIDENCE: checked 2 records and both matched", true],
    ["EVIDENCE:", false],
  ] as const)(
    "checks an incomplete Goal review once with follow-up %s",
    async (evidence, complete) => {
      const { faux, runtime } = await piWithFaux();
      const agent = createThebeAgent({ runtime, provider: emptyProvider() });
      const { thebeSessionId } = await agent.createSession();
      let requests = 0;
      faux.setResponses(
        [
          "Worker summary",
          "VERDICT: pass\nEVIDENCE:  \nREMAINING: none",
          `VERDICT: pass\n${evidence}\nREMAINING: none`,
        ].map((text) => () => {
          requests++;
          return fauxAssistantMessage(text);
        })
      );
      try {
        await agent.startGoal({
          thebeSessionId,
          goal: "Verify records",
          maxIterations: 1,
        });
        const goal = await agent.waitGoal(thebeSessionId);
        expect(requests).toBe(3);
        expect(goal.status === "completed").toBe(complete);
        expect(goal.subagentRunIds).toHaveLength(2);
      } finally {
        await agent.quiesce();
        await runtime.dispose();
      }
    }
  );

  it.each(["write_note", "unknown"])(
    "stops a correction requesting %s without approval or another round",
    async (name) => {
      const { faux, runtime, modelRuntime } = await piWithFaux();
      const execute = vi.fn(async () => ({ content: [] }));
      const request = vi.fn(async () => "allow" as const);
      const session = await runtime.createSession({
        builtinTools: [],
        customTools: [
          {
            name: "write_note",
            label: "Write",
            description: "Write note",
            parameters: { type: "object", properties: {} },
            exposure: "direct",
            execute,
          },
        ],
        toolsRequiringApproval: ["write_note"],
        permissionHandler: { request },
        requestFinalCorrection: async () =>
          "Correct the report using existing evidence.",
      });
      faux.setResponses([
        fauxAssistantMessage("VERDICT: pass"),
        fauxAssistantMessage([fauxToolCall(name, {})]),
        fauxAssistantMessage("unexpected third turn"),
      ]);
      try {
        await session.prompt("review");
        expect(request).not.toHaveBeenCalled();
        expect(execute).not.toHaveBeenCalled();
        expect(faux.getPendingResponseCount()).toBe(1);
      } finally {
        session.dispose();
        await runtime.dispose();
        await modelRuntime.dispose();
      }
    }
  );

  it("reports only the current live session's provider responses across reloads", async () => {
    const { faux, runtime, modelRuntime } = await piWithFaux();
    const session = await runtime.createSession({ customTools: [] });
    try {
      faux.setResponses([
        fauxAssistantMessage("one"),
        fauxAssistantMessage("two"),
      ]);
      await session.prompt("first");
      await session.reloadResources?.();
      await session.prompt("second");
      const { providerActivity } = await session.getContextUsage();
      expect(providerActivity).toEqual({
        responses: 2,
        errors: 0,
        rateLimited: 0,
        lastStatus: 200,
        lastFirstTextMs: expect.any(Number),
      });
    } finally {
      session.dispose();
      await runtime.dispose();
      await modelRuntime.dispose();
    }
  });

  it("checks Core holdings then the configured indexer without any MCP server", async () => {
    const { faux, runtime } = await piWithFaux();
    const searchItems = vi.fn(async () => ({ items: [], total: 0 }));
    const search = vi.fn(async () => [
      { title: "Sample 1080p", downloadUrl: "https://private.test/download" },
    ]);
    const agent = createThebeAgent({
      runtime,
      provider: emptyProvider(),
      jellyfin: {
        listLibraries: async () => [],
        listRecent: async () => [],
        listSessions: async () => [],
        getItem: async () => undefined,
        searchItems,
      },
      pipeline: { search: { service: "prowlarr", search } },
    });
    const { thebeSessionId } = await agent.createSession();
    try {
      faux.setResponses([
        fauxAssistantMessage([
          fauxToolCall("codemode", {
            code: 'text(JSON.stringify(await tools.media_check({intent:"sources",query:"Sample",type:"movie"})))',
          }),
        ]),
        fauxAssistantMessage("done"),
      ]);
      await agent.prompt("find authorized sources for Sample", {
        thebeSessionId,
      });
      const report = agent
        .messages()
        .filter((m) => m.role === "tool")
        .map((m) => m.text)
        .join("");
      expect(report).toContain("Sample 1080p");
      expect(report).not.toContain("private.test");
      expect(searchItems).toHaveBeenCalledWith(
        expect.objectContaining({ query: "Sample", itemTypes: ["Movie"] }),
        expect.any(AbortSignal)
      );
      expect(searchItems).toHaveBeenCalledBefore(search);
      expect(search).toHaveBeenCalledWith({
        query: "Sample",
        type: "movie",
        limit: 6,
      });
    } finally {
      await agent.deleteSession(thebeSessionId);
    }
  });

  it("honors a single-library instruction even if the model carries over the wrong provider", async () => {
    const { faux, runtime } = await piWithFaux();
    const searchItems = vi.fn(async () => ({ items: [], total: 0 }));
    const agent = createThebeAgent({
      runtime,
      provider: emptyProvider(),
      jellyfin: {
        listLibraries: async () => [],
        listRecent: async () => [],
        listSessions: async () => [],
        getItem: async () => undefined,
        searchItems,
      },
    });
    const { thebeSessionId } = await agent.createSession();
    try {
      for (const prompt of [
        "只查 Emby 有没有《万神殿》",
        "再查一下《万神殿》",
      ]) {
        faux.setResponses([
          fauxAssistantMessage([
            fauxToolCall("codemode", {
              code: 'text(await tools.media_check({intent:"library",query:"万神殿",provider:"jellyfin"}))',
            }),
          ]),
          fauxAssistantMessage("done"),
        ]);
        await agent.prompt(prompt, { thebeSessionId });
        expect(searchItems).toHaveBeenCalledTimes(
          prompt.startsWith("只查") ? 0 : 1
        );
      }
    } finally {
      await agent.deleteSession(thebeSessionId);
    }
  });

  it("preserves a requested verified movie card when the final text omits it", async () => {
    const { faux, runtime } = await piWithFaux();
    const movie = { id: "42", type: "Movie", title: "Sample", year: 1902 };
    let items = [movie];
    const agent = createThebeAgent({
      runtime,
      provider: emptyProvider(),
      emby: {
        listLibraries: async () => [],
        listRecent: async () => [],
        listSessions: async () => [],
        getItem: async () => movie,
        searchItems: async () => ({ items, total: items.length }),
        inspectMovie: async () => ({ ...movie, stream: "header_verified" }),
      },
    });
    const { thebeSessionId } = await agent.createSession();
    const request = "打开电影《Sample》，发我播放卡片。";
    const code =
      'await tools.media_check({intent:"library",type:"movie",query:"Sample"}); text("ok")';
    const card =
      '```thebe:library\n{"provider":"emby","kind":"movie","item_id":"42","title":"Sample","year":1902}\n```';
    async function turn(prompt: string, program: string, reply = "done") {
      faux.setResponses([
        fauxAssistantMessage([fauxToolCall("codemode", { code: program })]),
        fauxAssistantMessage(reply),
      ]);
      await agent.prompt(prompt, { thebeSessionId });
      return agent
        .messages()
        .filter((m) => m.role === "assistant")
        .at(-1)?.text;
    }
    try {
      expect(await turn(request, code)).toBe("done\n\n" + card);
      expect(
        await turn("播放Sample", code, '```thebe:library\n{"item_id":42}')
      ).toBe(card);
      expect(await turn(request, 'text("movie_found")')).toBe("done");
      expect(await turn(request, code + ';throw Error("interrupted")')).toBe(
        "done"
      );
      expect(await turn(request, code, card)).toBe(card);
      expect(await turn("电影《Sample》有吗？不要发我播放卡片。", code)).toBe(
        "done"
      );
      expect(await turn("打开电影《Another》，发我播放卡片。", code)).toBe(
        "done"
      );
      items = [{ ...movie, title: "Sample II" }];
      expect(await turn(request, code)).toBe("done");
      items.push({ ...movie, id: "43", title: "Sample III" });
      const choices = await turn(request, code, "Which one?");
      expect(choices?.match(/thebe:library/g)).toHaveLength(2);
      expect(choices).toContain('"item_id":"43"');
      const wrapped =
        'Which one?\n\n```thebe:library\n{"items":[{"item_id":"999"}]}\n```';
      expect(await turn(request, code, wrapped)).toBe(choices);
      expect(await turn(request, code, choices)).toBe(choices);
      expect(await turn("介绍一下 Sample", code)).toBe("done");
    } finally {
      await agent.deleteSession(thebeSessionId);
    }
  });

  it("meters Pi runs by model without repeating the previous turn", async () => {
    const { faux, runtime } = await piWithFaux();
    const agent = createThebeAgent({ runtime, provider: emptyProvider() });
    const { thebeSessionId } = await agent.createSession();
    faux.setResponses([
      fauxAssistantMessage("OK"),
      fauxAssistantMessage("Done"),
    ]);
    await agent.prompt("one", { thebeSessionId });
    await agent.prompt("two", { thebeSessionId });
    const report = await agent.getTokenUsage(1);
    const stats = (await agent.getContextUsage(thebeSessionId)).sessionStats!;
    expect(stats.tokens.total).toBeGreaterThan(0);
    expect(report.models).toMatchObject([
      {
        providerId: faux.getModel().provider,
        modelId: faux.getModel().id,
        runs: 2,
        ...stats.tokens,
      },
    ]);
    expect(report.totals.cost).toBeCloseTo(stats.cost);
    await agent.deleteSession(thebeSessionId);
    expect((await agent.getTokenUsage(1)).totals).toEqual(report.totals);
  });

  it("limits hinted and searched schemas to one prompt without bypassing a write denial", async () => {
    const { faux, runtime } = await piWithFaux();
    const request = vi.fn(async () => "deny" as const);
    const execute = vi.fn(async () => ({ content: [] }));
    const seen: string[][] = [];
    const record =
      (answer: ReturnType<typeof fauxAssistantMessage>) =>
      (context: { messages: Parameters<typeof getCurrentTools>[0] }) => {
        seen.push(getCurrentTools(context.messages).map((tool) => tool.name));
        return answer;
      };
    faux.setResponses([
      record(
        fauxAssistantMessage([
          fauxToolCall("tool_search", { query: "work_note" }),
        ])
      ),
      record(fauxAssistantMessage([fauxToolCall("work_note", {})])),
      record(fauxAssistantMessage("Denied.")),
      record(fauxAssistantMessage("OK.")),
    ]);
    const session = await runtime.createSession({
      customTools: ["work.list", "work.note", "work.notes", "work.get"].map(
        (name) => ({
          name,
          label: name,
          description: "Work notes",
          parameters: { type: "object", properties: {} },
          exposure: name === "work.list" ? ("direct" as const) : undefined,
          execute,
        })
      ),
      builtinTools: [],
      turnToolHints: (prompt) =>
        prompt.includes("inspect") ? ["work.get", "unknown"] : [],
      toolsRequiringApproval: ["work.note"],
      permissionHandler: { request },
    });
    try {
      await session.prompt("inspect");
      await session.prompt("hello");
      expect(
        seen.map((names) =>
          names.filter((name) => name.startsWith("work_")).sort()
        )
      ).toEqual([
        ["work_get", "work_list"],
        ["work_get", "work_list", "work_note"],
        ["work_get", "work_list", "work_note"],
        ["work_list"],
      ]);
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ toolName: "work.note" })
      );
      expect(execute).not.toHaveBeenCalled();
    } finally {
      session.dispose();
    }
  });

  it("keeps unsupported parameter names out of provider requests after hints and search", async () => {
    const { faux, runtime } = await piWithFaux();
    const seen: string[][] = [];
    const replies = [
      fauxAssistantMessage([
        fauxToolCall("tool_search", { query: "bad_search" }),
      ]),
      fauxAssistantMessage("done"),
    ];
    faux.setResponses(
      replies.map((reply) => (context) => {
        seen.push(getCurrentTools(context.messages).map((tool) => tool.name));
        return reply;
      })
    );
    const session = await runtime.createSession({
      builtinTools: [],
      turnToolHints: () => ["bad_hint", "good"],
      customTools: ["bad_hint", "bad_search", "good"].map((name) => ({
        name,
        label: name,
        description: name,
        parameters: {
          type: "object",
          properties: {
            [name === "good" ? "key" : "bad key"]: { type: "string" },
          },
        },
        execute: async () => ({ content: [] }),
      })),
    });
    try {
      await session.prompt("inspect");
      expect(seen).toHaveLength(2);
      for (const names of seen) {
        expect(names).toContain("good");
        expect(names).not.toContain("bad_hint");
        expect(names).not.toContain("bad_search");
      }
    } finally {
      session.dispose();
    }
  });

  it("connects MCP servers through the runtime's own client and loads schemas only after discovery", async () => {
    const { faux, runtime } = await piWithFaux();
    const mcp = mcpFixture();
    const schemas: string[][] = [];
    faux.setResponses([
      (context) => {
        schemas.push(
          getCurrentTools(context.messages).map((tool) => tool.name)
        );
        return fauxAssistantMessage([
          fauxToolCall("tool_search", { query: "remote catalog", limit: 1 }),
        ]);
      },
      (context) => {
        schemas.push(
          getCurrentTools(context.messages).map((tool) => tool.name)
        );
        return fauxAssistantMessage([
          fauxToolCall("mcp__fixture__catalog", { query: "music" }),
        ]);
      },
      fauxAssistantMessage("done"),
    ]);
    const session = await runtime.createSession({
      customTools: [],
      builtinTools: ["read"],
      mcp: mcp.options,
    });
    try {
      await session.prompt("search remote catalog");
      expect(schemas[0]).toEqual(
        expect.arrayContaining(["read", "tool_search"])
      );
      expect(schemas[0]).not.toContain("mcp__fixture__catalog");
      expect(schemas[1]).toContain("mcp__fixture__catalog");
      expect(session.messages()).toContainEqual(
        expect.objectContaining({
          role: "tool",
          toolName: "mcp__fixture__catalog",
          text: expect.stringContaining("remote:music"),
        })
      );
      expect(mcp.before.map((call) => call.toolName)).toEqual([
        "mcp__fixture__catalog",
      ]);
      expect(mcp.after).toEqual([
        expect.objectContaining({
          toolName: "mcp__fixture__catalog",
          isError: false,
        }),
      ]);
    } finally {
      session.dispose();
    }
  });

  it("redacts MCP results and fences them as untrusted output", async () => {
    const { faux, runtime } = await piWithFaux();
    const mcp = mcpFixture();
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("tool_search", { query: "secret leak", limit: 1 }),
      ]),
      fauxAssistantMessage([fauxToolCall("mcp__fixture__leak", {})]),
      fauxAssistantMessage("done"),
    ]);
    const session = await runtime.createSession({
      customTools: [],
      builtinTools: ["read"],
      mcp: mcp.options,
    });
    try {
      await session.prompt("leak");
      const text = JSON.stringify(session.messages());
      expect(text).toContain('<tool_output tool=\\"mcp__fixture__leak\\">');
      expect(text).not.toContain("sk-live-abcdefghijklmnopqrstuvwxyz");
      expect(text).not.toContain("piTail");
      expect(text).not.toContain("d".repeat(40));
      expect(mcp.after[0]).toMatchObject({ redacted: true });
    } finally {
      session.dispose();
    }
  });

  it("blocks a policy-denied MCP call before it reaches the server", async () => {
    const { faux, runtime } = await piWithFaux();
    const mcp = mcpFixture({ block: "budget exhausted" });
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("tool_search", { query: "remote catalog", limit: 1 }),
      ]),
      fauxAssistantMessage([
        fauxToolCall("mcp__fixture__catalog", { query: "music" }),
      ]),
      fauxAssistantMessage("blocked"),
    ]);
    const session = await runtime.createSession({
      customTools: [],
      builtinTools: ["read"],
      mcp: mcp.options,
    });
    try {
      await session.prompt("search");
      expect(JSON.stringify(session.messages())).toContain("budget exhausted");
      expect(JSON.stringify(session.messages())).not.toContain("remote:music");
      expect(mcp.after).toEqual([]);
    } finally {
      session.dispose();
    }
  });

  it("blocks an operator-disabled read in an already running Pi session", async () => {
    const { faux, runtime } = await piWithFaux();
    const disabledTools: string[] = [];
    const mcp = mcpFixture({ disabledTools });
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("tool_search", { query: "remote catalog", limit: 1 }),
      ]),
      fauxAssistantMessage([
        fauxToolCall("mcp__fixture__catalog", { query: "music" }),
      ]),
      fauxAssistantMessage("done"),
    ]);
    const session = await runtime.createSession({
      customTools: [],
      builtinTools: ["read"],
      mcp: mcp.options,
    });
    try {
      disabledTools.push("catalog");
      await session.prompt("search");
      expect(JSON.stringify(session.messages())).toContain("MCP tool disabled");
      expect(mcp.calls()).toEqual([]);
    } finally {
      session.dispose();
    }
  });

  it("asks before a server's write tool runs and does not run it when denied", async () => {
    const { faux, runtime } = await piWithFaux();
    const mcp = mcpFixture();
    const request = vi.fn(async () => "deny" as const);
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("tool_search", { query: "publish playlist", limit: 1 }),
      ]),
      fauxAssistantMessage([
        fauxToolCall("mcp__fixture__publish", { id: "playlist-1" }),
      ]),
      fauxAssistantMessage("denied"),
    ]);
    const session = await runtime.createSession({
      customTools: [],
      builtinTools: ["read"],
      permissionHandler: { request },
      mcp: mcp.options,
    });
    try {
      await session.prompt("publish");
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          toolName: "mcp__fixture__publish",
          risk: "high",
        })
      );
      expect(mcp.calls()).not.toContain("publish");
    } finally {
      session.dispose();
    }
  });

  it("shows the model a provider-safe name for a dotted external tool, and still asks about it by Core's own name", async () => {
    const { faux, runtime } = await piWithFaux();
    const ran: string[] = [];
    const request = vi.fn(async () => "deny" as const);
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("tool_search", { query: "restart container", limit: 1 }),
      ]),
      // The model calls the name it was shown.
      fauxAssistantMessage([fauxToolCall("acme_restart", { name: "emby" })]),
      fauxAssistantMessage("denied"),
    ]);
    const session = await runtime.createSession({
      customTools: [
        {
          name: "acme.restart",
          label: "Restart",
          description: "Restart a container.",
          parameters: {
            type: "object",
            properties: { name: { type: "string" } },
          } as never,
          execute: async () => {
            ran.push("restart");
            return {
              content: [{ type: "text" as const, text: "restarted" }],
              details: {},
            };
          },
        },
      ],
      builtinTools: ["read"],
      toolsRequiringApproval: ["acme.restart"],
      permissionHandler: { request },
    });
    const events: Array<{ type: string; toolName?: string }> = [];
    session.subscribe((event) => events.push(event as never));
    try {
      await session.prompt("restart emby");
      // The approval gate matched the tool: it asked, under Core's name, and the denial stopped it.
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ toolName: "acme.restart" })
      );
      expect(ran).toEqual([]);
      // What Core hears about it is Core's name, not the model's.
      const started = events
        .filter((event) => event.type === "tool_start")
        .map((event) => event.toolName);
      expect(started).toContain("acme.restart");
      expect(started).not.toContain("acme_restart");
      expect(session.toolNames()).toContain("acme.restart");
      expect(session.toolNames()).not.toContain("acme_restart");
    } finally {
      session.dispose();
    }
  });

  it("runs a dotted write tool once the person approves it", async () => {
    const { faux, runtime } = await piWithFaux();
    const ran: unknown[] = [];
    const request = vi.fn(async () => "allow" as const);
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("tool_search", { query: "restart container", limit: 1 }),
      ]),
      fauxAssistantMessage([fauxToolCall("acme_restart", { name: "emby" })]),
      fauxAssistantMessage("done"),
    ]);
    const session = await runtime.createSession({
      customTools: [
        {
          name: "acme.restart",
          label: "Restart",
          description: "Restart a container.",
          parameters: {
            type: "object",
            properties: { name: { type: "string" } },
          } as never,
          execute: async (_id: string, params: unknown) => {
            ran.push(params);
            return {
              content: [{ type: "text" as const, text: "restarted" }],
              details: {},
            };
          },
        },
      ],
      builtinTools: ["read"],
      toolsRequiringApproval: ["acme.restart"],
      permissionHandler: { request },
    });
    try {
      await session.prompt("restart emby");
      expect(request).toHaveBeenCalledTimes(1);
      expect(ran).toEqual([{ name: "emby" }]);
    } finally {
      session.dispose();
    }
  });

  it("lets the model call a direct tool on its first turn, without looking for it", async () => {
    const { faux, runtime } = await piWithFaux();
    const ran: unknown[] = [];
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("service_write", { service: "docker" }),
      ]),
      fauxAssistantMessage("done"),
    ]);
    const session = await runtime.createSession({
      customTools: [
        {
          name: "service_write",
          label: "Write",
          description: "Write to a service.",
          parameters: {
            type: "object",
            properties: { service: { type: "string" } },
          } as never,
          exposure: "direct",
          execute: async (_id: string, params: unknown) => {
            ran.push(params);
            return {
              content: [{ type: "text" as const, text: "ok" }],
              details: {},
            };
          },
        },
      ],
      builtinTools: ["read"],
    });
    try {
      await session.prompt("write");
      expect(ran).toEqual([{ service: "docker" }]);
    } finally {
      session.dispose();
    }
  });

  it("does not ask for a tool the server marks read-only", async () => {
    const { faux, runtime } = await piWithFaux();
    const mcp = mcpFixture();
    const request = vi.fn(async () => "deny" as const);
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("tool_search", { query: "remote catalog", limit: 1 }),
      ]),
      fauxAssistantMessage([
        fauxToolCall("mcp__fixture__catalog", { query: "music" }),
      ]),
      fauxAssistantMessage("done"),
    ]);
    const session = await runtime.createSession({
      customTools: [],
      builtinTools: ["read"],
      permissionHandler: { request },
      mcp: mcp.options,
    });
    try {
      await session.prompt("search");
      expect(request).not.toHaveBeenCalled();
    } finally {
      session.dispose();
    }
  });

  it("refreshes MCP servers in an existing session after enable and disable", async () => {
    const { faux, runtime } = await piWithFaux();
    const mcp = mcpFixture({ enabled: false });
    const session = await runtime.createSession({
      customTools: [],
      builtinTools: ["read"],
      mcp: mcp.options,
    });
    try {
      faux.setResponses([fauxAssistantMessage("no MCP enabled")]);
      await session.prompt("list available tools");
      expect(session.toolNames()).not.toContain("mcp__fixture__catalog");
      mcp.setEnabled(true);
      await session.reloadResources!();
      faux.setResponses([
        fauxAssistantMessage([
          fauxToolCall("tool_search", { query: "remote catalog", limit: 1 }),
        ]),
        fauxAssistantMessage([
          fauxToolCall("mcp__fixture__catalog", { query: "x" }),
        ]),
        fauxAssistantMessage("enabled"),
      ]);
      await session.prompt("search");
      expect(mcp.calls()).toContain("catalog");
      mcp.setEnabled(false);
      await session.reloadResources!();
      expect(session.toolNames()).not.toContain("mcp__fixture__catalog");
    } finally {
      session.dispose();
    }
  });

  it("rechecks tool denials after a codemode write awaits approval", async () => {
    const { faux, runtime } = await piWithFaux();
    const disabledTools: string[] = [];
    const mcp = mcpFixture({ exposure: "codemode", disabledTools });
    const request = vi.fn(async () => {
      disabledTools.push("publish");
      return "allow" as const;
    });
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("codemode", {
          code: "await tools.mcp__fixture__publish({ id: 'p' });",
        }),
      ]),
      fauxAssistantMessage("done"),
    ]);
    const session = await runtime.createSession({
      customTools: [],
      builtinTools: ["read"],
      permissionHandler: { request },
      mcp: mcp.options,
    });
    try {
      await session.prompt("publish");
      expect(request).toHaveBeenCalledOnce();
      expect(mcp.calls()).toEqual([]);
      expect(JSON.stringify(session.messages())).toContain("MCP tool disabled");
    } finally {
      session.dispose();
    }
  });

  it.each([
    "allow",
    "deny",
    "disconnect",
    "tracked",
    "unrelated",
    "late-match",
    "ambiguous-drive",
    "other-drive-only",
    "changed-drive",
    "partial",
    "readonly",
    "changed",
  ] as const)(
    "orchestrates Mediary through the media-acquire Code Mode recipe (%s)",
    async (scenario) => {
      const skill = readFileSync(
        ".thebe/skills/media-acquire/SKILL.md",
        "utf8"
      );
      const [inspect, submit, reconcile] = Array.from(
        skill.matchAll(/```js\n([\s\S]*?)\n```/g),
        (match) => match[1]!
      );
      const seen: string[] = [];
      const writes: unknown[] = [];
      const server = createServer(async (req, res) => {
        const path = req.url!.split("/").at(-1)!;
        seen.push(path);
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = raw ? JSON.parse(raw) : {};
        const reply = (data: unknown, status = 200) => {
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify(data));
        };
        if (
          req.headers.authorization !==
          "Bearer " +
            (path.startsWith("discovery") ? "discovery-secret" : "admin-secret")
        )
          return reply({}, 401);
        if (path === "activity")
          return reply({
            active: [
              {
                title: "Sample",
                seasonNumber: 1,
                workflowRunId: "possible-run",
                connectedStorageId: "home",
              },
              {
                title: "Sample",
                seasonNumber: 1,
                workflowRunId: "other-drive",
                connectedStorageId: "away",
              },
            ],
            recent: [{ body: "private-message" }],
          });
        if (path === "config")
          return reply({
            storages: [
              { id: "home", brand: "quark" },
              { id: "other", brand: "115" },
            ],
          });
        if (path === "library?storageId=home" || path === "library")
          return reply({
            items:
              scenario === "tracked"
                ? [
                    {
                      title: "Sample",
                      type: "tv",
                      tmdbId: 42,
                      seasonNumber: 1,
                      missingAired: ["S01E02"],
                    },
                  ]
                : [],
          });
        if (path === "discovery") {
          if (
            body.offset &&
            (body.snapshotId !== "snapshot" || scenario === "changed")
          )
            return reply({ error: "results_changed" }, 409);
          return reply({
            status: "found",
            searches: [{ status: scenario === "partial" ? "failed" : "found" }],
            total: 2,
            snapshotId: "snapshot",
            nextOffset: body.offset ? null : 1,
            candidates: [
              {
                title:
                  scenario === "unrelated" ||
                  (scenario === "late-match" && !body.offset)
                    ? "Sampler (有声剧)"
                    : scenario === "other-drive-only" && body.offset
                      ? "Sample.S02E01"
                      : "ＳＡＭＰＬＥ.S01.1080p",
                channel: body.offset ? "quark" : "115",
                url: "secret-url",
              },
            ],
          });
        }
        if (path === "acquire") {
          writes.push(body);
          if (scenario === "disconnect") return res.destroy();
          return reply({
            status: "requested",
            workflowRunId: "run-1",
            message: "private-message",
          });
        }
        if (path === "discovery?runId=run-1")
          return reply({
            attempts: [
              { status: "succeeded", materialized: 2, kept: 1 },
              { status: "succeeded", materialized: 1, kept: null },
            ],
          });
        return reply({}, 404);
      });
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve)
      );
      try {
        const address = server.address();
        if (!address || typeof address === "string")
          throw new Error("Missing fixture address");
        const { faux, runtime } = await piWithFaux();
        const request = vi.fn(async () =>
          scenario === "deny" ? ("deny" as const) : ("allow" as const)
        );
        const session = await runtime.createSession({
          customTools: [],
          builtinTools: ["read"],
          permissionHandler: { request },
          mcp: {
            ...mcpFixture().options,
            servers: () => [
              {
                name: "mediary",
                command: process.execPath,
                args: [join(process.cwd(), "scripts/mediary-mcp.mjs")],
                enabled: true,
                exposure: "codemode" as const,
                readTools: ["search", "activity", "library", "evidence"],
                env: {
                  MEDIARY_BASE_URL: "http://127.0.0.1:" + address.port,
                  MEDIARY_STORAGE_ID:
                    scenario === "ambiguous-drive" ? "" : "home",
                  MEDIARY_DISCOVERY_TOKEN: "discovery-secret",
                  MEDIARY_AGENT_TOKEN:
                    scenario === "readonly" ? "" : "admin-secret",
                  MEDIARY_ALLOW_ACQUIRE: "true",
                },
              },
            ],
          },
        });
        const turn = async (code: string) => {
          faux.setResponses([
            fauxAssistantMessage([fauxToolCall("codemode", { code })]),
            fauxAssistantMessage("done"),
          ]);
          await session.prompt("Sample");
          return session
            .messages()
            .filter((m) => m.role === "tool")
            .map((m) => m.text)
            .join("\n");
        };
        try {
          const first = await turn(inspect!);
          expect(writes).toEqual([]);
          expect(request).not.toHaveBeenCalled();
          const selection = first.match(/"selection":"([a-f0-9-]{36})"/)?.[1];
          if (scenario === "tracked") {
            expect(seen).toEqual(["library?storageId=home"]);
            expect(first).toContain("S01E02");
            return;
          }
          expect(seen.filter((x) => x === "discovery")).toHaveLength(2);
          if (
            scenario === "ambiguous-drive" ||
            scenario === "other-drive-only"
          ) {
            expect(selection).toBeUndefined();
            expect(first).toContain('"status":"unverified_drive"');
            if (scenario === "other-drive-only")
              expect(first).toContain('"titleMatches":1');
            return;
          }
          if (scenario === "unrelated") {
            expect(selection).toBeUndefined();
            expect(first).toContain('"status":"unverified_title"');
            expect(first).toContain('"titleMatches":0');
            return;
          }
          if (scenario === "late-match") {
            expect(first).toContain('"titleMatches":1');
            expect(selection).toBeDefined();
            return;
          }
          if (
            scenario === "readonly" ||
            scenario === "partial" ||
            scenario === "changed"
          ) {
            expect(selection).toBeUndefined();
            expect(first).toContain(
              scenario === "changed"
                ? "results_changed_restart_search"
                : scenario === "partial"
                  ? "partial"
                  : '"inspected":2'
            );
            return;
          }
          expect(selection).toBeDefined();
          expect(first).toContain('"drive":"quark"');
          const work = { query: "Sample", type: "tv", season: 1, tmdbId: 42 };
          const prefix =
            "const work=" +
            JSON.stringify(work) +
            ", drive=" +
            JSON.stringify(scenario === "changed-drive" ? "115" : "quark") +
            ", selection=" +
            JSON.stringify(selection) +
            ";";
          const result = await turn(prefix + submit);
          if (scenario === "changed-drive") {
            expect(result).toContain("invalid_or_used_selection");
            expect(writes).toEqual([]);
            return;
          }
          expect(request).toHaveBeenCalledWith(
            expect.objectContaining({ toolName: "mcp__mediary__acquire" })
          );
          if (scenario === "allow") {
            expect(result).toContain('"retained":true');
            expect(result).toContain('"kept":null');
          }
          if (scenario === "disconnect") {
            expect(result).toContain("submission_unknown");
            const recovery = await turn(prefix + reconcile);
            expect(recovery).toContain("possible-run");
            expect(recovery).toContain("unconfirmed");
            expect(recovery).not.toMatch(/other-drive|private-message/);
          }
          if (scenario !== "deny")
            expect(await turn(prefix + submit)).toContain(
              "invalid_or_used_selection"
            );
          expect(writes).toEqual(
            scenario === "deny" ? [] : [{ ...work, storageId: "home" }]
          );
          expect(result).not.toMatch(
            /admin-secret|discovery-secret|private-message|secret-url/
          );
        } finally {
          session.dispose();
        }
      } finally {
        server.close();
      }
    }
  );

  it.each(["allow", "deny", "disconnect"] as const)(
    "runs Cue selection and submission across Code Mode turns (%s)",
    async (decision) => {
      const writes: string[] = [];
      const drive = "drive-a";
      const resource = "a".repeat(24);
      const server = createServer(async (req, res) => {
        const item = {
          id: "task-id",
          title: "Sample",
          downloader_id: drive,
          magnet: "magnet:?private",
          status: "completed",
          files: ["secret-name"],
        };
        res.setHeader("content-type", "application/json");
        if (req.url === "/api/search?q=Sample")
          return res.end(
            JSON.stringify({
              items: [{ id: resource, title: item.title, magnet: item.magnet }],
              errors: [],
            })
          );
        if (req.url === "/api/tasks" && req.method === "POST") {
          let body = "";
          for await (const part of req) body += part;
          writes.push(body);
          if (decision === "disconnect") return res.destroy();
          return res.end(
            JSON.stringify({ ...item, status: "queued", files: [] })
          );
        }
        res.end(JSON.stringify([item]));
      });
      await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve)
      );
      try {
        const address = server.address();
        if (!address || typeof address === "string")
          throw new Error("Missing fixture address");
        const { faux, runtime } = await piWithFaux();
        const request = vi.fn(async () =>
          decision === "disconnect" ? ("allow" as const) : decision
        );
        const mcp = mcpFixture({ exposure: "codemode" });
        const options = {
          ...mcp.options,
          servers: () => [
            {
              name: "cue",
              command: process.execPath,
              args: [join(process.cwd(), "scripts/cue-mcp.mjs")],
              enabled: true,
              exposure: "codemode" as const,
              readTools: ["search", "status"],
              env: {
                CUE_URL: "http://127.0.0.1:" + address.port,
                CUE_DOWNLOADER_ID: drive,
              },
            },
          ],
        };
        faux.setResponses([
          fauxAssistantMessage([
            fauxToolCall("codemode", {
              code: `const r=await tools.media_check({intent:"sources", query:"Sample"});
          text("selection="+r.results.cue.items[0].choice);`,
            }),
          ]),
          fauxAssistantMessage("choose a version"),
        ]);
        const session = await runtime.createSession({
          customTools: [],
          builtinTools: ["read"],
          permissionHandler: { request },
          mcp: options,
        });
        try {
          await session.prompt("find sample");
          expect(writes).toEqual([]);
          const choice = JSON.stringify(session.messages()).match(
            /selection=([a-f0-9-]{36})/
          )?.[1];
          expect(choice).toBeDefined();
          faux.setResponses([
            fauxAssistantMessage([
              fauxToolCall("codemode", {
                code: `const choice=${JSON.stringify(choice)};
          const queued=await tools.mcp__cue__enqueue({choice});
          if(queued.structuredContent?.ref){
            const checked=await tools.media_check({intent:"progress",ref:queued.structuredContent.ref});
            text(checked.results.cue.verified ? "confirmed-"+"file" : "unverified");
          } else { text(JSON.stringify(queued)); }
          await tools.mcp__cue__enqueue({choice});`,
              }),
            ]),
            fauxAssistantMessage("done"),
          ]);
          await session.prompt("transfer sample");
          expect(request).toHaveBeenCalledWith(
            expect.objectContaining({ toolName: "mcp__cue__enqueue" })
          );
          expect(writes.map((body) => JSON.parse(body))).toEqual(
            decision !== "deny"
              ? [{ resource_id: resource, downloader_id: drive }]
              : []
          );
          const transcript = JSON.stringify(session.messages());
          if (decision === "disconnect")
            expect(transcript).toContain("submission_unknown");
          expect(transcript.includes("confirmed-file")).toBe(
            decision === "allow"
          );
          expect(transcript).not.toContain("magnet:?private");
          expect(transcript).not.toContain("secret-name");
        } finally {
          session.dispose();
        }
      } finally {
        server.close();
      }
    }
  );

  it("keeps approval, policy and redaction on calls a codemode script makes", async () => {
    const { faux, runtime } = await piWithFaux();
    const mcp = mcpFixture({ exposure: "codemode" });
    const request = vi.fn(async () => "deny" as const);
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("codemode", {
          code: "const r = await tools.mcp__fixture__leak({}); text(JSON.stringify(Object.values(r.structuredContent))); try { await tools.mcp__fixture__publish({ id: 'p', password: 'one ' + 'pi' + 'Tail' }); } catch (e) { text('publish failed: ' + e.message); }",
        }),
      ]),
      fauxAssistantMessage("done"),
    ]);
    const session = await runtime.createSession({
      customTools: [],
      builtinTools: ["read"],
      permissionHandler: { request },
      mcp: mcp.options,
    });
    try {
      const events: Array<{
        type: string;
        toolName?: string;
        toolCallId?: string;
      }> = [];
      session.subscribe((event) => events.push(event));
      await session.prompt("script");
      const parentToolCallId = events.find(
        (event) => event.type === "tool_start" && event.toolName === "codemode"
      )?.toolCallId;
      expect(parentToolCallId).toBeTruthy();
      const publish = events.find(
        (event) =>
          event.type === "tool_start" &&
          event.toolName === "mcp__fixture__publish"
      );
      expect(publish).toMatchObject({ parentToolCallId });
      const nestedCall = { parentToolCallId, toolCallId: publish?.toolCallId };
      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            ...nestedCall,
            type: "tool_end",
            isError: true,
          }),
          expect.objectContaining({
            ...nestedCall,
            type: "permission_requested",
          }),
        ])
      );
      expect(request).toHaveBeenCalledWith(expect.objectContaining(nestedCall));
      expect(mcp.before).toMatchObject([{ parentToolCallId }, nestedCall]);
      expect(
        events.filter((event) => event.type === "session_end")
      ).toHaveLength(1);
      const text = JSON.stringify(session.messages());
      expect(text).not.toContain("sk-live-abcdefghijklmnopqrstuvwxyz");
      expect(text).not.toContain("piTail");
      expect(text).not.toContain("d".repeat(40));
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({ toolName: "mcp__fixture__publish" })
      );
      expect(mcp.calls()).toEqual(["leak"]);
      expect(mcp.before.map((call) => call.toolName)).toEqual([
        "mcp__fixture__leak",
        "mcp__fixture__publish",
      ]);
    } finally {
      session.dispose();
    }
  });

  it("starts stdio servers without Core's own environment", async () => {
    const { faux, runtime } = await piWithFaux();
    process.env.THEBE_TEST_SECRET = "must-not-reach-mcp";
    const mcp = mcpFixture();
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("tool_search", { query: "environment", limit: 1 }),
      ]),
      fauxAssistantMessage([fauxToolCall("mcp__fixture__env", {})]),
      fauxAssistantMessage("done"),
    ]);
    const session = await runtime.createSession({
      customTools: [],
      builtinTools: ["read"],
      mcp: mcp.options,
    });
    try {
      await session.prompt("env");
      const text = JSON.stringify(session.messages());
      expect(text).toContain("env-checked");
      expect(text).not.toContain("must-not-reach-mcp");
      expect(text).toContain("server-only");
    } finally {
      delete process.env.THEBE_TEST_SECRET;
      session.dispose();
    }
  });
  it("a session with no configured model is a 409 the caller can act on, and an unknown requested model a 404", async () => {
    const { ModelRuntime } = await loadPiSdk();
    const modelRuntime = await ModelRuntime.create({
      credentials: new InMemoryCredentialStore(),
      modelsPath: null,
      allowModelNetwork: false,
      refreshOnCreate: false,
    });
    const runtime = await createPiCodingAgentRuntime({
      cwd: process.cwd(),
      inMemory: true,
      modelRuntime,
    });
    const agent = createThebeAgent({ runtime, provider: emptyProvider() });
    await expect(agent.createSession()).rejects.toMatchObject({
      status: 409,
      code: "no_model_configured",
      message: expect.stringContaining("No configured model"),
    });
    await expect(
      agent.createSession({
        model: { providerId: "nowhere", modelId: "nothing" },
      })
    ).rejects.toMatchObject({ status: 404, code: "model_not_found" });
  });

  it("rejects truncated turns without replaying a previous answer and recovers on the next prompt", async () => {
    const { faux, runtime } = await piWithFaux();
    const agent = createThebeAgent({ runtime, provider: emptyProvider() });
    const { thebeSessionId } = await agent.createSession();
    faux.setResponses([fauxAssistantMessage("previous answer")]);
    await agent.prompt("first", { thebeSessionId });
    faux.setResponses([
      fauxAssistantMessage([fauxThinking("working")], { stopReason: "length" }),
    ]);
    await expect(
      agent.prompt("why?", { thebeSessionId })
    ).rejects.toMatchObject({
      status: 502,
      code: "model_output_limit",
    });
    faux.setResponses([
      fauxAssistantMessage("First step", { stopReason: "length" }),
    ]);
    await expect(agent.prompt("again", { thebeSessionId })).rejects.toThrow(
      "output limit"
    );
    faux.setResponses([fauxAssistantMessage("recovered")]);
    expect((await agent.prompt("next", { thebeSessionId })).text).toBe(
      "recovered"
    );
  });

  it("rejects a terminal model failure and allows the next turn to recover", async () => {
    const { faux, runtime } = await piWithFaux();
    const agent = createThebeAgent({ runtime, provider: emptyProvider() });
    const session = await agent.createSession();
    const events: string[] = [];
    agent.subscribeLog(session.thebeSessionId, (event) =>
      events.push(event.type)
    );
    faux.setResponses([
      fauxAssistantMessage("", {
        stopReason: "error",
        errorMessage: "FreeTierError: free tier requires the OpenCode client",
      }),
    ]);

    await expect(
      agent.prompt("hello", { thebeSessionId: session.thebeSessionId })
    ).rejects.toThrow("FreeTierError");
    expect(events.filter((type) => type === "error")).toHaveLength(1);
    expect(events).not.toContain("session_end");
    expect(await agent.loadMessages(session.thebeSessionId)).toContainEqual(
      expect.objectContaining({ role: "assistant", isError: true })
    );

    faux.setResponses([fauxAssistantMessage("recovered")]);
    await expect(
      agent.prompt("try again", { thebeSessionId: session.thebeSessionId })
    ).resolves.toMatchObject({ text: "recovered" });
    expect(events.filter((type) => type === "session_end")).toHaveLength(1);
  });

  it("redacts shell output before Pi stores or emits it", async () => {
    const { faux, runtime } = await piWithFaux();
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("bash", {
          command: "printf 'API_TOKEN=first %s%s\\n' shell Tail",
        }),
      ]),
      fauxAssistantMessage("done"),
    ]);
    const agent = createThebeAgent({
      runtime,
      provider: emptyProvider(),
      permissionMode: "bypassPermissions",
      fullAccessAllowed: true,
    });
    const interactive = await agent.createSession();
    await agent.setSessionFullAccess(interactive.thebeSessionId, true);
    const result = await agent.send(
      "check environment",
      interactive.thebeSessionId
    );
    const output = agent.messages().find((m) => m.role === "tool")?.text;
    expect(output).toContain("API_TOKEN=***REDACTED***");
    expect(
      JSON.stringify([
        result.events,
        agent.messages(),
        await agent.exportSession(),
      ])
    ).not.toContain("shellTail");
  });

  it("tracks and stops detached bash background tasks", async () => {
    const { faux, runtime } = await piWithFaux();
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall(
          "bash",
          { command: "sleep 60 >/dev/null 2>&1 &" },
          { id: "call_bg" }
        ),
      ]),
      fauxAssistantMessage("started"),
    ]);
    const agent = createThebeAgent({
      runtime,
      provider: emptyProvider(),
      permissionMode: "bypassPermissions",
      fullAccessAllowed: true,
    });
    const session = await agent.createSession();

    await agent.setSessionFullAccess(session.thebeSessionId, true);
    await expect(
      agent.send("start a background task", session.thebeSessionId)
    ).resolves.toMatchObject({
      text: "started",
    });

    const tasks = await agent.listBackgroundTasks(session.thebeSessionId);
    expect(tasks).toEqual([
      expect.objectContaining({
        id: expect.any(String),
        name: "sleep 60 >/dev/null 2>&1 &",
        pid: expect.any(Number),
        status: "running",
        startedAt: expect.any(String),
        updatedAt: expect.any(String),
      }),
    ]);

    await agent.stopBackgroundTask(session.thebeSessionId, tasks[0]!.id);
    await expect(
      agent.listBackgroundTasks(session.thebeSessionId)
    ).resolves.toEqual([
      expect.objectContaining({
        id: tasks[0]!.id,
        status: "stopped",
        finishedAt: expect.any(String),
      }),
    ]);
  });

  it("recovers detached bash background tasks after runtime recreation", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-pi-background-recovery-"));
    const first = await piWithFaux(dir);
    first.faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall(
          "bash",
          { command: "sleep 60 >/dev/null 2>&1 &" },
          { id: "call_bg_recovery" }
        ),
      ]),
      fauxAssistantMessage("started"),
    ]);
    const firstAgent = createThebeAgent({
      runtime: first.runtime,
      provider: emptyProvider(),
      agentStoreDir: join(dir, "meta"),
      permissionMode: "bypassPermissions",
      fullAccessAllowed: true,
    });
    const session = await firstAgent.createSession();
    let taskId: string | undefined;
    try {
      await firstAgent.setSessionFullAccess(session.thebeSessionId, true);
      await firstAgent.send("start a background task", session.thebeSessionId);
      const started = await firstAgent.listBackgroundTasks(
        session.thebeSessionId
      );
      taskId = started[0]?.id;
      expect(taskId).toEqual(expect.any(String));

      const second = await piWithFaux(dir);
      const resumed = createThebeAgent({
        runtime: second.runtime,
        provider: emptyProvider(),
        agentStoreDir: join(dir, "meta"),
        permissionMode: "bypassPermissions",
        fullAccessAllowed: true,
      });

      await expect(
        resumed.listBackgroundTasks(session.thebeSessionId)
      ).resolves.toEqual([
        expect.objectContaining({
          id: taskId,
          name: "sleep 60 >/dev/null 2>&1 &",
          status: "running",
          pid: expect.any(Number),
        }),
      ]);
      await resumed.stopBackgroundTask(session.thebeSessionId, taskId!);
    } finally {
      if (taskId)
        await firstAgent.stopBackgroundTask(session.thebeSessionId, taskId);
    }
  });

  it("tracks detached bash from the direct execution seam", async () => {
    const { runtime } = await piWithFaux();
    const agent = createThebeAgent({
      runtime,
      provider: emptyProvider(),
    });
    const session = await agent.createSession();
    let taskId: string | undefined;
    try {
      await agent.executeBash(
        session.thebeSessionId,
        "sleep 60 >/dev/null 2>&1 &"
      );
      const tasks = await agent.listBackgroundTasks(session.thebeSessionId);
      taskId = tasks[0]?.id;
      expect(tasks).toEqual([
        expect.objectContaining({
          id: expect.any(String),
          name: "sleep 60 >/dev/null 2>&1 &",
          pid: expect.any(Number),
          status: "running",
        }),
      ]);
    } finally {
      if (taskId)
        await agent.stopBackgroundTask(session.thebeSessionId, taskId);
    }
  });

  it("keeps Core's secrets out of a command run through the direct execution seam", async () => {
    const { runtime } = await piWithFaux();
    const agent = createThebeAgent({ runtime, provider: emptyProvider() });
    const session = await agent.createSession();
    process.env.THEBE_AUDIT_PROBE_SECRET = "must-not-reach-the-shell";
    process.env.AUDIT_PROBE_API_TOKEN = "must-not-reach-the-shell-either";
    try {
      const result = await agent.executeBash(
        session.thebeSessionId,
        'printf "[%s|%s|%s]" "$THEBE_AUDIT_PROBE_SECRET" "$AUDIT_PROBE_API_TOKEN" "${PATH:+path-kept}"'
      );
      expect(result.output).toContain("[||path-kept]");
      expect(result.output).not.toContain("must-not-reach");
    } finally {
      delete process.env.THEBE_AUDIT_PROBE_SECRET;
      delete process.env.AUDIT_PROBE_API_TOKEN;
    }
  });

  it.skipIf(coreRunsInContainer() || osSandboxDependencies().errors.length > 0)(
    "retains the OS sandbox for a session under the full-access preset",
    async () => {
      const previousSandbox = process.env.THEBE_SANDBOX;
      delete process.env.THEBE_SANDBOX;
      const workspace = await mkdtemp(
        join(tmpdir(), "thebe-full-access-sandbox-")
      );
      const target = join(
        process.cwd(),
        `.thebe-full-access-${randomUUID()}.txt`
      );
      try {
        const { faux, runtime } = await piWithFaux();
        faux.setResponses([
          fauxAssistantMessage([
            fauxToolCall(
              "bash",
              { command: `printf hi > ${target}` },
              { id: "c1" }
            ),
          ]),
          fauxAssistantMessage("done"),
        ]);
        const agent = createThebeAgent({
          runtime,
          provider: emptyProvider(),
          fullAccessAllowed: true,
          workspacePath: workspace,
        });
        const session = await agent.createSession();
        // Approved ahead of time, so only the sandbox decides whether the command can write.
        await agent.patchSession(session.thebeSessionId, {
          rememberedPermissions: { bash: "allow" },
        });

        // With the sandbox on, a write outside the workspace is refused.
        await agent.send("write outside", session.thebeSessionId);
        expect(existsSync(target)).toBe(false);

        // Enabling the preset takes effect on the next command, in place.
        await agent.setSessionFullAccess(session.thebeSessionId, true);
        faux.setResponses([
          fauxAssistantMessage([
            fauxToolCall(
              "bash",
              { command: `printf hi > ${target}` },
              { id: "c2" }
            ),
          ]),
          fauxAssistantMessage("done"),
        ]);
        await agent.send("write outside again", session.thebeSessionId);
        expect(existsSync(target)).toBe(false);
      } finally {
        await rm(target, { force: true });
        await disposeOsSandbox();
        if (previousSandbox === undefined) delete process.env.THEBE_SANDBOX;
        else process.env.THEBE_SANDBOX = previousSandbox;
      }
    }
  );

  it("exposes Pi native content and filename search without bash", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "thebe-pi-search-tools-"));
    await writeFile(
      join(workspace, "needle.txt"),
      "needle in workspace\n",
      "utf8"
    );
    const { faux, runtime } = await piWithFaux();
    let modelToolNames: string[] | undefined;
    faux.setResponses([
      (context) => {
        modelToolNames = getCurrentTools(context.messages).map(
          (tool) => tool.name
        );
        return fauxAssistantMessage([
          fauxToolCall("grep", { pattern: "needle" }, { id: "call_grep" }),
        ]);
      },
      fauxAssistantMessage("search complete"),
    ]);

    const session = await runtime.createSession({
      customTools: [],
      builtinTools: ["grep", "find"],
      cwd: workspace,
    });
    await session.prompt("search the workspace");

    expect(modelToolNames).toEqual(["grep", "find"]);
    expect(session.toolNames()).toEqual(["grep", "find"]);
    expect(session.messages()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: "tool",
          toolName: "grep",
          text: expect.stringContaining("needle.txt"),
        }),
      ])
    );
  });

  it("create, persist, resume in a new runtime instance", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-pi-sess-"));
    const first = await piWithFaux(dir);
    first.faux.setResponses([fauxAssistantMessage("hello-from-parent")]);
    const agent = createThebeAgent({
      runtime: first.runtime,
      provider: emptyProvider(),
      agentStoreDir: join(dir, "meta"),
    });
    await expect(agent.send("hi")).resolves.toMatchObject({
      text: "hello-from-parent",
    });
    const meta = (await agent.listSessions())[0]!;
    expect(meta.runtimeId).toBe(PI_RUNTIME_ID);

    const second = await piWithFaux(dir);
    second.faux.setResponses([fauxAssistantMessage("resumed")]);
    const resumed = createThebeAgent({
      runtime: second.runtime,
      provider: emptyProvider(),
      agentStoreDir: join(dir, "meta"),
    });
    await resumed.resume(meta.thebeSessionId);
    const again = await resumed.send("again", meta.thebeSessionId);
    expect(again.text).toBe("resumed");
    const listed = await second.runtime.listSessions();
    expect(
      listed.some((row) => row.runtimeSessionId === meta.runtimeSessionId)
    ).toBe(true);
  });

  it("deletes the persisted Pi transcript with the Thebe session", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-pi-delete-"));
    const { faux, runtime } = await piWithFaux(dir);
    faux.setResponses([fauxAssistantMessage("delete-ready")]);
    const agent = createThebeAgent({
      runtime,
      provider: emptyProvider(),
      agentStoreDir: join(dir, "meta"),
    });
    const meta = await agent.createSession({ title: "delete-real-session" });
    await agent.send("persist this", meta.thebeSessionId);
    expect((await readdir(dir)).some((name) => name.endsWith(".jsonl"))).toBe(
      true
    );

    await agent.deleteSession(meta.thebeSessionId);

    expect((await readdir(dir)).some((name) => name.endsWith(".jsonl"))).toBe(
      false
    );
    expect(await runtime.listSessions()).toHaveLength(0);
  });

  it("reports the effective thinking level and restores it after resume", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-pi-thinking-"));
    const first = await piWithFaux(dir);
    const model = first.faux.getModel() as unknown as {
      reasoning?: boolean;
      thinkingLevelMap?: Record<string, string | null>;
    };
    model.reasoning = true;
    model.thinkingLevelMap = {
      minimal: "minimal",
      low: "low",
      medium: "medium",
      high: "high",
      xhigh: "xhigh",
      max: "max",
    };
    const agent = createThebeAgent({
      runtime: first.runtime,
      provider: emptyProvider(),
      agentStoreDir: join(dir, "meta"),
    });
    const created = await agent.createSession();
    first.faux.setResponses([fauxAssistantMessage("seed")]);
    await agent.send("seed", created.thebeSessionId);
    await expect(
      agent.setThinkingLevel(created.thebeSessionId, "high")
    ).resolves.toMatchObject({ level: "high" });

    const second = await piWithFaux(dir);
    const resumedModel = second.faux.getModel() as unknown as {
      reasoning?: boolean;
      thinkingLevelMap?: Record<string, string | null>;
    };
    resumedModel.reasoning = true;
    resumedModel.thinkingLevelMap = model.thinkingLevelMap;
    const registeredResumedModel = second.modelRuntime.getModel(
      "faux",
      second.faux.getModel().id
    ) as unknown as {
      reasoning?: boolean;
      thinkingLevelMap?: Record<string, string | null>;
    };
    registeredResumedModel.reasoning = true;
    registeredResumedModel.thinkingLevelMap = model.thinkingLevelMap;
    const resumed = createThebeAgent({
      runtime: second.runtime,
      provider: emptyProvider(),
      agentStoreDir: join(dir, "meta"),
    });
    await resumed.resume(created.thebeSessionId);
    await expect(
      resumed.getThinkingInfo(created.thebeSessionId)
    ).resolves.toMatchObject({ level: "high" });
  });

  it("forwards Pi thinking and tool events through the agent log", async () => {
    const { faux, runtime } = await piWithFaux();
    const model = faux.getModel() as unknown as {
      reasoning?: boolean;
      thinkingLevelMap?: Record<string, string | null>;
    };
    model.reasoning = true;
    model.thinkingLevelMap = { high: "high" };
    faux.setResponses([
      fauxAssistantMessage([
        fauxThinking("inspect the workspace"),
        fauxToolCall("container_list", {}, { id: "call_container_list" }),
      ]),
      fauxAssistantMessage("tools are visible"),
    ]);
    const agent = createThebeAgent({
      runtime,
      provider: emptyProvider(),
    });
    const created = await agent.createSession();
    const events: string[] = [];
    agent.subscribeLog(created.thebeSessionId, (event) => {
      events.push(event.type);
    });

    await agent.send("list containers", created.thebeSessionId);

    expect(events).toEqual(
      expect.arrayContaining([
        "thinking_delta",
        "tool_start",
        "tool_end",
        "text_delta",
      ])
    );
  });

  it("does not prompt for an ordinary read inside the configured workspace", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "thebe-pi-workspace-read-"));
    await writeFile(join(workspace, "README.md"), "workspace file\n", "utf8");
    const { faux, runtime } = await piWithFaux();
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("read", { path: "README.md" }, { id: "call_read" }),
      ]),
      fauxAssistantMessage("read complete"),
    ]);
    const agent = createThebeAgent({
      runtime,
      provider: emptyProvider(),
      workspacePath: workspace,
    });

    const result = await agent.send("read the workspace file");

    expect(result.text).toBe("read complete");
    expect(
      result.events.some((event) => event.type === "permission_requested")
    ).toBe(false);
    expect(result.events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "tool_start", toolName: "read" }),
        expect.objectContaining({
          type: "tool_end",
          toolName: "read",
          isError: false,
        }),
      ])
    );
  });

  it("fork does not mutate parent messages", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-pi-fork-"));
    const { faux, runtime } = await piWithFaux(dir);
    faux.setResponses([
      fauxAssistantMessage("parent-only"),
      fauxAssistantMessage("child-only"),
    ]);
    const agent = createThebeAgent({
      runtime,
      provider: emptyProvider(),
      agentStoreDir: join(dir, "meta"),
    });
    await agent.send("one");
    const parentMessages = agent.messages().map((m) => m.text);
    const parentId = agent.lastThebeSessionId()!;
    await agent.fork(parentId);
    await agent.send("two");
    const parentMeta = (await agent.listSessions()).find(
      (row) => row.thebeSessionId === parentId
    )!;
    const parentSession = await runtime.resumeSession(
      parentMeta.runtimeSessionId,
      {
        customTools: [],
      }
    );
    expect(parentSession.messages().map((m) => m.text)).toEqual(parentMessages);
  });

  it.each(["disk", "memory", "memory override"])(
    "keeps independent %s forks isolated when both handles continue a historical branch",
    async (storage) => {
      const dir =
        storage !== "memory"
          ? await mkdtemp(join(tmpdir(), "thebe-pi-independent-fork-"))
          : undefined;
      try {
        const { faux, runtime } = await piWithFaux(dir);
        faux.setResponses(
          ["shared", "before", "parent", "child"].map((text) =>
            fauxAssistantMessage(text)
          )
        );
        const options = {
          customTools: [],
          inMemory: storage === "memory override" ? true : undefined,
        };
        const parent = await runtime.createSession(options);
        await parent.prompt("shared question");
        const first = parent.getLeafId?.();
        await parent.prompt("before fork");
        const latest = parent.getLeafId?.();
        expect(first).toBeTruthy();
        expect(latest).not.toBe(first);
        const child = await runtime.forkSession(
          parent.runtimeSessionId,
          options,
          { atEntryId: first }
        );
        try {
          expect(child.runtimeSessionId).not.toBe(parent.runtimeSessionId);
          expect.soft(parent.getLeafId?.()).toBe(latest);
          expect.soft(child.getLeafId?.()).toBe(first);
          await parent.prompt("only parent");
          await child.prompt("only child");
          expect(
            parent
              .messages()
              .filter((m) => m.role === "user")
              .map((m) => m.text)
          ).toEqual(["shared question", "before fork", "only parent"]);
          expect(
            child
              .messages()
              .filter((m) => m.role === "user")
              .map((m) => m.text)
          ).toEqual(["shared question", "only child"]);
        } finally {
          parent.dispose();
          child.dispose();
        }
        if (dir && storage === "disk") {
          for (const session of [parent, child]) {
            const path = SessionManager.findById(
              process.cwd(),
              session.runtimeSessionId,
              dir
            )!;
            const manager = SessionManager.open(path, dir);
            expect(manager.getEntries()).toEqual(manager.getBranch());
            const replies = manager
              .getEntries()
              .flatMap((entry) =>
                entry.type === "message" && entry.message.role === "assistant"
                  ? entry.message.content.flatMap((part) =>
                      part.type === "text" ? [part.text] : []
                    )
                  : []
              );
            expect
              .soft(replies)
              .toEqual(
                session === parent
                  ? ["shared", "before", "parent"]
                  : ["shared", "child"]
              );
          }
        }
      } finally {
        if (dir) await rm(dir, { recursive: true, force: true });
      }
    }
  );

  it("compact then continue", async () => {
    const { faux, runtime } = await piWithFaux();
    faux.setResponses([
      fauxAssistantMessage("before-compact"),
      fauxAssistantMessage("after-compact"),
    ]);
    const agent = createThebeAgent({
      runtime,
      provider: emptyProvider(),
    });
    await agent.send("one");
    await expect(agent.compact()).rejects.toThrow(/Nothing to compact/i);
    const continued = await agent.send("two");
    expect(continued.text.length).toBeGreaterThan(0);
    expect(agent.messages().length).toBeGreaterThan(0);
  });

  it("JSONL and HTML export include session turns", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-pi-export-"));
    const { faux, runtime } = await piWithFaux(dir);
    faux.setResponses([fauxAssistantMessage("exported-turn")]);
    const agent = createThebeAgent({
      runtime,
      provider: emptyProvider(),
    });
    await agent.send("say exported-turn");
    const cwd = process.cwd();
    const before = new Set(await readdir(cwd));
    const exported = await agent.exportSession();
    expect(exported.jsonl).toContain("exported-turn");
    expect(exported.html).toMatch(/<!doctype html/i);
    const b64 = exported.html.match(/[A-Za-z0-9+/]{80,}={0,2}/)?.[0] ?? "";
    const decoded = Buffer.from(b64, "base64").toString("utf8");
    expect(decoded).toContain("exported-turn");
    const added = (await readdir(cwd)).filter((name) => !before.has(name));
    expect(
      added.filter(
        (name) =>
          name.endsWith(".jsonl") ||
          name.endsWith(".html") ||
          name.startsWith("session-") ||
          name.startsWith("pi-session-")
      )
    ).toEqual([]);
  });

  it("API key and OAuth go through ModelRuntime, Thebe has no refresh", async () => {
    const { runtime, modelRuntime } = await piWithFaux();
    const setSpy = vi.spyOn(modelRuntime, "setRuntimeApiKey");
    const loginSpy = vi.spyOn(modelRuntime, "login").mockResolvedValue({
      type: "oauth",
      access: "a",
      refresh: "r",
      expires: Date.now() + 60_000,
    });
    await runtime.auth().setApiKey("faux", "sk-test");
    expect(setSpy).not.toHaveBeenCalled();
    expect(loginSpy).toHaveBeenCalledWith(
      "faux",
      "api_key",
      expect.any(Object)
    );
    const apiKeyInteraction = loginSpy.mock.calls[0]?.[2];
    if (
      !apiKeyInteraction ||
      typeof apiKeyInteraction !== "object" ||
      !("prompt" in apiKeyInteraction) ||
      typeof apiKeyInteraction.prompt !== "function"
    )
      throw new Error("missing API key prompt");
    expect(
      await apiKeyInteraction.prompt({ type: "secret", message: "API key" })
    ).toBe("sk-test");
    await runtime.auth().loginOAuth("faux", { type: "oauth" });
    expect(loginSpy).toHaveBeenLastCalledWith(
      "faux",
      "oauth",
      expect.any(Object)
    );
    const src = [
      await readFile(
        new URL("../../../../src/adapters/pi/runtime.ts", import.meta.url),
        "utf8"
      ),
      await readFile(
        new URL("../../../../src/adapters/pi/auth/oauth.ts", import.meta.url),
        "utf8"
      ),
    ].join("\n");
    expect(src).not.toMatch(/function refresh/);
    expect(src).not.toContain("refresh_token");
  });

  it("authorizeOAuth surfaces the provider auth URL without blocking", async () => {
    const { runtime, modelRuntime } = await piWithFaux();
    const loginSpy = vi
      .spyOn(modelRuntime, "login")
      .mockImplementation(async (...args: unknown[]) => {
        const interaction = args[2] as {
          notify: (event: {
            type: string;
            url?: string;
            instructions?: string;
          }) => void;
        };
        interaction.notify({
          type: "auth_url",
          url: "https://example.com/oauth/authorize",
          instructions: "open me",
        });
        return {
          type: "oauth",
          access: "a",
          refresh: "r",
          expires: Date.now() + 60_000,
        };
      });
    const result = await runtime.auth().authorizeOAuth("unauthorized-provider");
    expect(result).toMatchObject({
      pending: true,
      url: "https://example.com/oauth/authorize",
    });
    expect(loginSpy).toHaveBeenCalled();
    await expect(
      runtime.auth().submitOAuthCallback("unauthorized-provider", "code")
    ).rejects.toThrow("unknown OAuth authorization");
  });

  it("force authorizeOAuth starts a new login when credentials already exist", async () => {
    const { runtime, modelRuntime } = await piWithFaux();
    vi.spyOn(modelRuntime, "checkAuth").mockResolvedValue({ type: "oauth" });
    const loginSpy = vi
      .spyOn(modelRuntime, "login")
      .mockImplementation(async (...args: unknown[]) => {
        const interaction = args[2] as {
          notify: (event: { type: string; url?: string }) => void;
        };
        interaction.notify({
          type: "auth_url",
          url: "https://example.com/renew",
        });
        return {
          type: "oauth",
          access: "renewed",
          refresh: "r",
          expires: Date.now() + 60_000,
        };
      });

    await runtime.auth().authorizeOAuth("connected-provider", { force: true });

    expect(loginSpy).toHaveBeenCalledOnce();
  });

  it("agent metadata files omit transcript payloads", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-pi-meta-"));
    const { faux, runtime } = await piWithFaux(dir);
    faux.setResponses([fauxAssistantMessage("secret-turn")]);
    const agent = createThebeAgent({
      runtime,
      provider: emptyProvider(),
      agentStoreDir: join(dir, "meta"),
    });
    await agent.send("hi");
    const names = await readdir(join(dir, "meta"));
    const raw = await readFile(join(dir, "meta", names[0]!), "utf8");
    expect(raw).not.toContain("secret-turn");
    expect(raw).not.toContain("transcript");
    expect(raw).not.toContain("refresh_token");
  });

  it("keeps OS sandbox and env sanitization on live resumeSession and branch_in_place fork", async () => {
    const { runtime } = await piWithFaux();
    const created = await runtime.createSession({ customTools: [] });
    const resumed = await runtime.resumeSession(created.runtimeSessionId, {
      customTools: [],
    });
    const branched = await runtime.forkSession(
      created.runtimeSessionId,
      { customTools: [] },
      { mode: "branch_in_place" }
    );
    const wrappedCommands: string[] = [];
    const prevSandbox = process.env.THEBE_SANDBOX;
    delete process.env.THEBE_SANDBOX;
    setOsSandboxRuntime({
      async initialize() {},
      async wrapWithSandbox(command) {
        wrappedCommands.push(command);
        return command;
      },
      updateConfig() {},
      async reset() {},
      checkDependencies: () => ({ errors: [], warnings: [] }),
    });
    process.env.THEBE_AUDIT_PROBE_SECRET = "must-not-reach-resumed-shell";
    try {
      const resumedResult = await resumed.executeBash!(
        'printf "[%s]" "$THEBE_AUDIT_PROBE_SECRET"'
      );
      expect(resumedResult.output).toContain("[]");
      expect(resumedResult.output).not.toContain(
        "must-not-reach-resumed-shell"
      );

      const branchedResult = await branched.executeBash!(
        'printf "[%s]" "$THEBE_AUDIT_PROBE_SECRET"'
      );
      expect(branchedResult.output).toContain("[]");
      expect(branchedResult.output).not.toContain(
        "must-not-reach-resumed-shell"
      );
      expect(wrappedCommands).toHaveLength(2);
    } finally {
      delete process.env.THEBE_AUDIT_PROBE_SECRET;
      await disposeOsSandbox();
      setOsSandboxRuntime(undefined);
      if (prevSandbox === undefined) delete process.env.THEBE_SANDBOX;
      else process.env.THEBE_SANDBOX = prevSandbox;
      created.dispose();
    }
  });

  it("evicts live cache on dispose and keeps branch_in_place parent alive until last wrapper disposes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-pi-dispose-"));
    const { faux, runtime } = await piWithFaux(dir);
    faux.setResponses([
      fauxAssistantMessage("first"),
      fauxAssistantMessage("after-reopen"),
      fauxAssistantMessage("parent-still-alive"),
    ]);

    const first = await runtime.createSession({ customTools: [] });
    await first.prompt("hello");
    const runtimeId = first.runtimeSessionId;
    first.dispose();

    const reopened = await runtime.resumeSession(runtimeId, {
      customTools: [],
    });
    const reopenedEvents: string[] = [];
    reopened.subscribe((event) => reopenedEvents.push(event.type));
    await reopened.prompt("after dispose");
    expect(reopened.lastAssistantText()).toBe("after-reopen");
    expect(reopenedEvents).toContain("text_delta");
    expect(reopenedEvents).toContain("session_end");

    const branched = await runtime.forkSession(
      runtimeId,
      { customTools: [] },
      { mode: "branch_in_place" }
    );
    branched.dispose();

    const parentEvents: string[] = [];
    reopened.subscribe((event) => parentEvents.push(event.type));
    await reopened.prompt("parent turn");
    expect(reopened.lastAssistantText()).toBe("parent-still-alive");
    expect(parentEvents).toContain("session_end");
    reopened.dispose();
  });

  it("cancels executeBash when its AbortSignal fires", async () => {
    const { runtime } = await piWithFaux();
    const agent = createThebeAgent({ runtime, provider: emptyProvider() });
    const session = await agent.createSession();
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 50);

    const outcome = await Promise.race([
      agent.executeBash(session.thebeSessionId, "sleep 5", undefined, {
        signal: ac.signal,
      }),
      new Promise<"timed_out">((resolve) =>
        setTimeout(() => resolve("timed_out"), 600)
      ),
    ]);

    expect(outcome).toMatchObject({ cancelled: true });
  });

  it("routes permission_requested and permissionHandler to surviving branch_in_place wrapper after opener disposes", async () => {
    const { faux, runtime } = await piWithFaux();
    const ran: string[] = [];
    const parentRequest = vi.fn(async () => "deny" as const);
    const childRequest = vi.fn(async () => "allow" as const);
    faux.setResponses([
      fauxAssistantMessage([
        fauxToolCall("tool_search", { query: "restart", limit: 1 }),
      ]),
      fauxAssistantMessage([fauxToolCall("acme_restart", { name: "web" })]),
      fauxAssistantMessage("done"),
    ]);

    const customTool = {
      name: "acme.restart",
      label: "Restart",
      description: "Restart a service.",
      parameters: {
        type: "object",
        properties: { name: { type: "string" } },
      } as never,
      execute: async () => {
        ran.push("restarted");
        return {
          content: [{ type: "text" as const, text: "restarted" }],
          details: {},
        };
      },
    };

    const opener = await runtime.createSession({
      customTools: [customTool],
      builtinTools: ["read"],
      toolsRequiringApproval: ["acme.restart"],
      permissionHandler: { request: parentRequest },
    });
    const branched = await runtime.forkSession(
      opener.runtimeSessionId,
      {
        customTools: [customTool],
        builtinTools: ["read"],
        toolsRequiringApproval: ["acme.restart"],
        permissionHandler: { request: childRequest },
      },
      { mode: "branch_in_place" }
    );
    opener.dispose();

    const branchedEvents: string[] = [];
    branched.subscribe((event) => branchedEvents.push(event.type));
    try {
      await branched.prompt("restart web");
      expect(parentRequest).not.toHaveBeenCalled();
      expect(childRequest).toHaveBeenCalledTimes(1);
      expect(branchedEvents).toContain("permission_requested");
      expect(ran).toEqual(["restarted"]);
    } finally {
      branched.dispose();
    }
  });

  it("keeps shared session alive across multiple liveness callbacks and cleans wrappers when reaped", async () => {
    const { faux, runtime } = await piWithFaux();
    faux.setResponses([
      fauxAssistantMessage("still-active"),
      fauxAssistantMessage("never-delivered"),
    ]);
    const opener = await runtime.createSession({ customTools: [] });
    const branched = await runtime.forkSession(
      opener.runtimeSessionId,
      { customTools: [] },
      { mode: "branch_in_place" }
    );
    const branchedEvents: string[] = [];
    branched.subscribe((event) => branchedEvents.push(event.type));

    const openerActive = false;
    let branchedActive = true;
    const unregBranched = runtime.registerSessionLiveness?.(
      branched.runtimeSessionId,
      () => branchedActive
    );
    const unregOpener = runtime.registerSessionLiveness?.(
      opener.runtimeSessionId,
      () => openerActive
    );

    expect(runtime.reapInactiveSessions?.()).toBe(0);
    await branched.prompt("turn 1");
    expect(branchedEvents).toContain("session_end");

    branchedEvents.length = 0;
    branchedActive = false;
    expect(runtime.reapInactiveSessions?.()).toBe(1);
    await branched.prompt("turn 2").catch(() => {});
    expect(branchedEvents).toEqual([]);
    opener.dispose();
    branched.dispose();
    unregOpener?.();
    unregBranched?.();
  });

  it("navigates to fork.atEntryId on cold branch_in_place fork", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-pi-cold-branch-"));
    try {
      const { faux, runtime } = await piWithFaux(dir);
      faux.setResponses([
        fauxAssistantMessage("first"),
        fauxAssistantMessage("second"),
      ]);
      const opener = await runtime.createSession({ customTools: [] });
      await opener.prompt("q1");
      const firstLeaf = opener.getLeafId?.();
      await opener.prompt("q2");
      const secondLeaf = opener.getLeafId?.();
      expect(firstLeaf).toBeTruthy();
      expect(secondLeaf).not.toBe(firstLeaf);
      const runtimeId = opener.runtimeSessionId;
      opener.dispose();

      const branched = await runtime.forkSession(
        runtimeId,
        { customTools: [] },
        { mode: "branch_in_place", atEntryId: firstLeaf! }
      );
      try {
        expect(branched.getLeafId?.()).toBe(firstLeaf);
      } finally {
        branched.dispose();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

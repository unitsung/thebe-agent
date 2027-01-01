import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createThebeAgent } from "../../src/agent/index.ts";
import { parseCapabilityResult } from "../../src/agent/capabilities/invoke.ts";
import type { ContainerInfoProvider } from "../../src/agent/capabilities/containers.ts";
import type { Source } from "../../src/agent/events/sources/types.ts";
import type {
  FilesProvider,
  FilesProviderRegistry,
} from "../../src/agent/capabilities/pipeline/interface.ts";
import { createFakeRuntime } from "../support/runtime/index.ts";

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

describe("Thebe agent", () => {
  it("returns the runtime reply through the agent layer", async () => {
    const fake = createFakeRuntime();
    fake.queueTurns([{ kind: "text", text: "pong" }]);
    const thebe = createThebeAgent({
      runtime: fake.runtime,
      provider: emptyProvider(),
    });
    await expect(thebe.send("ping")).resolves.toMatchObject({ text: "pong" });
  });

  it("polls and persists a host supplied Source adapter", async () => {
    const event = {
      id: "c".repeat(32),
      source: "local-events",
      kind: "message.created",
      at: "2026-11-06T10:00:00.000Z",
      threads: ["conversation:42"],
      payload: { text: "inspect this" },
      actor: { source: "local-events", id: "person-7" },
      human: true,
      channel: {
        source: "local-events",
        thread: "conversation:42",
        address: { conversationId: "42" },
      },
    };
    const source: Source = {
      id: "local-events",
      scope: "one local conversation",
      read: async () => ({ triggers: [event], cursor: "offset-1" }),
    };
    const thebe = createThebeAgent({
      runtime: createFakeRuntime().runtime,
      provider: emptyProvider(),
      sourceAdapters: [source],
    });

    await vi.waitFor(async () => {
      expect(await thebe.listTriggers()).toEqual([event]);
    });
    expect(thebe.sourceHealth?.()).toEqual([
      expect.objectContaining({ id: source.id, state: "healthy" }),
    ]);
    await thebe.quiesce();
  });

  it("weighs event kinds declared by a host supplied Source", async () => {
    const fake = createFakeRuntime();
    const event = {
      id: "f".repeat(32),
      source: "local-events",
      kind: "message.created",
      at: "2026-11-06T10:00:00.000Z",
      threads: ["conversation:42"],
      payload: { text: "please review this message" },
    };
    let release!: () => void;
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    const source: Source = {
      id: "local-events",
      scope: "one local conversation",
      assessedKinds: ["message.created"],
      read: async (cursor) => {
        if (cursor) return { triggers: [], cursor };
        await new Promise<void>((resolve) => {
          release = resolve;
          readStarted();
        });
        return { triggers: [event], cursor: "offset-1" };
      },
    };
    const thebe = createThebeAgent({
      runtime: fake.runtime,
      provider: emptyProvider(),
      sourceAdapters: [source],
    });

    try {
      await started;
      const policy = await thebe.setPolicy({ rules: ["Review new messages"] });
      fake.queueTurns([
        {
          kind: "text",
          text: JSON.stringify({
            decision: "accept",
            matched: [policy.rules[0]!.id],
            reason: "The message asks for a review.",
          }),
        },
      ]);
      release();

      await vi.waitFor(async () => {
        expect(await thebe.listDecisions()).toMatchObject([
          expect.objectContaining({
            triggerIds: [event.id],
            outcome: "ignore",
            wouldAccept: true,
          }),
        ]);
      });
    } finally {
      release();
      await thebe.quiesce();
    }
  });

  it("routes explicitly admitted Source requests to Main Session without Eval", async () => {
    const fake = createFakeRuntime();
    const event = {
      id: "b".repeat(32),
      source: "direct-messages",
      kind: "message.created",
      at: "2026-11-06T10:00:00.000Z",
      threads: ["conversation:42"],
      payload: { text: "Please inspect this" },
      actor: { source: "direct-messages", id: "person-7" },
      human: true,
      addressed: "direct" as const,
      channel: {
        source: "direct-messages",
        thread: "conversation:42",
        address: { conversationId: "42" },
      },
    };
    let release!: () => void;
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    const source: Source = {
      id: "direct-messages",
      scope: "one conversation",
      assessedKinds: ["message.created"],
      admit: (trigger) =>
        trigger.human && trigger.addressed === "direct" ? "explicit" : "ignore",
      read: async (cursor) => {
        if (cursor) return { triggers: [], cursor };
        await new Promise<void>((resolve) => {
          release = resolve;
          readStarted();
        });
        return { triggers: [event], cursor: "offset-1" };
      },
    };
    const thebe = createThebeAgent({
      runtime: fake.runtime,
      provider: emptyProvider(),
      sourceAdapters: [source],
    });

    try {
      await started;
      await thebe.setPolicy({
        rules: ["Inspect explicitly addressed requests"],
        acceptMode: "auto",
      });
      fake.queueTurns([{ kind: "text", text: "Main Session ready." }]);
      await thebe.askMainSession("Initialize the Main Session.");
      const session = await thebe.getSession("thebe-main");
      fake.queueTurns([{ kind: "text", text: "No additional action." }]);
      release();

      await vi.waitFor(() => {
        const messages = fake.snapshot(session.runtimeSessionId).messages;
        expect(JSON.stringify(messages)).toContain("admission: explicit");
        expect(JSON.stringify(messages)).toContain(event.id);
      });
      expect(await thebe.listDecisions()).toEqual([]);
    } finally {
      release();
      await thebe.quiesce();
    }
  });

  it("quiesce aborts an in-flight Source read and waits for it to settle", async () => {
    let signal: AbortSignal | undefined;
    let release!: (result: {
      triggers: import("../../src/agent/events/sources/types.ts").Trigger[];
      cursor: string;
    }) => void;
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    const source: Source = {
      id: "slow-events",
      scope: "test source",
      read: (_cursor, readSignal) => {
        signal = readSignal;
        readStarted();
        return new Promise((resolve) => {
          release = resolve;
        });
      },
    };
    const thebe = createThebeAgent({
      runtime: createFakeRuntime().runtime,
      provider: emptyProvider(),
      sourceAdapters: [source],
    });

    let quiescing: Promise<void> | undefined;
    try {
      await started;
      let quiesced = false;
      quiescing = thebe.quiesce().then(() => {
        quiesced = true;
      });
      expect(signal?.aborted).toBe(true);
      await Promise.resolve();
      expect(quiesced).toBe(false);
      release({ triggers: [], cursor: "offset-1" });
      await quiescing;
      expect(await thebe.listTriggers()).toEqual([]);
    } finally {
      release({ triggers: [], cursor: "offset-1" });
      if (quiescing) await quiescing;
      else await thebe.quiesce();
    }
  });

  it("registers Pi built-ins plus the four container tools", () => {
    const fake = createFakeRuntime();
    const thebe = createThebeAgent({
      runtime: fake.runtime,
      provider: emptyProvider(),
    });
    expect(thebe.toolNames()).toEqual(
      expect.arrayContaining([
        "bash",
        "read",
        "container_list",
        "container_inspect",
        "container_logs",
        "container_status_summary",
      ])
    );
  });

  it("keeps typed service rows readable after redaction and model truncation", async () => {
    const fake = createFakeRuntime();
    const row = {
      bypass: true,
      idempotencyKey: "restart:worker-7",
      state: "running",
      apiKey: 123,
      accessToken: null,
      "client-secret": false,
      password: "first leakedTail",
      api_key: "first,leakedTail",
      refreshToken: { nested: ["leakedTail"] },
      client_secret: ["leakedTail"],
    };
    fake.queueTurns([
      {
        kind: "tools",
        calls: [
          {
            name: "service_read",
            args: { service: "demo", method: "GET", path: "/rows" },
          },
        ],
      },
      { kind: "text", text: "checked" },
    ]);
    const agent = createThebeAgent({
      runtime: fake.runtime,
      provider: emptyProvider(),
      modelResultLimit: 1500,
      serviceAPIProviders: [
        {
          id: "demo",
          catalog: () => ({}),
          operations: async () => [
            {
              id: "rows",
              method: "GET",
              path: "/rows",
              parameters: [],
              writable: false,
              readOnly: true,
            },
          ],
          request: async () => ({ rows: Array(10).fill(row) }),
        },
      ],
    });
    const result = await agent.send("check rows");
    const text = fake.inboundToolResults()[0]!.text;
    const { rows } = parseCapabilityResult(text) as { rows: unknown[] };
    expect(rows[0]).toEqual({
      bypass: true,
      idempotencyKey: "restart:worker-7",
      state: "running",
      apiKey: "***REDACTED***",
      accessToken: "***REDACTED***",
      "client-secret": "***REDACTED***",
      password: "***REDACTED***",
      api_key: "***REDACTED***",
      refreshToken: "***REDACTED***",
      client_secret: "***REDACTED***",
    });
    expect(rows.at(-1)).toContain("items omitted");
    const direct = JSON.parse(
      await agent.invokeTool("service__demo__rows", {})
    );
    expect(direct.rows[0]).toEqual(rows[0]);
    expect(
      JSON.stringify([text, result.events, agent.messages()])
    ).not.toContain("leakedTail");
  });

  it("removes whole credential values from logs and provider errors before events and export", async () => {
    const fake = createFakeRuntime();
    const diagnostic = [
      "password=first logTail",
      "API_KEY=prefix,logTail",
      'payload: {"accessToken": { "items": [\n"logTail"\n] }}',
      'client-secret="first, logTail"',
      "id=" + "a".repeat(40),
      "service unavailable",
    ].join("\n");
    const agent = createThebeAgent({
      runtime: fake.runtime,
      provider: {
        ...emptyProvider(),
        getContainerLogs: async () => diagnostic,
        inspectContainer: async () => {
          throw new Error(diagnostic);
        },
      },
    });
    fake.queueTurns([
      {
        kind: "tools",
        calls: [
          { name: "container_logs", args: { id: "demo" } },
          { name: "container_inspect", args: { id: "demo" } },
        ],
      },
    ]);
    const result = await agent.send("diagnose demo");
    const [logs, error] = fake.inboundToolResults();
    expect(parseCapabilityResult(logs!.text)).toContain("service unavailable");
    expect(error).toMatchObject({
      isError: true,
      text: expect.stringContaining("service unavailable"),
    });
    const output = JSON.stringify([
      logs,
      error,
      result.events,
      await agent.exportSession(),
    ]);
    expect(output).not.toContain("logTail");
    expect(output).not.toContain("a".repeat(40));
    fake.queueTurns([
      { kind: "error", message: "Offline password=secret runtimeTail" },
    ]);
    await expect(agent.prompt("Try again")).rejects.toThrow("Offline");
    expect(JSON.stringify(agent.lastEvents())).not.toContain("runtimeTail");
  });

  it("inspect redacts secret env in the tool result", async () => {
    const provider: ContainerInfoProvider = {
      ...emptyProvider(),
      inspectContainer: async () => ({
        id: "abc123",
        name: "nginx",
        image: "nginx:1.27",
        state: "running",
        config: { env: ["NODE_ENV=production", "API_TOKEN=s3cret"] },
      }),
    };
    const fake = createFakeRuntime();
    fake.queueTurns([
      {
        kind: "tools",
        calls: [{ name: "container_inspect", args: { id: "abc123" } }],
      },
      { kind: "text", text: "inspected" },
    ]);
    const thebe = createThebeAgent({ runtime: fake.runtime, provider });
    await expect(thebe.send("inspect nginx")).resolves.toMatchObject({
      text: "inspected",
    });
    const toolResult = thebe.messages().find((m) => m.role === "tool");
    expect(toolResult?.text).toContain("API_TOKEN=***REDACTED***");
    expect(toolResult?.text).toContain("NODE_ENV=production");
    expect(toolResult?.text).not.toContain("s3cret");
  });

  it("canary secret never enters audit or runtime-captured tool results", async () => {
    const CANARY = "canary-s3cret";
    const dir = await mkdtemp(join(tmpdir(), "thebe-canary-"));
    const auditPath = join(dir, "audit.jsonl");
    const provider: ContainerInfoProvider = {
      ...emptyProvider(),
      inspectContainer: async () => ({
        id: "abc123",
        name: "nginx",
        image: "nginx:1.27",
        state: "running",
        config: { env: [`API_TOKEN=${CANARY}`] },
      }),
    };
    const fake = createFakeRuntime();
    fake.queueTurns([
      {
        kind: "tools",
        calls: [{ name: "container_inspect", args: { id: "abc123" } }],
      },
      { kind: "text", text: "inspected" },
    ]);
    const thebe = createThebeAgent({
      runtime: fake.runtime,
      provider,
      auditPath,
    });
    await thebe.send("inspect nginx");
    const audit = await readFile(auditPath, "utf8");
    const exported = await thebe.exportSession();
    const inbound = JSON.stringify(fake.inboundToolResults());
    expect(inbound).not.toContain(CANARY);
    expect(inbound).toContain("***REDACTED***");
    expect(audit).not.toContain(CANARY);
    expect(exported.jsonl).not.toContain(CANARY);
    expect(exported.html).not.toContain(CANARY);
    expect(JSON.stringify(thebe.messages())).not.toContain(CANARY);
  });

  it("refuses container_start when the model tries to call it", async () => {
    const fake = createFakeRuntime();
    fake.queueTurns([
      {
        kind: "tools",
        calls: [{ name: "container_start", args: { id: "abc123" } }],
      },
      { kind: "text", text: "stopped" },
    ]);
    const thebe = createThebeAgent({
      runtime: fake.runtime,
      provider: emptyProvider(),
    });
    await expect(thebe.send("start nginx")).resolves.toMatchObject({
      text: "stopped",
    });
    const toolResult = thebe.messages().find((m) => m.role === "tool");
    expect(toolResult?.isError).toBe(true);
    expect(toolResult?.toolName).toBe("container_start");
  });

  it("appends JSONL audit without raw secrets", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-audit-"));
    const auditPath = join(dir, "audit.jsonl");
    const provider: ContainerInfoProvider = {
      ...emptyProvider(),
      inspectContainer: async () => ({
        id: "abc123",
        name: "nginx",
        image: "nginx:1.27",
        state: "running",
        config: { env: ["API_TOKEN=s3cret"] },
      }),
    };
    const fake = createFakeRuntime();
    fake.queueTurns([
      {
        kind: "tools",
        calls: [{ name: "container_inspect", args: { id: "abc123" } }],
      },
      { kind: "text", text: "inspected" },
    ]);
    const thebe = createThebeAgent({
      runtime: fake.runtime,
      provider,
      auditPath,
      now: () => new Date("2026-09-05T12:00:00Z"),
      callerId: "agent-1",
    });
    await thebe.send("inspect nginx");
    const lines = (await readFile(auditPath, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const inspectLine = lines.find((row) => row.method === "container_inspect");
    expect(inspectLine).toMatchObject({
      timestamp: "2026-09-05T12:00:00.000Z",
      method: "container_inspect",
      redactionFired: true,
    });
    expect(JSON.stringify(lines)).not.toContain("s3cret");
  });

  it("budget exhaust stops further custom tools without terminate", async () => {
    const fake = createFakeRuntime();
    fake.queueTurns([
      {
        kind: "tools",
        calls: [
          { name: "container_list", args: {} },
          { name: "container_list", args: {} },
        ],
      },
      { kind: "text", text: "should not run" },
    ]);
    const thebe = createThebeAgent({
      runtime: fake.runtime,
      provider: emptyProvider(),
      maxToolCalls: 1,
    });
    const reply = await thebe.send("list twice");
    expect(reply.text).not.toBe("should not run");
    const toolResults = thebe.messages().filter((m) => m.role === "tool");
    expect(toolResults.length).toBe(2);
    expect(JSON.stringify(toolResults)).not.toContain('"terminate"');
  });

  it("hanging stream reaches terminal via StreamGuard", async () => {
    const fake = createFakeRuntime();
    fake.queueTurns([{ kind: "hang" }]);
    const thebe = createThebeAgent({
      runtime: fake.runtime,
      provider: emptyProvider(),
      ttfbMs: 40,
      idleMs: 1000,
      watchdogMs: 40,
    });
    const start = Date.now();
    await expect(thebe.send("ping")).rejects.toMatchObject({
      status: 504,
      code: "ttfb_timeout",
    });
    expect(Date.now() - start).toBeLessThan(10_000);
    fake.queueTurns([{ kind: "text", text: "recovered" }]);
    expect((await thebe.send("next")).text).toBe("recovered");
  });

  it("resolves and tracks StorageRegistry default FilesProvider for pipeline jobs without static pipeline.files", async () => {
    const folders: Record<string, Record<string, string[]>> = {
      a: { "/dl": ["Dune.2021"], "/media/Movies": [] },
      b: { "/dl": ["Arrival.2016"], "/media/Movies": [] },
    };
    const makeFiles = (id: "a" | "b"): FilesProvider => ({
      service: `ol-${id}`,
      list: vi.fn(async ({ path }) => ({
        total: (folders[id]![path] ?? []).length,
        entries: (folders[id]![path] ?? []).map((name) => ({
          name,
          path: `${path}/${name}`,
          isDirectory: true,
        })),
      })),
      mkdir: vi.fn(async () => {}),
      copy: vi.fn(async ({ destinationDir, names }) => {
        folders[id]![destinationDir] = [
          ...(folders[id]![destinationDir] ?? []),
          ...names,
        ];
        return { taskIds: [`copy-${id}`] };
      }),
      move: vi.fn(),
    });
    const backendA = makeFiles("a");
    const backendB = makeFiles("b");
    let currentDefault: FilesProvider | undefined = backendA;
    let currentList: FilesProvider[] = [backendA, backendB];
    const storage: FilesProviderRegistry = {
      snapshot: () => ({
        providers: currentList,
        ...(currentDefault
          ? {
              defaultProvider: currentDefault,
              defaultId: currentDefault.service,
            }
          : {}),
      }),
    };

    const states = [
      { state: "pending" as const },
      { state: "completed" as const, contentName: "Dune.2021" },
      { state: "completed" as const, contentName: "Arrival.2016" },
      { state: "pending" as const },
      { state: "completed" as const, contentName: "Blade.Runner" },
    ];
    let pollIdx = 0;
    let submitCount = 0;
    const transfer = {
      service: "ol-transfer",
      submit: vi.fn(async () => {
        submitCount += 1;
        return { handle: `h-${submitCount}` };
      }),
      status: vi.fn(
        async () => states[Math.min(pollIdx++, states.length - 1)]!
      ),
    };

    const fake = createFakeRuntime();
    const thebe = createThebeAgent({
      runtime: fake.runtime,
      provider: emptyProvider(),
      pipeline: { storage, transfer },
    });
    await thebe.setSessionFullAccess(
      (await thebe.createSession()).thebeSessionId,
      true
    );

    const parseToolPayload = <T>(msg: { text: string }): T => {
      const match = msg.text.match(
        /<tool_output[^>]*>\n([\s\S]*?)\n<\/tool_output>/
      );
      return JSON.parse(match ? match[1]! : msg.text) as T;
    };

    try {
      // Job 1: acquire while pending, then advance -> places via backendA
      fake.queueTurns([
        {
          kind: "tools",
          calls: [
            {
              name: "pipeline_acquire",
              args: {
                kind: "cloud_transfer",
                title: "Dune",
                transferSource: "https://pan.example/s/1",
                filesSourceDir: "/dl",
                libraryDir: "/media/Movies",
              },
            },
          ],
        },
        { kind: "text", text: "acquired-1" },
      ]);
      await thebe.send("acquire dune");
      const firstToolMsg = thebe
        .messages()
        .filter((m) => m.role === "tool")
        .at(-1)!;
      const job1 = parseToolPayload<{
        jobId: string;
        stage: string;
      }>(firstToolMsg);
      expect(job1.stage).toBe("download");

      fake.queueTurns([
        {
          kind: "tools",
          calls: [{ name: "pipeline_advance", args: { jobId: job1.jobId } }],
        },
        { kind: "text", text: "advanced-1-place" },
      ]);
      await thebe.send("advance dune copy");
      const advance1Msg = thebe
        .messages()
        .filter((m) => m.role === "tool")
        .at(-1)!;
      const advanced1 = parseToolPayload<{ stage: string }>(advance1Msg);
      expect(advanced1.stage).toBe("place");
      expect(backendA.copy).toHaveBeenCalledTimes(1);

      fake.queueTurns([
        {
          kind: "tools",
          calls: [{ name: "pipeline_advance", args: { jobId: job1.jobId } }],
        },
        { kind: "text", text: "advanced-1-done" },
      ]);
      await thebe.send("advance dune scan");
      const done1Msg = thebe
        .messages()
        .filter((m) => m.role === "tool")
        .at(-1)!;
      expect(parseToolPayload<{ stage: string }>(done1Msg).stage).toBe("done");

      // Job 2: switch StorageRegistry default to backendB and verify live placement hits B
      currentDefault = backendB;
      fake.queueTurns([
        {
          kind: "tools",
          calls: [
            {
              name: "pipeline_acquire",
              args: {
                kind: "cloud_transfer",
                title: "Arrival",
                transferSource: "https://pan.example/s/2",
                filesSourceDir: "/dl",
                libraryDir: "/media/Movies",
              },
            },
          ],
        },
        { kind: "text", text: "acquired-2" },
      ]);
      await thebe.send("acquire arrival");
      const job2Msg = thebe
        .messages()
        .filter((m) => m.role === "tool")
        .at(-1)!;
      const job2 = parseToolPayload<{ jobId: string; stage: string }>(job2Msg);
      expect(job2.stage).toBe("place");
      expect(backendB.copy).toHaveBeenCalledTimes(1);
      expect(backendA.copy).toHaveBeenCalledTimes(1);

      fake.queueTurns([
        {
          kind: "tools",
          calls: [{ name: "pipeline_advance", args: { jobId: job2.jobId } }],
        },
        { kind: "text", text: "advanced-2-done" },
      ]);
      await thebe.send("advance arrival scan");
      const done2Msg = thebe
        .messages()
        .filter((m) => m.role === "tool")
        .at(-1)!;
      expect(parseToolPayload<{ stage: string }>(done2Msg).stage).toBe("done");

      // Job 3: start pending, then drop all storage backends -> explicit error on place
      fake.queueTurns([
        {
          kind: "tools",
          calls: [
            {
              name: "pipeline_acquire",
              args: {
                kind: "cloud_transfer",
                title: "Blade Runner",
                transferSource: "https://pan.example/s/3",
                filesSourceDir: "/dl",
                libraryDir: "/media/Movies",
              },
            },
          ],
        },
        { kind: "text", text: "acquired-3" },
      ]);
      await thebe.send("acquire blade runner");
      const job3Msg = thebe
        .messages()
        .filter((m) => m.role === "tool")
        .at(-1)!;
      const job3 = parseToolPayload<{ jobId: string; stage: string }>(job3Msg);
      expect(job3.stage).toBe("download");

      currentDefault = undefined;
      currentList = [];
      fake.queueTurns([
        {
          kind: "tools",
          calls: [{ name: "pipeline_advance", args: { jobId: job3.jobId } }],
        },
        { kind: "text", text: "advanced-3" },
      ]);
      await thebe.send("advance blade runner");
      const advance3Msg = thebe
        .messages()
        .filter((m) => m.role === "tool")
        .at(-1)!;
      const advanced3 = parseToolPayload<{
        stage: string;
        failure?: { reason?: string };
      }>(advance3Msg);
      expect(advanced3.stage).toBe("failed");
      expect(advanced3.failure?.reason).toContain("No storage backend");
    } finally {
      await thebe.quiesce();
    }
  });

  it("preserves promptLocks and nonInteractiveRuns across 409, queueOnly followUp, and idle steer/followUp", async () => {
    let releaseGate!: () => void;
    let gateHit!: () => void;
    let reloadGate: Promise<void> | undefined;
    let releaseReload!: () => void;
    let reloadHit!: () => void;
    const fake = createFakeRuntime();
    const wrappedRuntime: typeof fake.runtime = {
      ...fake.runtime,
      async createSession(opts) {
        const s = await fake.runtime.createSession(opts);
        const origReload = s.reloadResources?.bind(s);
        s.reloadResources = async () => {
          reloadHit?.();
          await reloadGate;
          await origReload?.();
        };
        return s;
      },
      async resumeSession(id, opts) {
        const s = await fake.runtime.resumeSession(id, opts);
        const origReload = s.reloadResources?.bind(s);
        s.reloadResources = async () => {
          reloadHit?.();
          await reloadGate;
          await origReload?.();
        };
        return s;
      },
    };
    const gateProvider: ContainerInfoProvider = {
      ...emptyProvider(),
      listContainers: () =>
        new Promise((resolve) => {
          gateHit?.();
          releaseGate = () => resolve([]);
        }),
    };
    const thebe = createThebeAgent({
      runtime: wrappedRuntime,
      provider: gateProvider,
    });
    try {
      const sessionA = await thebe.createSession({ title: "A" });
      await thebe.setSessionPermissionMode(
        sessionA.thebeSessionId,
        "bypassPermissions"
      );

      // 1) Active nonInteractive run paused on container_list before a write tool
      const entered = new Promise<void>((resolve) => {
        gateHit = resolve;
      });
      fake.queueTurns([
        {
          kind: "tools",
          calls: [
            { name: "container_list", args: {} },
            { name: "write", args: { path: "note.txt", content: "hi" } },
          ],
        },
        { kind: "text", text: "finished-A" },
      ]);
      const runA = thebe.prompt("start non-interactive", {
        thebeSessionId: sessionA.thebeSessionId,
        nonInteractive: true,
      });
      await entered;

      // Active-session 409 (no explicit thebeSessionId -> resolves active sessionA)
      await expect(thebe.prompt("overlap")).rejects.toMatchObject({
        status: 409,
      });
      // Mark resourcesNeedingReload on streaming sessionA for step 3 (!queueOnly pre-streaming lock)
      await thebe.enableResource({
        kind: "skill",
        identity: "lock-test",
        source: "/tmp/lock-test",
        version: "1",
      });
      // queueOnly followUp while A is streaming rejects attachments explicitly rather than dropping them
      await expect(
        thebe.prompt(
          {
            text: "queued with file",
            files: [
              { mediaType: "text/plain", data: "aGk=", filename: "a.txt" },
            ],
          },
          {
            thebeSessionId: sessionA.thebeSessionId,
            mode: "followUp",
          }
        )
      ).rejects.toMatchObject({ status: 409 });

      // queueOnly followUp while A is streaming
      await thebe.prompt("queued note", {
        thebeSessionId: sessionA.thebeSessionId,
        mode: "followUp",
      });

      releaseGate();
      await runA;

      // write tool must still have seen nonInteractiveRuns intact and been denied
      const aMsgs = await thebe.loadMessages(sessionA.thebeSessionId);
      const writeResult = aMsgs.find(
        (m) => m.role === "tool" && m.toolName === "write"
      );
      expect(writeResult?.text).toBe("denied by user");

      // 3) Idle (!queueOnly) steer/followUp holds promptLocks even before streaming starts
      const enteredReload = new Promise<void>((resolve) => {
        reloadHit = resolve;
      });
      reloadGate = new Promise<void>((resolve) => {
        releaseReload = resolve;
      });
      fake.queueTurns([{ kind: "text", text: "idle-followup-done" }]);
      const followUpRun = thebe.prompt("idle followUp", {
        thebeSessionId: sessionA.thebeSessionId,
        mode: "followUp",
      });
      await enteredReload;

      await expect(
        thebe.prompt("concurrent prompt", {
          thebeSessionId: sessionA.thebeSessionId,
        })
      ).rejects.toMatchObject({ status: 409 });

      releaseReload();
      await expect(followUpRun).resolves.toMatchObject({
        text: "idle-followup-done",
      });

      // 2) After runs end cleanly, normal interactive prompt works and respects bypassPermissions
      fake.queueTurns([
        {
          kind: "tools",
          calls: [{ name: "write", args: { path: "ok.txt", content: "ok" } }],
        },
        { kind: "text", text: "interactive-ok" },
      ]);
      await expect(
        thebe.prompt("interactive write", {
          thebeSessionId: sessionA.thebeSessionId,
        })
      ).resolves.toMatchObject({ text: "interactive-ok" });
      const latestWrite = (await thebe.loadMessages(sessionA.thebeSessionId))
        .filter((m) => m.role === "tool" && m.toolName === "write")
        .at(-1);
      expect(latestWrite?.text).not.toBe("denied by user");
    } finally {
      releaseGate?.();
      releaseReload?.();
      await thebe.quiesce();
    }
  });

  it("aborts only the main session on resident pauseForPerson when another session ran later", async () => {
    const fake = createFakeRuntime();
    let release!: () => void;
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    const event = {
      id: "d".repeat(32),
      source: "direct-events",
      kind: "message.created",
      at: "2026-11-12T10:00:00.000Z",
      threads: ["conversation:7"],
      payload: { text: "Check logs" },
      actor: { source: "direct-events", id: "person-2" },
      human: true,
      addressed: "direct" as const,
      channel: {
        source: "direct-events",
        thread: "conversation:7",
        address: { conversationId: "7" },
      },
    };
    const source: Source = {
      id: "direct-events",
      scope: "one conversation",
      assessedKinds: ["message.created"],
      admit: () => "explicit",
      read: async (cursor) => {
        if (cursor) return { triggers: [], cursor };
        await new Promise<void>((resolve) => {
          release = resolve;
          readStarted();
        });
        return { triggers: [event], cursor: "offset-1" };
      },
    };
    const thebe = createThebeAgent({
      runtime: fake.runtime,
      provider: emptyProvider(),
      sourceAdapters: [source],
    });

    let s2Id: string | undefined;
    try {
      await started;
      fake.queueTurns([{ kind: "text", text: "main initialized" }]);
      await thebe.askMainSession("hello");
      const mainInfo = await thebe.getMainSession();

      // Resident turn starts on main session and hangs until interrupted
      fake.queueTurns([{ kind: "hang" }]);
      release();
      await vi.waitFor(async () => {
        const s = await thebe.getMainSession();
        expect(s?.streaming).toBe(true);
      });

      // Another session opens and streams AFTER resident turn began
      const s2 = await thebe.createSession({ title: "unrelated" });
      s2Id = s2.thebeSessionId;
      fake.queueTurns([{ kind: "hang" }]);
      const s2Prompt = thebe
        .prompt("unrelated task", { thebeSessionId: s2Id })
        .catch(() => "s2-aborted");
      await vi.waitFor(async () => {
        const s2Status = (await thebe.sessionStatus()).find(
          (s) => s.thebeSessionId === s2Id
        );
        expect(s2Status?.streaming).toBe(true);
      });

      // Person sends message to main session -> aborts ONLY thebe-main, leaves S2 alive
      fake.queueTurns([{ kind: "text", text: "person response" }]);
      const outcome = await Promise.race([
        thebe.askMainSession("interrupt background"),
        new Promise<"timed-out">((resolve) =>
          setTimeout(() => resolve("timed-out"), 300)
        ),
      ]);
      expect(outcome).toMatchObject({ text: "person response" });
      const s2After = (await thebe.sessionStatus()).find(
        (s) => s.thebeSessionId === s2Id
      );
      expect(s2After?.streaming).toBe(true);
      expect(mainInfo?.thebeSessionId).toBe("thebe-main");
      await thebe.interrupt(s2Id);
      await s2Prompt;
    } finally {
      release();
      await thebe.interrupt("thebe-main").catch(() => {});
      if (s2Id) await thebe.interrupt(s2Id).catch(() => {});
      await thebe.quiesce();
    }
  });

  it("single-flights cold openSession, keeps readMessages non-disruptive, and skips promptLocks during idle reap", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-c04-"));
    const fake = createFakeRuntime();
    const first = createThebeAgent({
      runtime: fake.runtime,
      provider: emptyProvider(),
      agentStoreDir: dir,
    });
    const created = await first.createSession({ title: "cold" });
    fake.queueTurns([{ kind: "text", text: "saved reply" }]);
    await first.prompt("saved question", {
      thebeSessionId: created.thebeSessionId,
    });
    await first.quiesce();
    await fake.runtime.unquiesce();

    // Cold Core: gate resumeSession to verify concurrent openSession deduplicates to 1 call,
    // and cold readMessages passes no MCP/tools without breaking an active handle.
    let releaseResume!: () => void;
    let resumeEntered!: () => void;
    const resumeCalls: Array<Record<string, unknown>> = [];
    const disposedHandles: number[] = [];
    let nextHandle = 0;
    let gateResume = false;
    let releaseReload!: () => void;
    let reloadEntered!: () => void;
    let gateReload = false;
    let releaseContainer!: () => void;
    let containerEntered!: () => void;
    let gateContainer = false;

    const trackedRuntime: typeof fake.runtime = {
      ...fake.runtime,
      async resumeSession(runtimeSessionId, opts) {
        resumeCalls.push(opts as unknown as Record<string, unknown>);
        const idNum = ++nextHandle;
        if (gateResume) {
          resumeEntered?.();
          await new Promise<void>((resolve) => {
            releaseResume = resolve;
          });
        }
        const s = await fake.runtime.resumeSession(runtimeSessionId, opts);
        const origDispose = s.dispose.bind(s);
        const origReload = s.reloadResources?.bind(s);
        return {
          ...s,
          dispose() {
            disposedHandles.push(idNum);
            origDispose();
          },
          async reloadResources() {
            if (gateReload) {
              reloadEntered?.();
              await new Promise<void>((resolve) => {
                releaseReload = resolve;
              });
            }
            await origReload?.();
          },
        };
      },
    };

    const second = createThebeAgent({
      runtime: trackedRuntime,
      provider: {
        ...emptyProvider(),
        listContainers: () =>
          gateContainer
            ? new Promise((resolve) => {
                containerEntered?.();
                releaseContainer = () => resolve([]);
              })
            : Promise.resolve([]),
      },
      agentStoreDir: dir,
      sessionIdleTimeoutMs: 0,
      now: () => new Date(Date.now() - 60_000),
    });

    try {
      // Cold readMessages uses stripped options (no MCP/customTools) before any handle is open.
      const initialHistory = await second.loadMessages(created.thebeSessionId);
      expect(initialHistory.some((m) => m.text === "saved reply")).toBe(true);
      expect(resumeCalls).toHaveLength(1);
      expect(resumeCalls[0]).toMatchObject({
        customTools: [],
        builtinTools: [],
      });
      expect(resumeCalls[0]?.mcp).toBeUndefined();
      expect(disposedHandles).toEqual([1]);

      // Concurrent cold openSession + readMessages must only resume once and never dispose handle #2.
      gateResume = true;
      const entered = new Promise<void>((resolve) => {
        resumeEntered = resolve;
      });
      const openA = second.resume(created.thebeSessionId);
      await entered;
      const openB = second.getThinkingInfo(created.thebeSessionId);
      const readWhileOpening = second.loadMessages(created.thebeSessionId);

      expect(resumeCalls).toHaveLength(2);
      gateResume = false;
      releaseResume();
      await Promise.all([openA, openB, readWhileOpening]);
      expect(resumeCalls).toHaveLength(2);
      expect(disposedHandles).toEqual([1]);

      // Active session readMessages reads cached handle cleanly without resume/dispose.
      await expect(
        second.loadMessages(created.thebeSessionId)
      ).resolves.toEqual(initialHistory);
      expect(resumeCalls).toHaveLength(2);
      expect(disposedHandles).toEqual([1]);

      // Queue reload while session is streaming so next idle prompt enters reloadResources pre-streaming.
      gateContainer = true;
      const hitContainer = new Promise<void>((resolve) => {
        containerEntered = resolve;
      });
      fake.queueTurns([
        { kind: "tools", calls: [{ name: "container_list", args: {} }] },
        { kind: "text", text: "listed" },
      ]);
      const prepRun = second.prompt("queue reload", {
        thebeSessionId: created.thebeSessionId,
      });
      await hitContainer;
      await second.enableResource({
        kind: "skill",
        identity: "reap-guard",
        source: "/tmp/reap-guard",
        version: "1",
      });
      gateContainer = false;
      releaseContainer();
      await prepRun;

      gateReload = true;
      const hitReload = new Promise<void>((resolve) => {
        reloadEntered = resolve;
      });
      fake.queueTurns([{ kind: "text", text: "after reload" }]);
      const promptRun = second.prompt("run during reap check", {
        thebeSessionId: created.thebeSessionId,
      });
      await hitReload;

      expect(await second.reapIdleSessions(1)).toEqual({ reaped: 0 });
      expect(disposedHandles).toEqual([1]);

      gateReload = false;
      releaseReload();
      await expect(promptRun).resolves.toMatchObject({ text: "after reload" });
    } finally {
      releaseResume?.();
      releaseContainer?.();
      releaseReload?.();
      await second.quiesce();
    }
  });
});

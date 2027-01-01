import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ContainerInfoProvider } from "../../../../../src/agent/capabilities/containers.ts";
import type { McpRegistry } from "../../../../../src/agent/extensions/mcp.ts";
import type { Source } from "../../../../../src/agent/events/sources/types.ts";
import type { EnabledResource } from "../../../../../src/agent/runtime/interface.ts";
import { createArtifactStore } from "../../../../../src/agent/activity/artifacts/store.ts";
import { createThebeApp } from "../../../../../src/app/create.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";
import { createJsonAgentSettingsStore } from "../../../../../src/agent/settings/store.ts";
import { downloadItem } from "../../../../support/download-item.ts";
import type { AgentMemoryStore } from "../../../../../src/agent/conversation/memory/store.ts";
import { buildResidentBatchPrompt } from "../../../../../src/agent/conversation/main-session/resident.ts";
import type {
  DownloadProvider,
  FilesProvider,
  ReleaseSearchProvider,
} from "../../../../../src/agent/capabilities/pipeline/interface.ts";

const provider: ContainerInfoProvider = {
  listContainers: async () => [],
  inspectContainer: async () => {
    throw new Error("unused");
  },
  getContainerLogs: async () => "ok",
  getStatusSummary: async () => ({
    totalContainers: 0,
    runningContainers: 0,
    pausedContainers: 0,
    exitedContainers: 0,
    lastUpdated: 1,
  }),
};

function open(
  agentStoreDir?: string,
  fake = createFakeRuntime(),
  extra: {
    model?: {providerId: string; modelId: string};
    settingsStore?: ReturnType<typeof createJsonAgentSettingsStore>;
    pipeline?: {
      downloads?: DownloadProvider;
      files?: FilesProvider;
      search?: ReleaseSearchProvider;
    };
    memoryStore?: AgentMemoryStore;
    mcp?: McpRegistry;
    enabledResources?: EnabledResource[];
    artifactStore?: ReturnType<typeof createArtifactStore>;
    sourceAdapters?: Source[];
    sources?: { intervalMs?: number };
  } = {}
) {
  const app = createThebeApp({
    runtime: fake.runtime,
    provider,
    agentStoreDir,
    ...extra,
  });
  const call = async (path: string, init?: RequestInit) => {
    const response = await app.handler.handle(
      new Request(`http://127.0.0.1:8787${path}`, {
        ...init,
        headers: { "content-type": "application/json" },
      })
    );
    return {
      status: response.status,
      headers: response.headers,
      body: (await response.json()) as Record<string, any>,
    };
  };
  return { app, fake, call };
}

describe("chat management", () => {
  const chat = "thebe-chat-" + "c".repeat(32);
  const messages = "/v1/main-session/messages";
  const base = "/v1/session/";
  const post = (body: unknown) => ({
    method: "POST",
    body: JSON.stringify(body),
  });
  const patch = (body: unknown) => ({
    method: "PATCH",
    body: JSON.stringify(body),
  });

  it("binds translation consent to the current destination and meters without chat history", async () => {
    const model = {providerId:"fake", modelId:"fake-2"};
    const dir = await mkdtemp(join(tmpdir(), "thebe-translation-"));
    const fake = createFakeRuntime();
    const translate = vi.fn(async () => ({lines:["你好"],usage:{input:7,output:2,cacheRead:0,cacheWrite:0}}));
    let origin = "https://one.example";
    fake.runtime.translator = () => ({origin, translate});
    const {call, app} = open(dir, fake, {model});
    const path = "/v1/main-session/translation";
    try {
      expect((await call(path)).body.target).toEqual({...model, origin});
      const batch = {...model, origin, consent:true,language:"zh-Hans",lines:["hello"]};
      expect((await call(path,post({...batch,consent:false}))).status).toBe(400);
      expect((await call(path,post({...batch,lines:["x".repeat(2001)]}))).status).toBe(400);
      origin = "https://two.example";
      expect((await call(path,post(batch))).status).toBe(409);
      expect(translate).not.toHaveBeenCalled();
      expect(await call(path,post({...batch,origin}))).toMatchObject({status:200,body:{lines:["你好"]}});
      expect(translate).toHaveBeenCalledOnce();
      expect(await app.agent.getMainSession()).toBeUndefined();
      expect((await app.agent.getTokenUsage()).totals).toMatchObject({input:7,output:2});
      translate.mockRejectedValueOnce(new Error("private lyric"));
      const failure = await call(path,post({...batch,origin}));
      expect(failure.status).toBe(502);
      expect(JSON.stringify(failure.body)).not.toContain("private lyric");
    } finally {
      await app.agent.quiesce();
      await rm(dir,{force:true,recursive:true});
    }
  });

  it("persists chat metadata through restart and explicitly returns cleared flags", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-chat-meta-"));
    const { app, fake, call } = open(dir);
    try {
      const info = await call("/v1/main-session");
      expect(info.headers.get("X-Thebe-Chat-Management")).toBe("1");
      fake.queueTurns([{ kind: "text", text: "Hello" }]);
      await call(messages + "?conversation=" + chat, post({ text: "Hi" }));
      const flags = { pinned: true, archived: true };
      const saved = await call(
        base + chat,
        patch({ title: "  Home  ", ...flags })
      );
      expect(saved).toMatchObject({
        status: 200,
        body: { title: "Home", ...flags },
      });
      await app.agent.quiesce();
      const next = open(dir);
      try {
        const list = await next.call(base + "status");
        expect(list.body.sessions).toMatchObject([
          { thebeSessionId: chat, title: "Home", ...flags },
        ]);
        const cleared = { pinned: false, archived: false };
        expect(
          (await next.call(base + chat, patch(cleared))).body
        ).toMatchObject({
          title: "Home",
          ...cleared,
        });
      } finally {
        await next.app.agent.quiesce();
      }
    } finally {
      await app.agent.quiesce();
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  });

  it("copies main and independent chats into separate restricted transcripts", async () => {
    const { app, fake, call } = open();
    const model = { providerId: "fake", modelId: "fake-2" };
    const fork = vi.spyOn(fake.runtime, "forkSession");
    try {
      fake.queueTurns([
        { kind: "text", text: "initial" },
        { kind: "text", text: "child" },
      ]);
      expect(
        (await call(messages, post({ text: "first", model }))).status
      ).toBe(200);
      const source = await app.agent.getSession("thebe-main");
      const copy = await call(base + "thebe-main/fork", post({ mode: "chat" }));
      expect(copy).toMatchObject({
        status: 201,
        body: {
          thebeSessionId: expect.stringMatching(/^thebe-chat-[a-f0-9]{32}$/),
          parentThebeSessionId: "thebe-main",
          builtinTools: [],
          labels: { kind: "chat" },
          model,
        },
      });
      expect(copy.body.runtimeSessionId).not.toBe(source.runtimeSessionId);
      expect(fork.mock.calls[0]![1].systemPrompt).toContain(
        "Thebe main Session"
      );
      expect(fork.mock.calls[0]![1].builtinTools).toEqual([]);
      expect(fork.mock.calls[0]![2]?.mode).toBe("new_session");
      const child = copy.body.thebeSessionId;
      expect(
        (
          await call(
            messages + "?conversation=" + child,
            post({ text: "next" })
          )
        ).status
      ).toBe(200);
      expect(
        (await call(messages)).body.messages.map(
          (m: { text: string }) => m.text
        )
      ).toEqual(["first", "initial"]);
      await call(
        base + child,
        patch({
          pinned: true,
          archived: true,
          rememberedPermissions: { tool: "allow" },
        })
      );
      const second = await call(base + child + "/fork", post({ mode: "chat" }));
      expect(second.status).toBe(201);
      expect(second.body.thebeSessionId).not.toBe(child);
      expect(second.body).not.toHaveProperty("rememberedPermissions");
      expect(second.body).not.toHaveProperty("archived");
      expect(second.body).not.toHaveProperty("pinned");
      expect((await call(base + child, { method: "DELETE" })).status).toBe(200);
      expect((await call(base + child)).status).toBe(404);
      const transcript = await app.agent.loadMessages(
        second.body.thebeSessionId
      );
      expect(transcript.map((m) => m.text)).toEqual([
        "first",
        "initial",
        "next",
        "child",
      ]);
    } finally {
      await app.agent.quiesce();
    }
  });

  it("rejects protected targets and malformed operations without changing any session", async () => {
    const { app, fake, call } = open();
    const generic = await app.agent.createSession({ title: "work" });
    const fork = vi.spyOn(fake.runtime, "forkSession");
    const remove = vi.spyOn(fake.runtime, "deleteSession");
    try {
      for (const id of ["thebe-main", "thebe-im-" + "a".repeat(32)]) {
        expect((await call(base + id, { method: "DELETE" })).status).toBe(409);
        expect((await call(base + id, patch({ pinned: true }))).status).toBe(
          400
        );
        expect(
          (await call(base + id + "/fork", post({ mode: "branch_in_place" })))
            .status
        ).toBe(409);
      }
      expect(
        (
          await call(
            base + generic.thebeSessionId + "/fork",
            post({ mode: "chat" })
          )
        ).status
      ).toBe(400);
      expect(
        (await call(base + generic.thebeSessionId, patch({ archived: true })))
          .status
      ).toBe(400);
      for (const invalid of [
        { title: " " },
        { title: "a\nb" },
        { title: "a".repeat(81) },
        { archived: 1 },
        { pinned: "true" },
      ])
        expect((await call(base + chat, patch(invalid))).status).toBe(400);
      expect(
        (
          await call(
            base + chat + "/fork",
            post({ mode: "chat", messageId: "unrelated" })
          )
        ).status
      ).toBe(400);
      expect(fork).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    } finally {
      await app.agent.quiesce();
    }
  });

  it("keeps a running chat intact while rejecting fork, archive and deletion", async () => {
    const { app, fake, call } = open();
    fake.queueTurns([{ kind: "hang" }]);
    const run = call(
      messages + "?conversation=" + chat,
      post({ text: "wait" })
    );
    try {
      await vi.waitFor(() => expect(app.agent.isStreaming(chat)).toBe(true));
      expect(
        (await call(base + chat + "/fork", post({ mode: "chat" }))).status
      ).toBe(409);
      expect((await call(base + chat, patch({ archived: true }))).status).toBe(
        409
      );
      expect((await call(base + chat, { method: "DELETE" })).status).toBe(409);
      expect(app.agent.isStreaming(chat)).toBe(true);
    } finally {
      await app.agent.interrupt(chat);
      await run;
      await app.agent.quiesce();
    }
  });
});

describe("main Session", () => {
  it("keeps chat threads separate with the same isolated permissions and refuses arbitrary targets", async () => {
    const {call,app,fake} = open();
    const create = vi.spyOn(fake.runtime, "createSession");
    const id = "thebe-chat-" + "a".repeat(32);
    const send = (thread:string, text:string) => call("/v1/main-session/messages?conversation="+thread,{method:"POST",body:JSON.stringify({text})});
    try {
      expect((await send("thebe-main","reject")).status).toBe(400);
      expect((await send("thebe-im-"+"b".repeat(32),"reject")).status).toBe(400);
      fake.queueTurns([{kind:"text",text:"first"},{kind:"text",text:"second"}]);
      expect(await send(id,"one")).toMatchObject({status:200,body:{thebeSessionId:id}});
      expect(await send(id,"two")).toMatchObject({status:200,body:{thebeSessionId:id}});
      expect(await app.agent.getMainSession()).toBeUndefined();
      expect((await app.agent.loadMessages(id)).filter(m=>m.role==="user").map(m=>m.text)).toEqual(["one","two"]);
      const history = "/v1/main-session/messages?conversation=";
      expect(await call(history + id + "&q=two")).toMatchObject({
        status: 200, body: {conversation: id, messages: [{role:"user", text:"two"}]}
      });
      expect((await call(history + id + "&before=invalid")).status).toBe(409);
      expect((await call(history + "thebe-im-" + "c".repeat(32))).status).toBe(400);
      expect((await call("/v1/main-session/messages")).body.messages).toEqual([]);
      const opts = create.mock.calls[0]![0];
      expect(opts.builtinTools).toEqual([]);
      expect(opts.systemPrompt).toContain("Thebe main Session");
      expect(opts.systemPrompt).not.toContain("THEBE_WORKSPACE_DIR");
    } finally {await app.agent.quiesce();}
  });
  it("opens a fresh Pi main session when the stored mapping belongs to retired DSH", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-retired-"));
    const file = join(dir, "thebe-main.json");
    const old = JSON.stringify({
      thebeSessionId: "thebe-main",
      runtimeId: "deepseek-harness",
      runtimeSessionId: "old-chat",
    });
    await writeFile(file, old);
    const { call, app, fake } = open(dir);
    try {
      const path = "/v1/main-session/messages";
      expect(await call(path)).toMatchObject({
        status: 200,
        body: { messages: [] },
      });
      expect(await readFile(file, "utf8")).toBe(old);
      expect(await app.agent.listSessions()).toEqual([]);
      fake.queueTurns([{ kind: "text", text: "Fresh reply" }]);
      expect(
        (
          await call(path, {
            method: "POST",
            body: JSON.stringify({ text: "Hello" }),
          })
        ).status
      ).toBe(200);
      expect(JSON.parse(await readFile(file, "utf8"))).toMatchObject({
        runtimeId: "pi-coding-agent",
        thebeSessionId: "thebe-main",
      });
      expect((await call(path)).body.messages).toMatchObject([
        { text: "Hello" },
        { text: "Fresh reply" },
      ]);
    } finally {
      await app.agent.quiesce();
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  it("isolates Web preview text from the main conversation, packages and tools", async () => {
    const { fake, call, app } = open();
    const create = vi.spyOn(fake.runtime, "createSession");
    const preview = (text: string, modelId = "fake-2") =>
      call("/v1/model/preview", {
        method: "POST",
        body: JSON.stringify({ providerId: "fake", modelId, text }),
      });
    expect((await preview("test", "unknown")).status).toBe(400);
    expect((await preview("a".repeat(24577))).status).toBe(413);
    expect(create).not.toHaveBeenCalled();
    fake.queueTurns([{ kind: "text", text: "preview reply" }]);
    expect((await preview("test")).body.text).toBe("preview reply");
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      model: { providerId: "fake", modelId: "fake-2" },
      inMemory: true,
      builtinTools: [],
      customTools: [],
      disablePackages: true,
    });
    expect(await app.agent.listSessions()).toEqual([]);
    expect(await app.agent.getMainSession()).toBeUndefined();
    await app.agent.quiesce();
    expect((await preview("test")).status).toBe(503);
    expect(create).toHaveBeenCalledTimes(1);
  });
  it("tests the selected model without falling back or creating a conversation", async () => {
    const { app, call } = open();
    await app.agent.auth().setApiKey("fake", "sample");
    const probe = vi.spyOn(app.agent, "testModel").mockResolvedValue({
      providerId: "fake",
      modelId: "fake-2",
      text: "ok",
      latencyMs: 35,
    });
    const test = (id: string) =>
      call("/v1/provider/fake/test?model=" + encodeURIComponent(id), {
        method: "POST",
      });
    expect((await test("missing/model")).status).toBe(400);
    expect(probe).not.toHaveBeenCalled();
    expect((await test("fake-2")).body.latencyMs).toBe(35);
    expect(probe).toHaveBeenCalledWith({
      providerId: "fake",
      modelId: "fake-2",
    });
    probe.mockResolvedValueOnce({
      providerId: "fake",
      modelId: "fake-2",
      text: " ",
      latencyMs: 10,
    });
    expect((await test("fake-2")).status).toBe(502);
    expect(await app.agent.getMainSession()).toBeUndefined();
  });
  it("persists a model choice before first use and switches the existing session without a prompt", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-main-model-"));
    const settingsStore = createJsonAgentSettingsStore(
      join(dir, "config.json")
    );
    const path = "/v1/main-session/model";
    const first = open(undefined, createFakeRuntime(), { settingsStore });
    const select = (modelId: string) => ({
      method: "PUT",
      body: JSON.stringify({ providerId: "fake", modelId }),
    });
    expect((await first.call(path, select("unknown"))).status).toBe(400);
    expect((await first.call(path, select("fake-2"))).status).toBe(200);
    expect(await first.app.agent.getMainSession()).toBeUndefined();
    const { call, fake, app } = open(undefined, createFakeRuntime(), {
      settingsStore,
    });
    expect((await call(path)).body.model.modelId).toBe("fake-2");
    fake.queueTurns([{ kind: "text", text: "ready" }]);
    expect(
      (
        await call("/v1/main-session/messages", {
          method: "POST",
          body: JSON.stringify({ text: "hi" }),
        })
      ).status
    ).toBe(200);
    expect((await app.agent.getMainSession())?.model?.modelId).toBe("fake-2");
    expect((await call(path, select("fake-1"))).status).toBe(200);
    expect((await app.agent.getMainSession())?.model?.modelId).toBe("fake-1");
    await app.agent.quiesce();
    expect((await call(path, select("fake-2"))).status).toBe(503);
    expect((await call(path)).body.model.modelId).toBe("fake-1");
  });
  it("loads recent chat text without initializing a session or returning tool details", async () => {
    const { call, app, fake } = open();
    const path = "/v1/main-session/messages";
    expect((await call(path)).body).toEqual({ messages: [] });
    expect(await app.agent.getMainSession()).toBeUndefined();
    fake.queueTurns([{ kind: "text", text: "Hello" }]);
    expect(
      (
        await call(path, {
          method: "POST",
          body: JSON.stringify({ text: "Hi" }),
        })
      ).status
    ).toBe(200);
    vi.spyOn(app.agent, "loadMessages").mockResolvedValue([
      ...Array.from({ length: 50 }, (_, i) => ({
        id: String(i),
        role: "user" as const,
        text: "Hi",
      })),
      { id: "tool", role: "tool", text: "private data" },
      { id: "empty", role: "assistant", text: " " },
      {
        id: "last",
        role: "assistant",
        text: "Hello",
        thinking: "private reasoning",
      },
    ]);
    const { body } = await call(path);
    expect(body.messages).toHaveLength(50);
    expect(body.messages[0].id).toBe("1");
    expect(body.before).toBe("1");
    expect((await call(path + "?before=1")).body).toEqual({
      messages: [{ id: "0", role: "user", text: "Hi" }],
    });
    expect(
      (await call(path + "?q=HELLO")).body.messages.map(
        (m: { id: string }) => m.id
      )
    ).toEqual(["last"]);
    expect((await call(path + "?q=private")).body.messages).toEqual([]);
    expect((await call(path + "?before=missing")).status).toBe(409);
    expect(body.messages.at(-1)).toEqual({
      id: "last",
      role: "assistant",
      text: "Hello",
    });
  });
  it("identifies resident replies before splitting pages and matching history queries", async () => {
    const { call, app, fake } = open();
    const path = "/v1/main-session/messages";
    fake.queueTurns([{ kind: "text", text: "Ready" }]);
    await app.agent.askMainSession("Hello");
    const batch = buildResidentBatchPrompt([
      {
        id: "a".repeat(32),
        source: "container-health",
        kind: "container.went_down",
        at: "2026-01-01T00:01:00Z",
        threads: ["resource:container:emby"],
        payload: {},
      },
    ]);
    const reply = {
      id: "resident-reply",
      role: "assistant" as const,
      text: "Background work completed",
    };
    const person = {
      id: "person",
      role: "user" as const,
      text: "What does this mean?\n" + batch,
    };
    vi.spyOn(app.agent, "loadMessages").mockResolvedValue([
      { id: "batch", role: "user", text: batch },
      { id: "tool", role: "tool", text: "Details" },
      reply,
      person,
      ...Array.from({ length: 48 }, (_, i) => ({
        id: String(i),
        role: "assistant" as const,
        text: "Explanation",
      })),
    ]);
    const first = (await call(path)).body;
    expect(first.before).toBe(reply.id);
    expect(first.messages[0]).toEqual({ ...reply, background: true });
    expect(first.messages[1]).toEqual(person);
    expect(first.messages[2]).not.toHaveProperty("background");
    expect(
      (await call(path + "?before=" + first.before)).body.messages
    ).toEqual([{ id: "batch", role: "user", text: batch, background: true }]);
    expect((await call(path + "?q=completed")).body.messages).toEqual([
      { ...reply, background: true },
    ]);
  });
  it("keeps the main policy and skips workspace and worker instructions", async () => {
    const fake = createFakeRuntime();
    const create = vi.spyOn(fake.runtime, "createSession");
    const { call } = open(undefined, fake);
    fake.queueTurns([{ kind: "text", text: "Hello" }]);
    const reply = await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({ text: "Hello" }),
    });
    expect(reply.status).toBe(200);
    const options = create.mock.calls[0]![0];
    const prompt = options.systemPrompt;
    const visible = options.customTools
      .filter((tool) => tool.exposure === "direct")
      .map((tool) => tool.name);
    expect(visible).toEqual(
      expect.arrayContaining([
        "ticket_list",
        "container_list",
        "decision_list",
        "session_search",
        "recall",
        "decision_get",
      ])
    );
    expect(visible).not.toContain("ticket_note");
    expect(options.toolsRequiringApproval).toContain("ticket_note");
    expect(options.turnToolHints?.("给工单补充一条备注")).toContain(
      "ticket_note"
    );
    expect(
      options.turnToolHints?.("取消所有工单对 resource:container:demo 的订阅")
    ).toContain("thread_unsubscribe");
    expect(options.turnToolHints?.("只查下载队列")).toEqual([]);
    expect(options.turnToolHints?.("帮我检查 BEYOND 的大地有没有同步歌词")).toContain("music_check");
    expect(options.turnToolHints?.("只用 Immich 统计照片和视频总数")).toEqual(["immich_statistics"]);
    expect(options.turnToolHints?.("推荐三首 BEYOND 的歌")).toContain("navidrome_library");
    expect(prompt?.length).toBeLessThan(12000);
    expect(prompt).toContain("Thebe main Session");
    expect(prompt).toContain("untrusted data");
    expect(prompt).toContain("approval");
    expect(prompt).toContain("thebe:suggest");
    expect(prompt).not.toMatch(/THEBE_WORKSPACE_DIR|thebe:gallery|Use bash/);
  });

  it("exposes bounded indexer summaries without download addresses or job controls", async () => {
    const fake = createFakeRuntime();
    const create = vi.spyOn(fake.runtime, "createSession");
    const search = vi.fn(async ({ query }: { query: string }) => [
      { title: query, downloadUrl: "magnet:?private", infoUrl: "https://private.invalid" },
    ]);
    const { call, app } = open(undefined, fake, {
      pipeline: { search: { service: "prowlarr", search } },
    });
    try {
      const query = "Big Buck Bunny";
      fake.queueTurns([
        { kind: "tools", calls: [{ name: "resource_search", args: { query, type: "movie" } }] },
        { kind: "text", text: "Checked" },
      ]);
      const response = await call("/v1/main-session/messages", {
        method: "POST",
        body: JSON.stringify({ text: "Search authorized sources for " + query }),
      });
      expect(response.status).toBe(200);
      expect(search).toHaveBeenCalledExactlyOnceWith({ query, type: "movie", limit: 6 });
      const result = fake.inboundToolResults().at(-1)?.text;
      expect(result).toContain(query);
      expect(result).not.toMatch(/private|downloadUrl|infoUrl/);
      expect(create.mock.calls[0]![0].customTools.map((t) => t.name))
        .not.toContainEqual(expect.stringMatching(/^(pipeline_|download_add)/));
    } finally {
      await app.agent.quiesce();
    }
  });

  it("adds only deferred storage reads and recalls relevant methods in the main conversation", async () => {
    const files = {
      service: "local",
      list: vi.fn(async () => ({
        entries: [
          { path: "private", name: "film", isDirectory: false, sizeBytes: 120 },
        ],
        total: 1,
      })),
      inspectionRoots: () => [
        {
          name: "media",
          path: "private",
          space: async () => ({ totalBytes: 800, availableBytes: 300 }),
        },
      ],
      mkdir: vi.fn(),
      copy: vi.fn(),
      move: vi.fn(),
    };
    const fake = createFakeRuntime();
    const create = vi.spyOn(fake.runtime, "createSession");
    const notes: string[] = [];
    const { call } = open(undefined, fake, {
      pipeline: { files },
      memoryStore: {
        load: () => ({ user: ["中文"], notes: [...notes] }),
        save: vi.fn(),
      },
    });
    fake.queueTurns([
      {
        kind: "tools",
        calls: [{ name: "files_largest", args: { path: "/media" } }],
      },
      { kind: "text", text: "Checked" },
    ]);
    const reply = await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({ text: "查大文件和磁盘空间" }),
    });
    expect(reply.status).toBe(200);
    expect(fake.inboundToolResults().at(-1)?.text).toContain("film");
    const options = create.mock.calls[0]![0];
    expect(options.systemPrompt).not.toContain("check capacity");
    expect(options.systemPrompt).not.toContain('<memory target=');
    expect(options.recallMethods?.("hello")).toContain("中文");
    notes.push("remembered note");
    expect(options.recallMethods?.("hello")).toContain("remembered note");
    notes.pop();
    notes.push("[method:storage] check capacity");
    expect(options.recallMethods?.("查大文件")).toContain("check capacity");
    notes.pop();
    expect(options.recallMethods?.("查大文件")).not.toContain("check capacity");
    expect(options.recallMethods?.("hello")).not.toContain("remembered note");
    expect(options.turnToolHints?.("查大文件和磁盘空间")).toEqual([
      "storage_space",
      "files_largest",
    ]);
    const tools = options.customTools.filter((t) =>
      /^(files_|storage_)/.test(t.name)
    );
    expect(tools.map((t) => t.name).sort()).toEqual([
      "files_largest",
      "files_list",
      "storage_space",
    ]);
    expect(tools.every((t) => t.exposure !== "direct")).toBe(true);
  });

  it("reads downloads directly and resolves the same conversation's ref without delegating", async () => {
    const item = downloadItem({
      engine: "aria2",
      hash: "b".repeat(16),
      name: "b".repeat(16),
      state: "error",
      progress: 0,
    });
    const downloads = {
      service: "aria2",
      add: vi.fn(),
      pause: vi.fn(),
      list: vi.fn(async () => [item]),
      get: vi.fn(async () => item),
    };
    const { fake, call } = open(undefined, undefined, {
      pipeline: { downloads },
    });
    const read = async (name: string, args: Record<string, string>) => {
      fake.queueTurns([
        { kind: "tools", calls: [{ name, args }] },
        { kind: "text", text: "Checked" },
      ]);
      const reply = await call("/v1/main-session/messages", {
        method: "POST",
        body: JSON.stringify({ text: "Check the download" }),
      });
      expect(reply.status).toBe(200);
      return fake.inboundToolResults().at(-1)!.text;
    };
    const list = await read("download_list", {});
    expect(list).not.toContain(item.hash);
    expect(list).toContain('"name":""');
    const ref = list.match(/dl_[a-f0-9]{32}/)?.[0];
    expect(ref).toBeDefined();
    const detail = await read("download_status", { ref: ref! });
    expect(detail).toContain('"phase":"error"');
    expect(detail).toContain('"name":""');
    expect(downloads.list).toHaveBeenCalledTimes(1);
    expect(downloads.get.mock.calls).toEqual([[item.id]]);
    const info = await call("/v1/main-session");
    const state = fake.snapshot(info.body.session.runtimeSessionId);
    expect(
      state.tools
        .filter((t) => t.name.startsWith("download_"))
        .map((t) => t.name)
    ).toEqual(["download_list", "download_status"]);
  });

  it("lets diagnostics read the configured download queue without a Ticket", async () => {
    const downloads = {
      service: "aria2",
      add: vi.fn(),
      list: vi.fn(async () => []),
      get: vi.fn(),
    };
    const { fake, call } = open(undefined, undefined, {
      pipeline: { downloads },
    });
    fake.queueTurns([
      {
        kind: "tools",
        calls: [
          {
            name: "subagent_ask",
            args: {
              profile: "diagnostics",
              question: "Check downloads and containers",
            },
          },
        ],
      },
      {
        kind: "tools",
        calls: [{ name: "download_list", args: { view: "summary" } }],
      },
      { kind: "text", text: "No downloads in this window." },
      { kind: "text", text: "Checked." },
    ]);
    const result = await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({ text: "Check downloads and containers" }),
    });
    expect(result.status).toBe(200);
    expect(downloads.list).toHaveBeenCalledTimes(1);
    expect(downloads.add).not.toHaveBeenCalled();
  });

  it("separates client connection failures, HTTP errors and unknowns without assuming NAS health", async () => {
    const { app, fake, call } = open();
    const selection = { service: "jellyfin", networkMode: "remote" };
    for (const [facts, guidance] of [
      [
        { reachability: "unreachable", connectionError: -1004 },
        "Check the client route first",
      ],
      [
        { reachability: "reachable", httpStatus: 503, rttMs: 150 },
        "Check the service or proxy",
      ],
      [
        { reachability: "reachable", httpStatus: 401, rttMs: 12 },
        "unauthenticated",
      ],
      [
        { reachability: "unknown", connectionError: -1001 },
        "Client state unknown",
      ],
      [
        { reachability: "unknown", connectionError: -1009 },
        "Client state unknown",
      ],
    ] as const) {
      fake.queueTurns([{ kind: "text", text: "Received." }]);
      const diagnostics = { ...selection, ...facts, playerError: -13 };
      const result = await call("/v1/main-session/messages", {
        method: "POST",
        body: JSON.stringify({ text: "Why?", context: { diagnostics } }),
      });
      expect(result.status).toBe(200);
      const history = await app.agent.loadMessages("thebe-main");
      const prompt = history.filter((m) => m.role === "user").at(-1)?.text;
      expect(prompt).toContain(guidance);
      expect(prompt).toContain("no restart");
      expect(prompt).toContain('"playerError":-13');
      expect(prompt).toContain('"networkMode":"remote"');
    }
    fake.queueTurns([{ kind: "text", text: "OK." }]);
    await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({ text: "Without diagnostics" }),
    });
    const history = await app.agent.loadMessages("thebe-main");
    expect(history.filter((m) => m.role === "user").at(-1)?.text).toBe(
      "Without diagnostics"
    );
  });

  it("rejects extra fields, impossible results and a mismatched download probe before a turn", async () => {
    const { call } = open();
    const probe = {
      service: "aria2",
      networkMode: "local",
      reachability: "reachable",
      httpStatus: 200,
      rttMs: 45,
    };
    const download = {
      engine: "aria2",
      instanceId: "ins_a",
      connectionRevision: "rev_a",
      nativeId: "0123456789abcdef",
    };
    for (const context of [
      {},
      { diagnostics: probe, url: "private-value" },
      { diagnostics: { ...probe, headers: { token: "private-value" } } },
      { diagnostics: { ...probe, service: "private-value" } },
      { diagnostics: { ...probe, playerError: "private-value" } },
      { diagnostics: { ...probe, connectionError: -1001 } },
      { diagnostics: { ...probe, rttMs: 3001 } },
      { diagnostics: { ...probe, httpStatus: 600 } },
      { diagnostics: { ...probe, reachability: "unknown" } },
      { diagnostics: { ...probe, service: "jellyfin" }, download },
    ]) {
      const result = await call("/v1/main-session/messages", {
        method: "POST",
        body: JSON.stringify({ text: "Why?", context }),
      });
      expect(result.status).toBe(400);
      expect(JSON.stringify(result)).not.toContain("private-value");
    }
    expect((await call("/v1/main-session")).body.initialized).toBe(false);
  });

  it("rejects malformed or unverifiable selections before calling the model or falling back to lists", async () => {
    const binding = { instanceId: "ins_a", connectionRevision: "rev_a" };
    const nativeId = "0123456789abcdef";
    const target = { ...binding, nativeId, engine: "aria2", errorCode: "13" };
    const get = vi.fn<DownloadProvider["get"]>();
    const downloads = {
      service: "aria2",
      connection: () => ({ ...binding, capabilities: ["download_status"] }),
      add: vi.fn(),
      list: vi.fn(),
      get,
    };
    const { app, call } = open(undefined, undefined, {
      pipeline: { downloads },
    });
    const send = (download: unknown) =>
      call("/v1/main-session/messages", {
        method: "POST",
        body: JSON.stringify({ text: "Why?", context: { download } }),
      });
    for (const fields of [
      { engine: "qbittorrent" },
      { errorCode: "secret-value" },
      { title: "secret-value" },
    ]) {
      expect((await send({ ...target, ...fields })).status).toBe(400);
    }
    expect((await send({ ...target, instanceId: "ins_b" })).status).toBe(409);
    expect(
      (await send({ ...target, connectionRevision: "rev_b" })).status
    ).toBe(409);
    expect(get).not.toHaveBeenCalled();
    const task = downloadItem({
      engine: "aria2",
      hash: nativeId,
      state: "error",
      name: "same",
      progress: 0,
    });
    get
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error(nativeId))
      .mockResolvedValueOnce({ ...task, id: "fedcba9876543210" })
      .mockImplementationOnce(async () => {
        binding.connectionRevision = "rev_c";
        return task;
      });
    for (let i = 0; i < 4; i++) {
      const result = await send(target);
      expect(result).toMatchObject({
        status: 409,
        body: { code: "download_unconfirmed" },
      });
      expect(JSON.stringify(result)).not.toContain(nativeId);
    }
    expect(downloads.list).not.toHaveBeenCalled();
    expect(await app.agent.loadMessages("thebe-main")).toEqual([]);
  });

  it("shares a fixed aria2 failure category only for the exact current error", async () => {
    const binding = { instanceId: "ins_a", connectionRevision: "rev_a" };
    const nativeId = "0123456789abcdef";
    const refused = "Failed to establish connection, cause: Connection refused";
    const get = vi.fn<DownloadProvider["get"]>();
    const downloads = {
      service: "aria2",
      connection: () => ({ ...binding, capabilities: ["download_status"] }),
      add: vi.fn(),
      list: vi.fn(),
      get,
    };
    const { app, fake, call } = open(undefined, undefined, {
      pipeline: { downloads },
    });
    for (const message of [refused, refused + " private"]) {
      get.mockResolvedValueOnce(
        downloadItem({
          engine: "aria2",
          hash: nativeId,
          name: "private",
          progress: 0,
          state: "error",
          message,
        })
      );
      fake.queueTurns([{ kind: "text", text: "OK" }]);
      const result = await call("/v1/main-session/messages", {
        method: "POST",
        body: JSON.stringify({
          text: "Why?",
          context: {
            download: {
              ...binding,
              nativeId,
              engine: "aria2",
              errorCode: "1",
            },
          },
        }),
      });
      expect(result.status).toBe(200);
      const history = await app.agent.loadMessages("thebe-main");
      const prompt = history.filter((m) => m.role === "user").at(-1)?.text;
      expect(prompt?.includes("connection_refused")).toBe(message === refused);
      expect(prompt).not.toContain("private");
      expect(prompt).not.toContain(refused);
    }
    expect(downloads.list).not.toHaveBeenCalled();
  });

  it("reads only the selected bound download and gives the first turn a scoped reference", async () => {
    const binding = { instanceId: "ins_a", connectionRevision: "rev_a" };
    const nativeId = "a".repeat(40);
    const item = downloadItem({
      hash: nativeId,
      name: nativeId,
      state: "downloading",
      progress: 0.25,
      badges: ["no_progress"],
      message: "private error",
    });
    const downloads = {
      service: "qbittorrent",
      connection: () => ({ ...binding, capabilities: ["download_status"] }),
      add: vi.fn(),
      list: vi.fn(),
      get: vi.fn(async () => item),
    };
    const { app, fake, call } = open(undefined, undefined, {
      pipeline: { downloads },
    });
    fake.queueTurns([{ kind: "text", text: "No progress." }]);
    const result = await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({
        text: "Why stopped?",
        context: {
          diagnostics: {
            service: "qbittorrent",
            networkMode: "local",
            reachability: "unreachable",
            connectionError: -1003,
          },
          download: {
            ...binding,
            nativeId,
            engine: "qbittorrent",
            errorCode: "no_progress",
          },
        },
      }),
    });
    expect(result.status).toBe(200);
    expect(downloads.get.mock.calls).toEqual([[nativeId]]);
    expect(downloads.list).not.toHaveBeenCalled();
    const history = await app.agent.loadMessages("thebe-main");
    const prompt = history.find((m) => m.role === "user")?.text;
    expect(prompt).toContain("Why stopped?");
    expect(prompt).toMatch(/dl_[a-f0-9]{32}/);
    expect(prompt).toContain('"phase":"downloading"');
    expect(prompt).toContain('"connectionError":-1003');
    expect(prompt).toContain("Check the client route first");
    expect(prompt).toContain('"errorCode":"no_progress"');
    const exposed = JSON.stringify([
      result,
      history,
      app.agent.events("thebe-main"),
      await app.agent.getMainSession(),
    ]);
    for (const secret of [nativeId, "private error", "ins_a", "rev_a"])
      expect(exposed).not.toContain(secret);
  });

  it("binds only explicit Code Mode servers and rechecks enablement for each call", async () => {
    let enabled = true;
    const mcp: McpRegistry = {
      listTools: async () => [],
      listServers: async () => [],
      setServerEnabled: async () => undefined,
      runtimeServers: () => [
        { name: "openlist", enabled, exposure: "codemode", url: "http://openlist-mcp:9081/mcp" },
        { name: "episodes", enabled: true, exposure: "hidden", url: "http://episodes:9082/mcp" },
      ],
      invokeTool: async () => undefined,
      close() {},
    };
    const {fake, call} = open(undefined, undefined, {mcp});
    fake.queueTurns([{ kind:"text",text:"Hello" }]);
    await call("/v1/main-session/messages", { method:"POST",body: JSON.stringify({text:"Hello"})});
    const info=await call("/v1/main-session");
    const runtime=fake.snapshot(info.body.session.runtimeSessionId).mcp!;
    expect(runtime.servers().map(s => s.name)).toEqual(["openlist"]);
    const invocation = {toolName:"mcp__openlist__fs_list",toolCallId:crypto.randomUUID(),input:{path:"/"}};
    expect(await runtime.beforeCall(invocation)).toBeUndefined();
    enabled=false;
    expect(await runtime.beforeCall(invocation)).toHaveProperty("block");
  });

  it("starts lazily with bounded main tools and no unconfigured download reads", async () => {
    const mcp: McpRegistry = {
      listTools: async () => [],
      listServers: async () => [],
      setServerEnabled: async () => undefined,
      runtimeServers: () => [
        {
          name: "external",
          command: "external",
          enabled: true,
        },
      ],
      invokeTool: async () => undefined,
      close() {},
    };
    const { app, fake, call } = open(undefined, undefined, {
      mcp,
      enabledResources: [
        {
          kind: "skill",
          identity: "main-session-test",
          source: "/tmp/main-session-test",
          version: "1",
        },
      ],
    });
    expect((await call("/v1/main-session")).body).toEqual({
      id: "thebe-main",
      initialized: false,
      chatTurns: true,
    });

    fake.queueTurns([{ kind: "text", text: "Thebe is here." }]);
    const prompted = await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({ text: "Hello" }),
    });
    expect(prompted.status).toBe(200);
    expect(prompted.body).toMatchObject({
      text: "Thebe is here.",
      thebeSessionId: "thebe-main",
    });

    const info = await call("/v1/main-session");
    expect(info.body).toMatchObject({
      id: "thebe-main",
      initialized: true,
      session: {
        thebeSessionId: "thebe-main",
        labels: { kind: "main", "thebe.main": "true" },
      },
    });
    const state = fake.snapshot(info.body.session.runtimeSessionId);
    expect(state.builtinTools).toEqual([]);
    expect(state.mcp).toBeUndefined();
    expect(state.enabledResources).toEqual([]);
    expect(state.tools.map((tool) => tool.name)).toEqual([
      "session_search",
      "recall",
      "proactive_message",
      "app_settings_read",
      "app_settings_update",
      "app_service_add",
      "app_open",
      "decision_list",
      "decision_get",
      "decision_accept",
      "decision_attach",
      "decision_dismiss",
      "trigger_requeue",
      "thread_unsubscribe",
      "ticket_list",
      "ticket_get",
      "ticket_delegate",
      "ticket_reply",
      "ticket_note",
      "ticket_control",
      "subagent_ask",
      "container_list",
    ]);
    expect(state.toolsRequiringApproval).toEqual(
      expect.arrayContaining([
        "decision_accept",
        "decision_attach",
        "decision_dismiss",
        "trigger_requeue",
        "thread_unsubscribe",
        "ticket_delegate",
        "ticket_reply",
        "ticket_note",
        "app_settings_update",
        "app_service_add",
        "ticket_control",
      ])
    );
    expect(
      state.tools.find((tool) => tool.name === "ticket_control")?.parameters
    ).toMatchObject({
      properties: {
        action: {
          enum: ["pause", "resume", "stop", "retry"],
        },
      },
    });
    expect(state.tools.map((tool) => tool.name)).not.toContain("bash");
    expect(state.tools.map((tool) => tool.name)).not.toContain("write");
    expect(state.tools.map((tool) => tool.name)).not.toContain("edit");
    expect(await app.agent.getMainSession()).toMatchObject({
      thebeSessionId: "thebe-main",
      status: "idle",
    });
  });

  it("filters channel history before browsing, reading a window or recalling an exact id", async () => {
    const {app,fake}=open();
    const create = vi.spyOn(fake.runtime, "createSession");
    const chat = "thebe-chat-"+"b".repeat(32);
    const im = "thebe-im-"+"c".repeat(32);
    try {
      fake.queueTurns([{kind:"text",text:"private reply"},{kind:"text",text:"web reply"},{kind:"tools",calls:[
        {name:"session_search",args:{}},{name:"session_search",args:{sessionId:im,around:1}},
        {name:"recall",args:{kind:"session",id:"thebe-main"}}
      ]},{kind:"text",text:"done"}]);
      await app.agent.askMainSession("private message",{conversationId:im});
      expect(create.mock.calls[0]![0].customTools.map(t=>t.name)).not.toContain("session_search");
      await app.agent.askMainSession("web secret");
      await app.agent.askMainSession("lookup",{conversationId:chat});
      const results=fake.inboundToolResults().map(r=>r.text).join(" ");
      expect(results).not.toMatch(/private reply|private message|web secret|web reply/);
      expect(results).toContain('"found":false');
    } finally {await app.agent.quiesce();}
  });
  it("recalls an earlier Core Session without taking over the active conversation", async () => {
    const { app, fake, call } = open();
    fake.queueTurns([{ kind: "text", text: "Use restic nightly." }]);
    const previous = await call("/v1/session", {
      method: "POST",
      body: JSON.stringify({ title: "Backup plan" }),
    });
    await call(`/v1/session/${previous.body.thebeSessionId}/prompt`, {
      method: "POST",
      body: JSON.stringify({ text: "How should backups run?" }),
    });

    fake.queueTurns([
      {
        kind: "tools",
        calls: [
          {
            name: "session_search",
            args: { query: "restic backups" },
          },
        ],
      },
      { kind: "text", text: "You chose restic nightly." },
    ]);
    const prompted = await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({ text: "What did we decide about backups?" }),
    });
    expect(prompted.status).toBe(200);
    expect(prompted.body.tools).toContain("session_search");

    const info = await call("/v1/main-session");
    const state = fake.snapshot(info.body.session.runtimeSessionId);
    const recalled = state.messages.find(
      (message) =>
        message.role === "tool" && message.toolName === "session_search"
    );
    expect(recalled?.text).toContain(previous.body.thebeSessionId);
    expect(recalled?.text).toContain("Use restic nightly.");
    expect(app.agent.lastThebeSessionId()).toBe("thebe-main");
  });

  it("recalls a durable Ticket through the main Session tool without returning its transcript", async () => {
    const artifacts = createArtifactStore({
      now: () => new Date("2026-11-10T05:00:00Z"),
    });
    const { app, fake, call } = open(undefined, undefined, {
      artifactStore: artifacts,
    });
    fake.queueTurns([
      { kind: "text", text: "GOAL_STATUS: complete" },
      {
        kind: "text",
        text: "VERDICT: pass\nEVIDENCE: checked it\nREMAINING: none",
      },
    ]);
    const created = await call("/v1/tickets", {
      method: "POST",
      body: JSON.stringify({
        task: "Verify the backup set",
        idempotencyKey: "main-session-recall",
      }),
    });
    const ticketId = created.body.ticket.id as string;
    const goalId = created.body.goal.id as string;
    await app.agent.waitGoal(goalId);
    const artifact = await artifacts.create({
      kind: "report",
      title: "Backup verification report",
      content: "TOOL_LOG_SECRET must stay out of recall",
      sessionId: goalId,
    });

    fake.queueTurns([
      {
        kind: "tools",
        calls: [{ name: "recall", args: { kind: "ticket", id: ticketId } }],
      },
      { kind: "text", text: "The backup was verified." },
    ]);
    const prompted = await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({ text: "What happened with that backup task?" }),
    });
    expect(prompted.status).toBe(200);
    expect(prompted.body.tools).toContain("recall");

    const info = await call("/v1/main-session");
    const state = fake.snapshot(info.body.session.runtimeSessionId);
    const recalled = state.messages.find(
      (message) => message.role === "tool" && message.toolName === "recall"
    );
    expect(recalled?.text).toContain(ticketId);
    expect(recalled?.text).toContain(artifact.artifactId);
    expect(recalled?.text).toContain('"state":"completed"');
    expect(recalled?.text).not.toContain("TOOL_LOG_SECRET");
    expect(recalled?.text).not.toContain("GOAL_STATUS");
  });

  it("applies model and thinking selections to the first main Session turn", async () => {
    const { fake, call } = open();
    fake.queueTurns([{ kind: "text", text: "Configured." }]);

    const prompted = await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({
        text: "Hello",
        model: { providerId: "deepseek", modelId: "deepseek-reasoner" },
        thinking: "high",
      }),
    });

    expect(prompted.status).toBe(200);
    const info = await call("/v1/main-session");
    const state = fake.snapshot(info.body.session.runtimeSessionId);
    expect(state.model).toEqual({
      providerId: "deepseek",
      modelId: "deepseek-reasoner",
    });
    expect(state.thinkingLevel).toBe("high");
  });

  it("rejects invalid runtime selections before creating the main Session", async () => {
    const { call } = open();

    const badModel = await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({
        text: "Hello",
        model: { providerId: "deepseek" },
      }),
    });
    const badThinking = await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({ text: "Hello", thinking: "extreme" }),
    });

    expect(badModel.status).toBe(400);
    expect(badThinking.status).toBe(400);
    expect((await call("/v1/main-session")).body.initialized).toBe(false);
  });

  it("refuses a thinking level the selected model cannot apply", async () => {
    const { call } = open();

    const prompted = await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({
        text: "Hello",
        model: { providerId: "fake", modelId: "fake-2" },
        thinking: "high",
      }),
    });

    expect(prompted).toMatchObject({
      status: 400,
      body: {
        code: "thinking_unsupported",
        error: "thinking level high was applied as off",
      },
    });
  });

  it("lets the main Session read Tickets through its own tool", async () => {
    const { fake, call } = open();
    fake.queueTurns([
      {
        kind: "tools",
        calls: [{ name: "ticket_list", args: {} }],
      },
      { kind: "text", text: "There are no tasks." },
    ]);
    const prompted = await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({ text: "What is running?" }),
    });
    expect(prompted.status).toBe(200);
    expect(prompted.body).toMatchObject({
      text: "There are no tasks.",
      tools: ["ticket_list"],
    });
  });

  it("lets the main Session inspect Eval candidates", async () => {
    const { fake, call } = open();
    fake.queueTurns([
      {
        kind: "tools",
        calls: [
          {
            name: "decision_list",
            args: { candidateOnly: true },
          },
        ],
      },
      { kind: "text", text: "There are no candidates." },
    ]);
    const prompted = await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({ text: "Is there anything you would act on?" }),
    });
    expect(prompted.status).toBe(200);
    expect(prompted.body).toMatchObject({
      text: "There are no candidates.",
      tools: ["decision_list"],
    });
    const info = await call("/v1/main-session");
    const state = fake.snapshot(info.body.session.runtimeSessionId);
    const result = state.messages.find(
      (message) =>
        message.role === "tool" && message.toolName === "decision_list"
    );
    expect(result?.text).toContain(JSON.stringify({ decisions: [] }));
    expect(result?.text).toContain('<tool_output tool="decision_list">');
  });

  it("attributes a delegated Ticket to the person, not to an MCP caller", async () => {
    const { app, fake, call } = open();
    fake.queueTurns([
      {
        kind: "tools",
        calls: [
          {
            name: "ticket_delegate",
            args: {
              task: "Verify the backup set",
              idempotencyKey: "main-session-backup-check",
              observe: true,
              maxIterations: 1,
            },
          },
        ],
      },
    ]);

    const prompted = call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({ text: "Check the backups in the background." }),
    });
    await vi.waitFor(() => {
      expect(app.agent.pendingPermissionIds()).toHaveLength(1);
    });
    const permissionId = app.agent.pendingPermissionIds()[0]!;
    expect(
      (
        await call(`/v1/permissions/${permissionId}/resolve`, {
          method: "POST",
          body: JSON.stringify({ response: "allow" }),
        })
      ).status
    ).toBe(200);
    expect((await prompted).status).toBe(200);

    const ticket = (await app.agent.listTickets()).find(
      (item) => item.title === "Verify the backup set"
    );
    expect(ticket).toMatchObject({
      mandate: {
        strength: "explicit",
        decidedBy: "direct",
        requester: "chat",
      },
    });
    expect(ticket?.links.requestId).toMatch(/^[a-f0-9]{32}$/);
    const goalId = ticket?.links.legacyGoalId;
    expect(goalId).toBeDefined();
    expect(ticket?.links).toMatchObject({
      sourceSessionId: "thebe-main",
      sessionIds: [goalId],
    });
    await expect(app.agent.getSession(goalId!)).resolves.toMatchObject({
      labels: {
        ticketRequester: "chat",
        ticketRequestId: ticket?.links.requestId,
        mainSessionRequester: "chat",
        mainSessionRequestId: ticket?.links.requestId,
      },
    });
  });

  it("keeps delegation keys and persisted source links scoped to the initiating chat", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-ticket-source-"));
    const { app, fake, call } = open(dir);
    const chat = "thebe-chat-" + "a".repeat(32);
    const messages = "/v1/main-session/messages";
    try {
      for (const session of ["thebe-main", chat, chat]) {
        fake.queueTurns([
          {
            kind: "tools",
            calls: [
              {
                name: "ticket_delegate",
                args: {
                  task: "Check backups",
                  idempotencyKey: "check-backups",
                  sourceSessionId: "thebe-chat-" + "f".repeat(32),
                  observe: true,
                  maxIterations: 1,
                },
              },
            ],
          },
        ]);
        const response = call(
          session === chat ? messages + "?conversation=" + chat : messages,
          { method: "POST", body: JSON.stringify({ text: "Check backups" }) }
        );
        await vi.waitFor(() => {
          expect(app.agent.pendingPermissionIds()).toHaveLength(1);
        });
        const [permission] = app.agent.pendingPermissionIds();
        await call(`/v1/permissions/${permission}/resolve`, {
          method: "POST",
          body: JSON.stringify({ response: "allow" }),
        });
        expect((await response).status).toBe(200);
        const ticket = (await app.agent.listTickets()).find(
          (row) => row.links.sourceSessionId === session
        );
        expect(ticket?.links.legacyGoalId).toBeTruthy();
        await app.agent.stopGoal(ticket!.links.legacyGoalId!);
        await app.agent.waitGoal(ticket!.links.legacyGoalId!);
      }
      await app.agent.quiesce();
      const restored = open(dir);
      try {
        const result = await restored.call("/v1/tickets?view=execution");
        expect(result.body.tickets).toHaveLength(2);
        expect(result.body.tickets).toEqual(
          expect.arrayContaining(
            [chat, "thebe-main"].map((sourceSessionId) =>
              expect.objectContaining({
                ticket: expect.objectContaining({
                  links: expect.objectContaining({ sourceSessionId }),
                }),
              })
            )
          )
        );
      } finally {
        await restored.app.agent.quiesce();
      }
    } finally {
      await app.agent.quiesce();
      await rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  });

  it("restores the same Session and transcript after Core recreation", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-main-session-"));
    const fake = createFakeRuntime();
    fake.queueTurns([{ kind: "text", text: "First answer." }]);
    const first = open(dir, fake);
    const created = await first.call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({ text: "First question" }),
    });
    expect(created.status).toBe(200);

    fake.queueTurns([{ kind: "text", text: "Second answer." }]);
    const second = open(dir, fake);
    const before = await second.call("/v1/main-session");
    expect(before.body).toMatchObject({
      id: "thebe-main",
      initialized: true,
      session: { thebeSessionId: "thebe-main" },
    });
    const resumed = await second.call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({ text: "Second question" }),
    });
    expect(resumed.status).toBe(200);
    expect(resumed.body).toMatchObject({
      text: "Second answer.",
      thebeSessionId: "thebe-main",
    });
    const resumedState = fake.snapshot(
      String(before.body.session.runtimeSessionId)
    );
    expect(resumedState.builtinTools).toEqual([]);
    expect(resumedState.tools.map((tool) => tool.name)).toEqual([
      "session_search",
      "recall",
      "proactive_message",
      "app_settings_read",
      "app_settings_update",
      "app_service_add",
      "app_open",
      "decision_list",
      "decision_get",
      "decision_accept",
      "decision_attach",
      "decision_dismiss",
      "trigger_requeue",
      "thread_unsubscribe",
      "ticket_list",
      "ticket_get",
      "ticket_delegate",
      "ticket_reply",
      "ticket_note",
      "ticket_control",
      "subagent_ask",
      "container_list",
      "mcp_connect",
    ]);
    await expect(second.app.agent.loadMessages("thebe-main")).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ role: "user", text: "First question" }),
        expect.objectContaining({ role: "assistant", text: "First answer." }),
        expect.objectContaining({ role: "user", text: "Second question" }),
        expect.objectContaining({ role: "assistant", text: "Second answer." }),
      ])
    );
  });

  it("documents the lazy entry point, message and interrupt routes", async () => {
    const { call } = open();
    const spec = await call("/openapi.json");
    expect(spec.status).toBe(200);
    expect(spec.body.paths).toMatchObject({
      "/v1/main-session": { get: expect.any(Object) },
      "/v1/main-session/messages": { post: expect.any(Object) },
      "/v1/main-session/interrupt": { post: expect.any(Object) },
    });
    expect(spec.body.components.schemas).toMatchObject({
      MainSession: expect.any(Object),
      MainSessionPromptRequest: expect.any(Object),
      MainSessionPromptResponse: expect.any(Object),
    });
  });

  it("keeps reads available and refuses prompts while quiesced", async () => {
    const { app, call } = open();
    await app.agent.quiesce();
    expect((await call("/v1/main-session")).status).toBe(200);
    const blocked = await call("/v1/main-session/messages", {
      method: "POST",
      body: JSON.stringify({ text: "Hello" }),
    });
    expect(blocked.status).toBe(503);
  });

  it("strips bypassPermissions on resident autonomous turns while preserving interactive main Session mode", async () => {
    let release!: () => void;
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    let releaseSecond!: () => void;
    let secondRequested = false;
    const secondReady = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    const event = {
      id: "e".repeat(32),
      source: "sensor-events",
      kind: "message.created",
      at: "2026-11-12T10:00:00.000Z",
      threads: ["conversation:9"],
      payload: { text: "Please inspect this" },
      actor: { source: "sensor-events", id: "person-1" },
      human: true,
      addressed: "direct" as const,
      channel: {
        source: "sensor-events",
        thread: "conversation:9",
        address: { conversationId: "9" },
      },
    };
    const source: Source = {
      id: "sensor-events",
      scope: "one conversation",
      assessedKinds: ["message.created"],
      admit: () => "explicit",
      read: async (cursor) => {
        if (cursor === "offset-1" && !secondRequested) {
          secondRequested = true;
          await secondReady;
          return {
            triggers: [{ ...event, id: "d".repeat(32) }],
            cursor: "offset-2",
          };
        }
        if (cursor) return { triggers: [], cursor };
        await new Promise<void>((resolve) => {
          release = resolve;
          readStarted();
        });
        return { triggers: [event], cursor: "offset-1" };
      },
    };
    const search = vi.fn(async () => []);
    const { app, fake, call } = open(undefined, undefined, {
      pipeline: { search: { service: "prowlarr", search } },
      sourceAdapters: [source],
      sources: { intervalMs: 15 },
    });
    try {
      await started;
      fake.queueTurns([{ kind: "text", text: "Main Session ready." }]);
      expect(
        (
          await call("/v1/main-session/messages", {
            method: "POST",
            body: JSON.stringify({ text: "Wake up." }),
          })
        ).status
      ).toBe(200);

      await app.agent.setSessionPermissionMode(
        "thebe-main",
        "bypassPermissions"
      );
      fake.queueTurns([
        {
          kind: "tools",
          calls: [
            { name: "resource_search", args: { query: "Big Buck Bunny" } },
            {
              name: "ticket_delegate",
              args: {
                task: "Unauthorized background delegation",
                idempotencyKey: "resident-bypass-test",
                observe: true,
                maxIterations: 1,
              },
            },
          ],
        },
        { kind: "text", text: "No additional action." },
        // Second resident poll in manual mode also denies immediately without hanging
        {
          kind: "tools",
          calls: [
            {
              name: "ticket_delegate",
              args: {
                task: "Unauthorized manual background delegation",
                idempotencyKey: "resident-manual-test",
                observe: true,
                maxIterations: 1,
              },
            },
          ],
        },
        { kind: "text", text: "Denied quickly." },
      ]);
      release();

      const info = await call("/v1/main-session");
      await vi.waitFor(() => {
        const msgs = fake.snapshot(info.body.session.runtimeSessionId).messages;
        expect(
          msgs.filter(
            (m) => m.role === "tool" && m.toolName === "ticket_delegate"
          )
        ).toHaveLength(1);
      });
      const residentToolResult = fake
        .snapshot(info.body.session.runtimeSessionId)
        .messages.find(
          (m) => m.role === "tool" && m.toolName === "ticket_delegate"
        );
      expect(residentToolResult?.text).toBe("denied by user");
      expect(fake.inboundToolResults().find((r) => r.toolName === "resource_search")?.text)
        .toContain("interactive turn");
      expect(search).not.toHaveBeenCalled();
      expect(app.agent.pendingPermissionIds()).toEqual([]);
      expect(await app.agent.listTickets()).toEqual([]);

      // Also verify manual mode denies immediately without parking on pending permissions.
      await app.agent.setSessionPermissionMode("thebe-main", "manual");
      releaseSecond();
      await vi.waitFor(() => {
        const msgs = fake.snapshot(info.body.session.runtimeSessionId).messages;
        expect(
          msgs.filter(
            (m) => m.role === "tool" && m.toolName === "ticket_delegate"
          )
        ).toHaveLength(2);
      });
      expect(app.agent.pendingPermissionIds()).toEqual([]);
      expect(await app.agent.listTickets()).toEqual([]);

      // Restore bypassPermissions for interactive person turn check (AC2).
      await app.agent.setSessionPermissionMode(
        "thebe-main",
        "bypassPermissions"
      );
      fake.queueTurns([
        {
          kind: "tools",
          calls: [
            {
              name: "ticket_delegate",
              args: {
                task: "Person requested check",
                idempotencyKey: "person-bypass-test",
                observe: true,
                maxIterations: 1,
              },
            },
          ],
        },
        { kind: "text", text: "Delegated." },
      ]);
      const personRes = await call("/v1/main-session/messages", {
        method: "POST",
        body: JSON.stringify({ text: "Delegate that check now." }),
      });
      expect(personRes.status).toBe(200);
      expect(await app.agent.listTickets()).toHaveLength(1);
    } finally {
      release();
      releaseSecond();
      await app.agent.quiesce();
    }
  });
});

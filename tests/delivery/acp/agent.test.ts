import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TransformStream } from "node:stream/web";
import * as acp from "@agentclientprotocol/sdk";
import { expect, it, onTestFinished, vi } from "vitest";
import { createThebeAgent } from "../../../src/agent/index.ts";
import { createFakeRuntime } from "../../support/runtime/index.ts";
import { connectAcp } from "../../../src/delivery/acp/agent.ts";

const cwd = process.cwd();

function harness(
  decide?: () => Promise<acp.RequestPermissionResponse>,
  idleMs?: number,
  storage?: {
    fake: ReturnType<typeof createFakeRuntime>;
    dir: string;
    workspace?: string;
  }
) {
  const fake = storage?.fake ?? createFakeRuntime();
  const execute = vi.fn(async () => ({
    content: [{ type: "text" as const, text: "done" }],
  }));
  const unused = async (): Promise<never> => {
    throw new Error("unused");
  };
  const agent = createThebeAgent({
    runtime: fake.runtime,
    idleMs,
    workspacePath: storage?.workspace ?? cwd,
    agentStoreDir: storage?.dir,
    provider: {
      listContainers: async () => [],
      inspectContainer: unused,
      getContainerLogs: unused,
      getStatusSummary: unused,
    },
    extraTools: () => [
      {
        name: "test_write",
        description: "test",
        label: "test",
        parameters: {},
        requiresApproval: true,
        execute,
      },
    ],
  });
  const input = new TransformStream<Uint8Array, Uint8Array>();
  const output = new TransformStream<Uint8Array, Uint8Array>();
  const server = connectAcp(
    agent,
    "1.2.3",
    acp.ndJsonStream(output.writable, input.readable)
  );
  const updates: acp.SessionNotification[] = [];
  const permissions: acp.RequestPermissionRequest[] = [];
  const client = acp
    .client()
    .onNotification("session/update", ({ params }) => {
      updates.push(params);
    })
    .onRequest("session/request_permission", ({ params }) => {
      permissions.push(params);
      return decide?.() ?? { outcome: { outcome: "cancelled" } };
    })
    .connect(acp.ndJsonStream(input.writable, output.readable));
  onTestFinished(async () => {
    server.close();
    client.close();
    await agent.quiesce();
  });
  const rpc = client.agent;
  const initialize = () =>
    rpc.request("initialize", { protocolVersion: 1, clientCapabilities: {} });
  const create = () => rpc.request("session/new", { cwd, mcpServers: [] });
  const prompt = (sessionId: string) =>
    rpc.request("session/prompt", {
      sessionId,
      prompt: [{ type: "text", text: "hello" }],
    });
  const write = () =>
    fake.queueTurns([
      {
        kind: "tools",
        calls: [{ name: "test_write", args: { password: "hidden-value" } }],
      },
      { kind: "text", text: "finished" },
    ]);
  return {
    initialize,
    create,
    prompt,
    write,
    execute,
    fake,
    agent,
    server,
    updates,
    permissions,
    rpc,
  };
}

it("negotiates ACP and streams one copy of each reply in the correct Core conversation", async () => {
  const h = harness();
  await expect(h.create()).rejects.toMatchObject({ code: -32600 });
  await expect(h.initialize()).resolves.toMatchObject({
    protocolVersion: 1,
    agentInfo: { name: "thebe", version: "1.2.3" },
    agentCapabilities: {
      loadSession: true,
      sessionCapabilities: { resume: {} },
    },
  });
  const { sessionId } = await h.create();
  const other = await h.create();
  h.fake.queueTurns([
    { kind: "text", text: "one" },
    { kind: "text", text: "two" },
  ]);
  await expect(h.prompt(sessionId)).resolves.toEqual({
    stopReason: "end_turn",
  });
  await h.rpc.request("session/prompt", {
    sessionId,
    prompt: [{ type: "resource_link", name: "notes", uri: "file:///notes" }],
  });
  expect(h.updates).toMatchObject(
    ["one", "two"].map((text) => ({
      sessionId,
      update: { sessionUpdate: "agent_message_chunk", content: { text } },
    }))
  );
  expect((await h.agent.loadMessages(sessionId)).map((m) => m.text)).toEqual([
    "hello",
    "one",
    expect.stringContaining("file:///notes"),
    "two",
  ]);
  expect(await h.agent.loadMessages(other.sessionId)).toEqual([]);
});

it("rejects other workspaces, caller-supplied servers, unsupported prompts and unrelated sessions", async () => {
  const h = harness();
  await h.initialize();
  await expect(
    h.rpc.request("session/new", { cwd: "/", mcpServers: [] })
  ).rejects.toMatchObject({ code: -32602 });
  await expect(
    h.rpc.request("session/new", {
      cwd,
      mcpServers: [{ name: "external", command: "unused", args: [], env: [] }],
    })
  ).rejects.toMatchObject({ code: -32602 });
  const existing = await h.agent.createSession();
  await expect(h.prompt(existing.thebeSessionId)).rejects.toThrow();
  const { sessionId } = await h.create();
  await expect(
    h.rpc.request("session/prompt", {
      sessionId,
      prompt: [{ type: "image", data: "AA==", mimeType: "image/png" }],
    })
  ).rejects.toMatchObject({ code: -32602 });
  expect(await h.agent.loadMessages(sessionId)).toEqual([]);
});

it("uses redacted one-shot approvals and fails closed for refusal and client errors", async () => {
  const choices = ["allow", "deny", "unknown"];
  const h = harness(async () => {
    const optionId = choices.shift();
    if (!optionId) throw new Error("offline");
    return { outcome: { outcome: "selected", optionId } };
  });
  await h.initialize();
  const { sessionId } = await h.create();
  for (let i = 0; i < 4; i++) {
    h.write();
    await h.prompt(sessionId);
  }
  expect(h.execute).toHaveBeenCalledTimes(1);
  expect(h.permissions).toHaveLength(4);
  expect(JSON.stringify([h.permissions, h.updates])).not.toContain(
    "hidden-value"
  );
  expect(
    h.updates
      .map(({ update }) => "status" in update && update.status)
      .filter((status) => status === "completed" || status === "failed")
  ).toEqual(["completed", "failed", "failed", "failed"]);
  expect(h.agent.pendingPermissionIds()).toEqual([]);
});

it("cancels a pending approval, ignores late consent and allows another turn", async () => {
  let allow!: (value: acp.RequestPermissionResponse) => void;
  const h = harness(
    () =>
      new Promise((resolve) => {
        allow = resolve;
      })
  );
  await h.initialize();
  const { sessionId } = await h.create();
  h.write();
  const turn = h.prompt(sessionId);
  await vi.waitFor(() => expect(h.permissions).toHaveLength(1));
  await expect(h.prompt(sessionId)).rejects.toMatchObject({ code: -32600 });
  await expect(
    h.rpc.request("session/load", { sessionId, cwd, mcpServers: [] })
  ).rejects.toMatchObject({ code: -32600 });
  await h.rpc.notify("session/cancel", { sessionId });
  await expect(turn).resolves.toEqual({ stopReason: "cancelled" });
  allow({ outcome: { outcome: "selected", optionId: "allow" } });
  expect(h.agent.pendingPermissionIds()).toEqual([]);
  await expect(h.prompt(sessionId)).resolves.toEqual({
    stopReason: "end_turn",
  });
  expect(h.execute).not.toHaveBeenCalled();
});

it("releases a pending approval when the client stays silent past the stream timeout", async () => {
  const h = harness(() => new Promise(() => {}), 50);
  await h.initialize();
  const { sessionId } = await h.create();
  h.write();
  await expect(h.prompt(sessionId)).resolves.toEqual({
    stopReason: "cancelled",
  });
  expect(h.permissions).toHaveLength(1);
  expect(h.agent.pendingPermissionIds()).toEqual([]);
  expect(h.execute).not.toHaveBeenCalled();
}, 2000);

it("interrupts an active runtime turn on disconnect", async () => {
  const h = harness();
  await h.initialize();
  const { sessionId } = await h.create();
  const { runtimeSessionId } = await h.agent.getSession(sessionId);
  h.fake.queueTurns([{ kind: "hang" }]);
  void h.prompt(sessionId).catch(() => {});
  await vi.waitFor(() =>
    expect(h.fake.hasHangingTurn(runtimeSessionId)).toBe(true)
  );
  h.server.close();
  await vi.waitFor(() => expect(h.agent.isBusy(sessionId)).toBe(false));
  expect(h.fake.hasHangingTurn(runtimeSessionId)).toBe(false);
});

async function persistentHost() {
  const dir = await mkdtemp(join(tmpdir(), "thebe-acp-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const fake = createFakeRuntime();
  return (workspace = cwd) =>
    harness(undefined, undefined, { fake, dir, workspace });
}

it("omits paired App tools on ACP creation and after reconnecting", async () => {
  const start = await persistentHost();
  const first = start();
  await first.initialize();
  const { sessionId } = await first.create();
  const { runtimeSessionId } = await first.agent.getSession(sessionId);
  const tools = () =>
    first.fake.snapshot(runtimeSessionId).tools.map((tool) => tool.name);
  expect(tools()).toContain("test_write");
  expect(tools()).not.toContain("app_settings_read");
  first.server.close();

  const next = start();
  await next.initialize();
  await next.rpc.request("session/resume", { sessionId, cwd });
  next.fake.queueTurns([{ kind: "text", text: "ready" }]);
  await next.prompt(sessionId);
  expect(tools()).not.toContain("app_settings_read");
});

it("loads redacted history in order and silently resumes without rerunning a tool", async () => {
  const start = await persistentHost();
  const original = start();
  await original.initialize();
  const { sessionId } = await original.create();
  original.write();
  await original.prompt(sessionId);
  const { runtimeSessionId } = await original.agent.getSession(sessionId);
  original.server.close();

  const loaded = start();
  await loaded.initialize();
  await expect(loaded.prompt(sessionId)).rejects.toThrow();
  await loaded.rpc.request("session/load", { sessionId, cwd, mcpServers: [] });
  expect(loaded.updates.map((row) => row.update)).toMatchObject([
    { sessionUpdate: "user_message_chunk", content: { text: "hello" } },
    { sessionUpdate: "tool_call", title: "test_write", status: "failed" },
    { sessionUpdate: "agent_message_chunk", content: { text: "finished" } },
  ]);
  expect(JSON.stringify(loaded.updates)).not.toContain("hidden-value");
  expect(loaded.permissions).toEqual([]);
  expect(loaded.execute).not.toHaveBeenCalled();
  expect((await loaded.agent.getTokenUsage()).totals.runs).toBe(1);
  loaded.fake.queueTurns([{ kind: "text", text: "continued" }]);
  await loaded.prompt(sessionId);
  loaded.server.close();

  const resumed = start();
  await resumed.initialize();
  await resumed.rpc.request("session/resume", { sessionId, cwd });
  expect(resumed.updates).toEqual([]);
  expect(resumed.permissions).toEqual([]);
  resumed.fake.queueTurns([{ kind: "text", text: "last" }]);
  await resumed.prompt(sessionId);
  const usage = await resumed.agent.getTokenUsage();
  expect(usage.totals.runs).toBe(3);
  expect(usage.totals).toMatchObject(
    (await resumed.agent.getContextUsage(sessionId)).sessionStats!.tokens
  );
  expect(
    resumed.fake.snapshot(runtimeSessionId).messages.map((m) => m.text)
  ).toEqual([
    "hello",
    "denied by user",
    "finished",
    "hello",
    "continued",
    "hello",
    "last",
  ]);
});

it("rejects unknown, non-ACP and cross-workspace sessions without attaching them", async () => {
  const start = await persistentHost();
  const h = start();
  await h.initialize();
  const { sessionId } = await h.create();
  const foreign = await h.agent.createSession({ labels: { acp: "true" } });
  h.server.close();
  const next = start();
  const params = { sessionId, cwd, mcpServers: [] };
  await expect(
    next.rpc.request("session/resume", params)
  ).rejects.toMatchObject({ code: -32600 });
  await next.initialize();
  for (const method of ["session/load", "session/resume"] as const) {
    for (const id of [foreign.thebeSessionId, "missing", "../invalid"]) {
      await expect(
        next.rpc.request(method, { ...params, sessionId: id })
      ).rejects.toThrow();
    }
    await expect(
      next.rpc.request(method, { ...params, additionalDirectories: ["/"] })
    ).rejects.toMatchObject({ code: -32602 });
    await expect(
      next.rpc.request(method, {
        ...params,
        mcpServers: [{ name: "bad", command: "unused", args: [], env: [] }],
      })
    ).rejects.toMatchObject({ code: -32602 });
  }
  const other = start(tmpdir());
  await other.initialize();
  await expect(
    other.rpc.request("session/load", { ...params, cwd: tmpdir() })
  ).rejects.toThrow();
  await expect(other.prompt(sessionId)).rejects.toThrow();
  expect(other.updates).toEqual([]);
  expect(next.updates).toEqual([]);
  await expect(next.prompt(sessionId)).rejects.toThrow();
});

it("can resume a new session before the first prompt but fails closed if a transcript disappears", async () => {
  const start = await persistentHost();
  const first = start();
  await first.initialize();
  const { sessionId } = await first.create();
  first.server.close();
  const next = start();
  await next.initialize();
  await next.rpc.request("session/resume", { sessionId, cwd });
  next.fake.queueTurns([{ kind: "text", text: "reply" }]);
  await next.prompt(sessionId);
  const { runtimeSessionId } = await next.agent.getSession(sessionId);
  next.server.close();
  next.fake.snapshot(runtimeSessionId).messages.length = 0;
  const last = start();
  await last.initialize();
  await expect(
    last.rpc.request("session/resume", { sessionId, cwd })
  ).rejects.toThrow();
  await expect(last.prompt(sessionId)).rejects.toThrow();
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { createThebeApp } from "../src/app/create.ts";
import { createFakeRuntime } from "../src/testing/runtime/index.ts";
import { createAgentClient } from "../web/lib/agent-client.js";

const fixtures = [];

function open({ intercept, runtimeId } = {}) {
  const fake = createFakeRuntime({ runtimeId });
  const origin = "http://127.0.0.1:8787";
  const token = "web-workflow-test";
  const app = createThebeApp({ runtime: fake.runtime, token });
  const client = createAgentClient(token);
  fixtures.push({ app, client });
  vi.stubGlobal("fetch", async (path, init) => {
    const req = new Request(new URL(path, origin), init);
    const result = await app.handler.handle(req);
    return intercept ? intercept(req, result) : result;
  });
  return { fake, client };
}

afterEach(async () => {
  for (const { app, client } of fixtures.splice(0)) {
    client.close();
    await app.agent.quiesce();
  }
  vi.unstubAllGlobals();
});

describe("Agent Web workflows through Core HTTP", () => {
  it("reads runtime fork points and branches at the selected user turn", async () => {
    const { fake, client } = open();
    fake.queueTurns([
      { kind: "text", text: "First reply" },
      { kind: "text", text: "Second reply" },
    ]);
    const parent = await client.createSession({ title: "Root" });
    const target = { kind: "session", id: parent.thebeSessionId };
    await client.sendMessage(target, "First turn");
    await client.sendMessage(target, "Second turn");

    const { points } = await client.getSessionForkPoints(parent.thebeSessionId);
    expect(points.map((point) => point.text)).toEqual([
      "First turn",
      "Second turn",
    ]);
    const branch = await client.forkSession(
      parent.thebeSessionId,
      points[1].entryId
    );
    expect(branch.parentThebeSessionId).toBe(parent.thebeSessionId);
    const history = await client.sessionHistory({
      kind: "session",
      id: branch.thebeSessionId,
    });
    expect(history.messages.map((message) => message.text)).toEqual([
      "First turn",
      "First reply",
      "Second turn",
    ]);
  });

  it("adds guidance to the same live Ticket after a replayed delegation", async () => {
    const { fake, client } = open();
    fake.queueTurns([{ kind: "hang" }]);
    const request = {
      task: "Inspect the library",
      idempotencyKey: "web-test-ticket",
    };
    const created = await client.createTicket(request);
    const id = created.ticket.id;
    expect(await client.createTicket(request)).toMatchObject({
      reused: true,
      ticket: { id },
    });
    expect(
      await client.noteTicket(id, "Check the Movies library")
    ).toMatchObject({ ticket: { id } });
    expect(await client.getTicket(id)).toMatchObject({
      ticket: { id },
      stage: "running",
    });
    await client.controlTicket(id, "stop");
  });

  it("denies a Ticket's pending permission and rejects a repeated decision", async () => {
    const { fake, client } = open();
    fake.queueTurns([
      {
        kind: "tools",
        calls: [
          { name: "write", args: { path: "index.txt", content: "replace" } },
          {
            name: "goal_report",
            args: { state: "dropped", reason: "Operator denied write" },
          },
        ],
      },
    ]);
    const created = await client.createTicket({
      task: "Update an index",
      idempotencyKey: "web-deny-ticket",
    });
    const { id } = created.ticket;
    const pending = await vi.waitFor(async () => {
      const snapshot = await client.getTicket(id);
      expect(snapshot.pendingPermissions).toHaveLength(1);
      return snapshot.pendingPermissions[0];
    });
    const denial = { permissionId: pending.id, permissionDecision: "deny" };
    expect(await client.replyTicket(id, denial)).toMatchObject({
      pendingPermissions: [],
    });
    await expect(client.replyTicket(id, denial)).rejects.toMatchObject({
      status: 404,
    });
  });

  it("reports that the selected DSH runtime cannot fork", async () => {
    const { client } = open({ runtimeId: "deepseek-harness" });
    const session = await client.createSession({ title: "DSH chat" });
    await expect(
      client.getSessionForkPoints(session.thebeSessionId)
    ).rejects.toMatchObject({
      status: 501,
      code: "feature_not_implemented",
    });
  });

  it("resumes a worker log after disconnect and cancels the selected worker", async () => {
    const { fake, client } = open();
    fake.queueTurns([{ kind: "hang" }]);
    const { thebeSessionId } = await client.createSession({
      title: "Worker parent",
    });
    const { profiles } = await client.listSubagentProfiles();
    const worker = await client.startSubagent({
      profileName: profiles[0].name,
      parentSessionId: thebeSessionId,
      task: "Inspect work without changing it",
    });

    for (let i = 0; i < 2; i += 1) {
      const connection = new AbortController();
      const messages = [];
      await client.streamSubagent(
        worker.runId,
        (event) => {
          messages.push(event);
          connection.abort();
        },
        connection.signal
      );
      expect(messages[0]).toMatchObject({
        type: "worker_update",
        runId: worker.runId,
      });
    }

    expect(await client.cancelSubagent(worker.runId)).toMatchObject({
      status: "cancelled",
    });
    expect(await client.getSubagent(worker.runId)).toMatchObject({
      status: "cancelled",
      parentSessionId: thebeSessionId,
    });
  });

  it("reconnects to a session log at the next event after a dropped stream", async () => {
    let sessions = 0;
    const { fake, client } = open({
      intercept: async (request, response) => {
        const url = new URL(request.url);
        if (
          !url.pathname.endsWith("/log") ||
          url.searchParams.get("follow") !== "true" ||
          ++sessions !== 1
        )
          return response;
        const reader = response.body.getReader();
        const frame = await reader.read();
        await reader.cancel();
        return new Response(frame.value, { headers: response.headers });
      },
    });
    fake.queueTurns([{ kind: "text", text: "A result" }]);
    const { thebeSessionId } = await client.createSession({
      title: "Reconnect",
    });
    await client.sendMessage({ kind: "session", id: thebeSessionId }, "Hello");
    const connection = new AbortController();
    const seen = [];
    await client.streamSessionLogFor(
      thebeSessionId,
      0,
      (event) => {
        seen.push(event.type);
        if (event.type === "session_end") connection.abort();
      },
      connection.signal
    );
    expect(sessions).toBe(2);
    expect(seen.filter((event) => event === "text_delta")).toHaveLength(1);
    expect(seen.at(-1)).toBe("session_end");
  });

  it("queues a follow-up while an existing chat turn is held", async () => {
    const { fake, client } = open();
    fake.queueTurns([{ kind: "hang" }]);
    const { thebeSessionId } = await client.createSession({ title: "Queue" });
    const target = { kind: "session", id: thebeSessionId };
    const running = client
      .sendMessage(target, "First message")
      .catch(() => undefined);
    try {
      await vi.waitFor(async () => {
        const sessions = await client.listSessions();
        expect(sessions[0].status).toBe("running");
      });
      await expect(
        client.sendMessage(target, "Continue after that", { mode: "followUp" })
      ).resolves.toMatchObject({ thebeSessionId });
    } finally {
      await client.interruptSession(target);
      await running;
    }
  });

  it("connects and disconnects a provider using Core's authorization callback", async () => {
    const { client } = open();
    const { oauthProviders } = await client.listProviders();
    const provider = oauthProviders[0];
    expect(await client.authorizeProvider(provider.id)).toMatchObject({
      pending: true,
      providerId: provider.id,
    });
    expect(
      await client.submitProviderCallback(provider.id, "browser-code")
    ).toMatchObject({ ok: true });
    expect((await client.listProviders()).providers).toContainEqual(
      expect.objectContaining({ id: provider.id, authStatus: "connected" })
    );
    await client.logoutProvider(provider.id);
    expect((await client.listProviders()).providers).toContainEqual(
      expect.objectContaining({ id: provider.id, authStatus: "missing" })
    );
  });
});

it("preserves the configured model when changing a schedule title", async () => {
  const { buildInput, formFromSchedule } =
    await import("../web/lib/schedule-form.js");
  const form = formFromSchedule({
    title: "Original",
    goal: "Inspect the library",
    startAt: "2027-01-01T08:00:00.000Z",
    model: { providerId: "custom", modelId: "configured-model" },
  });
  expect(buildInput({ ...form, title: "Renamed" })).toMatchObject({
    errors: [],
    input: {
      title: "Renamed",
      model: { providerId: "custom", modelId: "configured-model" },
    },
  });
});

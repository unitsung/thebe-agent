import { afterEach, describe, expect, it, vi } from "vitest";
import { createThebeApp } from "../../../src/app/create.ts";
import { createFakeRuntime } from "../../support/runtime/index.ts";

const apps: ReturnType<typeof createThebeApp>[] = [];

type SessionRef = { thebeSessionId: string; parentThebeSessionId?: string };
type TicketRef = { ticket: { id: string } };
const providerUnavailable = async (): Promise<never> => {
  throw new Error("No container provider in this fixture");
};

function open(runtimeId?: string) {
  const fake = createFakeRuntime({ runtimeId });
  const token = "http-workflow-test";
  const app = createThebeApp({
    runtime: fake.runtime,
    token,
    provider: {
      listContainers: providerUnavailable,
      inspectContainer: providerUnavailable,
      getContainerLogs: providerUnavailable,
      getStatusSummary: providerUnavailable,
    },
  });
  apps.push(app);

  function request(path: string, init?: RequestInit) {
    const headers = new Headers(init?.headers);
    headers.set("X-Thebe-Token", token);
    return app.handler.handle(
      new Request(`http://127.0.0.1:8787${path}`, { ...init, headers })
    );
  }

  async function json<T = unknown>(
    path: string,
    init?: RequestInit,
    status = 200
  ) {
    const response = await request(path, init);
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(status);
    return body as T;
  }

  function post<T = unknown>(path: string, body: unknown = {}, status = 200) {
    return json<T>(
      path,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
      status
    );
  }

  return { fake, request, json, post };
}

afterEach(async () => {
  for (const app of apps.splice(0)) await app.agent.quiesce();
});

describe("Session HTTP workflows", () => {
  it("reads fork points and branches at the selected user turn", async () => {
    const { fake, json, post } = open();
    fake.queueTurns([
      { kind: "text", text: "First reply" },
      { kind: "text", text: "Second reply" },
    ]);
    const { thebeSessionId } = await post<SessionRef>(
      "/v1/session",
      { title: "Root" },
      201
    );
    const path = `/v1/session/${thebeSessionId}`;
    await post(`${path}/prompt`, { text: "First turn" });
    await post(`${path}/prompt`, { text: "Second turn" });
    const { points } = await json<{ points: { entryId: string }[] }>(
      `${path}/fork-points`
    );
    expect(points).toMatchObject([
      { text: "First turn" },
      { text: "Second turn" },
    ]);
    const branch = await post<SessionRef>(
      `${path}/fork`,
      { mode: "new_session", messageId: points[1]!.entryId },
      201
    );
    expect(branch.parentThebeSessionId).toBe(thebeSessionId);
    const { messages } = await json<{ messages: unknown[] }>(
      `/v1/session/${branch.thebeSessionId}/message`
    );
    expect(messages).toMatchObject([
      { text: "First turn" },
      { text: "First reply" },
      { text: "Second turn" },
    ]);
  });

  it("reports that the selected DSH runtime cannot fork", async () => {
    const { json, post } = open("deepseek-harness");
    const { thebeSessionId } = await post<SessionRef>(
      "/v1/session",
      { title: "DSH chat" },
      201
    );
    expect(
      await json(`/v1/session/${thebeSessionId}/fork-points`, {}, 501)
    ).toMatchObject({ code: "feature_not_implemented" });
  });

  it("reconnects to a session log at the next event after disconnect", async () => {
    const { fake, request, post } = open();
    fake.queueTurns([{ kind: "text", text: "A result" }]);
    const { thebeSessionId } = await post<SessionRef>("/v1/session", {}, 201);
    const path = `/v1/session/${thebeSessionId}`;
    await post(`${path}/prompt`, { text: "Hello" });
    const log = `${path}/log?follow=true`;
    const first = await request(log);
    expect(first.headers.get("content-type")).toContain("text/event-stream");
    const reader = first.body!.getReader();
    const decoder = new TextDecoder();
    const initial = decoder.decode((await reader.read()).value);
    await reader.cancel();
    const lastId = Number(initial.match(/^id: (\d+)$/m)?.[1]);
    expect(Number.isInteger(lastId)).toBe(true);
    const next = lastId + 1;

    const replay = await request(`${log}&after=${next}`, {
      signal: AbortSignal.timeout(2000),
    });
    const resumed = replay.body!.getReader();
    let frames = "";
    try {
      while (!frames.includes("event: session_end")) {
        const frame = await resumed.read();
        expect(frame.done, frames).toBe(false);
        frames += decoder.decode(frame.value);
      }
      expect(frames.startsWith(`id: ${next}\n`)).toBe(true);
      expect((initial + frames).match(/event: text_delta/g)).toHaveLength(1);
    } finally {
      await resumed.cancel();
    }
  });

  it("queues a follow-up during an active turn", async () => {
    const { fake, json, post, request } = open();
    fake.queueTurns([{ kind: "hang" }]);
    const { thebeSessionId } = await post<SessionRef>("/v1/session", {}, 201);
    const path = `/v1/session/${thebeSessionId}`;
    const running = request(`${path}/prompt`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "First message" }),
    });
    try {
      await vi.waitFor(async () => {
        const { sessions } = await json<{ sessions: { status: string }[] }>(
          "/v1/session"
        );
        expect(sessions[0]?.status).toBe("running");
      });
      expect(
        await post(`${path}/prompt`, {
          text: "Continue after that",
          mode: "followUp",
        })
      ).toMatchObject({ thebeSessionId });
    } finally {
      await post(`${path}/interrupt`);
      await running;
    }
  });
});

describe("Ticket HTTP workflows", () => {
  it("adds guidance to the same live Ticket after a replayed delegation", async () => {
    const { fake, json, post } = open();
    fake.queueTurns([{ kind: "hang" }]);
    const input = {
      task: "Inspect the library",
      idempotencyKey: "replayed-ticket",
    };
    const {
      ticket: { id },
    } = await post<TicketRef>("/v1/tickets", input, 201);
    const path = `/v1/tickets/${id}`;
    expect(await post("/v1/tickets", input)).toMatchObject({
      reused: true,
      ticket: { id },
    });
    expect(
      await post(`${path}/note`, { note: "Check the Movies library" })
    ).toMatchObject({ ticket: { id } });
    expect(await json(`${path}/execution`)).toMatchObject({
      ticket: { id },
      stage: "running",
    });
    await post(`${path}/stop`);
  });

  it("denies a Ticket's pending permission and rejects a repeated decision", async () => {
    const { fake, json, post } = open();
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
    const {
      ticket: { id },
    } = await post<TicketRef>(
      "/v1/tickets",
      {
        task: "Update an index",
        idempotencyKey: "denied-ticket",
      },
      201
    );
    const path = `/v1/tickets/${id}`;
    const pending = await vi.waitFor(async () => {
      const snapshot = await json<{ pendingPermissions: { id: string }[] }>(
        `${path}/execution`
      );
      expect(snapshot.pendingPermissions).toHaveLength(1);
      return snapshot.pendingPermissions[0];
    });
    const denial = { permissionId: pending!.id, permissionDecision: "deny" };
    expect(await post(`${path}/reply`, denial)).toMatchObject({
      pendingPermissions: [],
    });
    await post(`${path}/reply`, denial, 404);
  });
});

it("reopens a worker log after disconnect and cancels the selected worker", async () => {
  const { fake, json, post, request } = open();
  fake.queueTurns([{ kind: "hang" }]);
  const { thebeSessionId } = await post<SessionRef>(
    "/v1/session",
    { title: "Worker parent" },
    201
  );
  const { profiles } = await json<{ profiles: { name: string }[] }>(
    "/v1/subagents/profiles"
  );
  const worker = await post<{ runId: string }>(
    "/v1/subagents",
    {
      profileName: profiles[0]!.name,
      parentSessionId: thebeSessionId,
      task: "Inspect work without changing it",
    },
    201
  );
  const path = `/v1/subagents/${worker.runId}`;
  for (let connection = 0; connection < 2; connection += 1) {
    const response = await request(`${path}/log`, {
      headers: { accept: "text/event-stream" },
    });
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    expect(first).toContain("event: worker_update");
    expect(first).toContain(`"runId":"${worker.runId}"`);
  }
  expect(await post(`${path}/cancel`)).toMatchObject({ status: "cancelled" });
  expect(await json(path)).toMatchObject({
    status: "cancelled",
    parentSessionId: thebeSessionId,
  });
});

it("connects and disconnects a provider through Core HTTP", async () => {
  const { json, post } = open();
  const providersPath = "/v1/provider?all=true";
  type ProviderList = {
    oauthProviders: { id: string }[];
    providers: unknown[];
  };
  const { oauthProviders } = await json<ProviderList>(providersPath);
  const { id } = oauthProviders[0]!;
  const path = `/v1/provider/${id}/oauth`;
  expect(await post(`${path}/authorize`, {}, 202)).toMatchObject({
    pending: true,
    providerId: id,
  });
  expect(
    await post(`${path}/callback`, { code: "browser-code" })
  ).toMatchObject({ ok: true });
  expect((await json<ProviderList>(providersPath)).providers).toContainEqual(
    expect.objectContaining({ id, authStatus: "connected" })
  );
  await json(`/v1/auth/${id}`, { method: "DELETE" });
  expect((await json<ProviderList>(providersPath)).providers).toContainEqual(
    expect.objectContaining({ id, authStatus: "missing" })
  );
});

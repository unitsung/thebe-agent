import { describe, expect, it } from "vitest";
import { createThebeAgent } from "../../../../../src/agent/create.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";
import { createThebeHttpRouter } from "../../../../../src/delivery/http/router.ts";
import { createOpenApiDocument } from "../../../../../src/delivery/http/openapi.ts";

describe("schedule product HTTP", () => {
  it("supports the complete management lifecycle and starts a linked durable Goal", async () => {
    const fake = createFakeRuntime();
    fake.queueTurns([
      { kind: "text", text: "Completed" },
      {
        kind: "text",
        text: "VERDICT: pass\nEVIDENCE: Checked\nREMAINING: none",
      },
    ]);
    const agent = createThebeAgent({
      runtime: fake.runtime,
      provider: {
        listContainers: async () => [],
        inspectContainer: async () => {
          throw new Error("unused");
        },
        getContainerLogs: async () => {
          throw new Error("unused");
        },
        getStatusSummary: async () => {
          throw new Error("unused");
        },
      },
    });
    const router = createThebeHttpRouter({ agent, version: "test" });
    const request = (path: string, method = "GET", body?: unknown) =>
      router.handle(
        new Request(`http://127.0.0.1:8787/v1/schedules${path}`, {
          method,
          headers: { "content-type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        })
      );
    const input = {
      title: "Check",
      goal: "Check health",
      startAt: "2099-01-01T00:00:00Z",
      intervalMinutes: 60,
    };
    const creation = { ...input, requestId: "1".repeat(32) };
    const response = await request("", "POST", creation);
    expect(response.status).toBe(201);
    const created = (await response.json()) as { id: string };
    expect(await (await request("", "POST", creation)).json()).toMatchObject({
      id: created.id,
    });
    expect(
      (await request("", "POST", { ...creation, goal: "changed" })).status
    ).toBe(409);
    expect(
      (
        await request("/" + created.id + "/run", "POST", {
          requestId: "invalid",
        })
      ).status
    ).toBe(400);
    expect((await request(`/${created.id}`)).status).toBe(200);
    expect(
      (await request(`/${created.id}`, "PATCH", { enabled: "yes" })).status
    ).toBe(400);
    expect(
      (await request("", "POST", { ...input, intervalMinutes: -1 })).status
    ).toBe(400);
    // A cron schedule starts at its first match at or after startAt, read in its own zone.
    const { intervalMinutes: _unused, ...base } = input;
    const cronRow = await request("", "POST", {
      ...base,
      cron: "0 9 * * *",
      timeZone: "Asia/Shanghai",
    });
    expect(cronRow.status).toBe(201);
    const cronCreated = (await cronRow.json()) as {
      id: string;
      cron: string;
      timeZone: string;
      nextRunAt: string;
    };
    expect(cronCreated.cron).toBe("0 9 * * *");
    expect(cronCreated.nextRunAt).toBe("2099-01-01T01:00:00.000Z");
    expect((await request(`/${cronCreated.id}`, "DELETE")).status).toBeLessThan(
      300
    );
    for (const bad of [
      { ...base, cron: "0 9 * *" },
      { ...base, cron: "0 9 * * *", intervalMinutes: 60 },
      { ...base, cron: "0 9 * * *", timeZone: "Mars/Base" },
    ]) {
      expect((await request("", "POST", bad)).status).toBe(400);
    }
    const updated = (await (
      await request(`/${created.id}`, "PUT", { ...input, title: "Updated" })
    ).json()) as { title: string };
    expect(updated.title).toBe("Updated");
    expect(
      (await request(`/${created.id}`, "PATCH", { enabled: false })).status
    ).toBe(200);
    const run = (await (
      await request(`/${created.id}/run`, "POST", { requestId: "2".repeat(32) })
    ).json()) as {
      lastSessionId: string;
      enabled: boolean;
      nextRunAt?: string;
    };
    expect(run.lastSessionId).toEqual(expect.any(String));
    expect(run.enabled).toBe(false);
    // Scheduled Goal must appear in /v1/tickets immediately without waiting for Core restart.
    const ticketsRes = await router.handle(
      new Request("http://127.0.0.1:8787/v1/tickets")
    );
    expect(ticketsRes.status).toBe(200);
    const ticketsBody = (await ticketsRes.json()) as {
      tickets: Array<{ links: { legacyGoalId?: string }; title: string }>;
    };
    expect(
      ticketsBody.tickets.some(
        (row) => row.links.legacyGoalId === run.lastSessionId
      )
    ).toBe(true);
    await agent.waitGoal(run.lastSessionId);
    expect(
      (
        await request("/" + created.id + "/run", "POST", {
          requestId: "2".repeat(32),
        })
      ).status
    ).toBe(409);
    expect(
      (await agent.listGoals()).some(
        (goal) => goal.thebeSessionId === run.lastSessionId
      )
    ).toBe(true);
    await agent.quiesce();
    expect(
      (await request(`/${created.id}`, "PATCH", { enabled: true })).status
    ).toBe(503);
    await agent.unquiesce();
    expect((await request(`/${created.id}`, "DELETE")).status).toBe(200);
    expect((await request(`/${created.id}`)).status).toBe(404);
    expect(await (await request("")).json()).toEqual({ schedules: [] });
    await agent.quiesce();
    const document = createOpenApiDocument("test");
    expect(document.paths["/v1/schedules"]?.post).toBeDefined();
    expect(document.components.schemas.GoalSchedule).toBeDefined();
    expect(document.paths["/v1/schedules"]?.get?.parameters).toMatchObject([
      { name: "kind", in: "query", schema: { enum: ["recipe"] } },
    ]);
    expect(document.components.schemas.RecipeScheduleInput).toMatchObject({
      additionalProperties: false,
      properties: {
        recipe: {
          anyOf: expect.arrayContaining([
            expect.objectContaining({
              additionalProperties: false,
              properties: expect.objectContaining({
                capability: expect.objectContaining({
                  enum: ["container_list", "download_list"],
                }),
              }),
            }),
            expect.objectContaining({
              additionalProperties: false,
              properties: expect.objectContaining({
                capability: expect.objectContaining({
                  enum: ["storage_space"],
                }),
              }),
              required: expect.arrayContaining([
                "alertBelowPercent",
                "recoverAtPercent",
                "consecutiveChecks",
              ]),
            }),
          ]),
        },
      },
    });
    expect(document.components.schemas.RecipeSchedule).toMatchObject({
      properties: {
        quarantined: { type: "boolean" },
        lastInspection: { properties: { findings: { maxItems: 10 } } },
      },
    });
  });

  it("keeps the chosen model and runs the Goal session on it", async () => {
    const fake = createFakeRuntime();
    fake.queueTurns([
      { kind: "text", text: "Completed" },
      {
        kind: "text",
        text: "VERDICT: pass\nEVIDENCE: Checked\nREMAINING: none",
      },
    ]);
    const unused = async () => {
      throw new Error("unused");
    };
    const createdWith: unknown[] = [];
    const createSession = fake.runtime.createSession.bind(fake.runtime);
    fake.runtime.createSession = async (create) => {
      createdWith.push(create.model);
      return createSession(create);
    };
    const agent = createThebeAgent({
      runtime: fake.runtime,
      provider: {
        listContainers: async () => [],
        inspectContainer: unused,
        getContainerLogs: unused,
        getStatusSummary: unused,
      },
    });
    const router = createThebeHttpRouter({ agent, version: "test" });
    const send = (path: string, method: string, body?: unknown) =>
      router.handle(
        new Request(`http://127.0.0.1:8787/v1/schedules${path}`, {
          method,
          headers: { "content-type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        })
      );
    const input = {
      title: "Check",
      goal: "Check health",
      startAt: "2099-01-01T00:00:00Z",
      intervalMinutes: 60,
    };
    expect(
      (await send("", "POST", { ...input, model: { providerId: "fake" } }))
        .status
    ).toBe(400);
    const created = (await (
      await send("", "POST", {
        ...input,
        model: { providerId: "fake", modelId: "fake-2" },
      })
    ).json()) as { id: string; model: unknown };
    expect(created.model).toEqual({ providerId: "fake", modelId: "fake-2" });
    const cleared = (await (
      await send(`/${created.id}`, "PUT", input)
    ).json()) as { model?: unknown };
    expect(cleared.model).toBeUndefined();
    await send(`/${created.id}`, "PUT", {
      ...input,
      model: { providerId: "fake", modelId: "fake-2" },
    });
    const run = (await (await send(`/${created.id}/run`, "POST")).json()) as {
      lastSessionId: string;
    };
    expect(createdWith.at(-1)).toEqual({
      providerId: "fake",
      modelId: "fake-2",
    });
    await agent.waitGoal(run.lastSessionId);
  });

  it("rejects malformed percent-encoding in schedule ids with 400 invalid_body", async () => {
    const fake = createFakeRuntime();
    const agent = createThebeAgent({
      runtime: fake.runtime,
      provider: {
        listContainers: async () => [],
        inspectContainer: async () => {
          throw new Error("unused");
        },
        getContainerLogs: async () => "",
        getStatusSummary: async () => ({
          totalContainers: 0,
          runningContainers: 0,
          pausedContainers: 0,
          exitedContainers: 0,
          lastUpdated: 1,
        }),
      },
    });
    const router = createThebeHttpRouter({ agent, version: "test" });
    for (const [method, path, body] of [
      ["GET", "/v1/schedules/%E0", undefined],
      ["DELETE", "/v1/schedules/%E0", undefined],
      ["PATCH", "/v1/schedules/%E0", { enabled: false }],
      ["POST", "/v1/schedules/%E0/run", undefined],
    ] as const) {
      const res = await router.handle(
        new Request(`http://127.0.0.1:8787${path}`, {
          method,
          ...(body
            ? {
                headers: { "content-type": "application/json" },
                body: JSON.stringify(body),
              }
            : {}),
        })
      );
      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toMatchObject({
        ok: false,
        code: "invalid_body",
      });
    }
  });
});

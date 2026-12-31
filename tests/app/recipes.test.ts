import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { LocalFilesProvider } from "../../src/plugins/storage/pipeline/local-files.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  ProviderError,
  type ContainerSummary,
} from "../../src/agent/capabilities/containers.ts";
import type {
  DownloadItem,
  DownloadProvider,
} from "../../src/agent/capabilities/pipeline/interface.ts";
import { createAgentDownloadHub } from "../../src/app/services/downloads-service.ts";
import { saveIntegrationsConfig } from "../../src/app/config/integrations-config.ts";
import { createThebeApp } from "../../src/app/create.ts";
import { createMcpClientRegistry } from "../../src/plugins/integrations/mcp/index.ts";
import { ArcaneAdapter } from "../../src/plugins/infrastructure/arcane/adapter.ts";
import { DockerEngineAdapter } from "../../src/plugins/infrastructure/docker/adapter.ts";
import { QBittorrentDownloadProvider } from "../../src/plugins/storage/qbittorrent/downloads.ts";
import { Aria2DownloadProvider } from "../../src/plugins/storage/pipeline/aria2-downloads.ts";
import { createFakeRuntime } from "../support/runtime/index.ts";
import { createNotificationService } from "../../src/agent/communication/notifications/service.ts";

const startAt = "2026-12-18T12:00:00.000Z";
let dir: string;
let app: ReturnType<typeof createThebeApp>;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "thebe-recipes-"));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(async () => {
  vi.useRealTimers();
  await app.agent.quiesce();
  await rm(dir, { recursive: true, force: true });
});

const healthy: ContainerSummary = {
  id: "web",
  name: "app",
  image: "image",
  state: "running",
  health: "healthy",
  status: "Up",
  created: 0,
};

function start(extra: Partial<Parameters<typeof createThebeApp>[0]> = {}) {
  const { runtime } = createFakeRuntime();
  const create = vi.spyOn(runtime, "createSession");
  const resume = vi.spyOn(runtime, "resumeSession");
  const listContainers = vi.fn(async (): Promise<ContainerSummary[]> => [
    healthy,
  ]);
  app = createThebeApp({
    runtime,
    token: "test-token",
    mcp: createMcpClientRegistry({ cwd: dir, homeDir: dir, env: {} }),
    provider: {
      listContainers,
      inspectContainer: vi.fn(),
      getContainerLogs: vi.fn(),
      getStatusSummary: vi.fn(),
    },
    auditPath: join(dir, "audit.jsonl"),
    agentStoreDir: dir,
    machines: { configDir: dir, env: {}, containerConnection: "arcane" },
    now: () => new Date(startAt),
    dailyBackgroundTokenBudget: 0,
    ...extra,
  });
  return { agent: app.agent, create, resume, listContainers };
}
function request(path: string, method = "GET", body?: unknown) {
  return app.handler.handle(
    new Request("http://127.0.0.1:8787/v1/" + path, {
      method,
      headers: {
        "content-type": "application/json",
        "X-Thebe-Token": "test-token",
      },
      body: JSON.stringify(body),
    })
  );
}
async function input(serviceType = "arcane") {
  const { instances } = (await (await request("instances")).json()) as {
    instances: {
      instanceId: string;
      connectionRevision: string;
      serviceType: string;
    }[];
  };
  const { instanceId, connectionRevision } = instances.find(
    (row) => row.serviceType === serviceType
  )!;
  return {
    kind: "recipe",
    title: "Check NAS",
    startAt,
    intervalMinutes: 5,
    recipe: {
      instanceId,
      connectionRevision,
      capability: ["arcane", "docker_proxy"].includes(serviceType)
        ? "container_list"
        : "download_list",
      contract: "inspection.v1",
      assertion: "no_anomalies",
    },
  };
}

async function createVolumeInspection() {
  const child = await mkdtemp(join(dir, "volume-"));
  await writeFile(
    join(dir, "config.json"),
    JSON.stringify({
      storage: {
        backends: [{ id: "disk", type: "local", roots: [dir, child] }],
      },
    })
  );
  const first = start();
  const base = await input("local");
  const recipe = {
    ...base.recipe,
    capability: "storage_space",
    alertBelowPercent: 10,
    recoverAtPercent: 20,
    consecutiveChecks: 2,
  };
  expect(
    (
      await request("schedules", "POST", {
        ...base,
        recipe: { ...recipe, recoverAtPercent: 9 },
      })
    ).status
  ).toBe(400);
  const { id } = (await (
    await request("schedules", "POST", { ...base, recipe })
  ).json()) as { id: string };
  const run = async () =>
    (await (await request("schedules/" + id + "/run", "POST")).json()) as {
      lastInspection: { status: string };
    };
  return { child, first, run };
}

it("counts a real volume once across nested roots without exposing paths", async () => {
  const { run } = await createVolumeInspection();
  const real = await run();
  expect(real).toMatchObject({
    lastInspection: {
      checked: 1,
      volumes: [{ totalBytes: expect.any(Number) }],
    },
  });
  expect(JSON.stringify(real)).not.toContain(dir);
});

it("tracks unique volumes across restart, hysteresis and lost mounts without model work", async () => {
  const { child, first, run } = await createVolumeInspection();
  const original = LocalFilesProvider.prototype.inspectionRoots;
  let availableBytes = 0;
  let totalBytes = 100;
  const mock = vi
    .spyOn(LocalFilesProvider.prototype, "inspectionRoots")
    .mockImplementation(function (this: LocalFilesProvider) {
      return original.call(this).map((root) => ({
        ...root,
        space: async () => ({ availableBytes, totalBytes }),
      }));
    });
  try {
    const status = async () => (await run()).lastInspection.status;
    expect(await status()).toBe("watching");
    await first.agent.quiesce();
    const second = start();
    expect(await status()).toBe("anomaly");
    availableBytes = 15;
    expect(await status()).toBe("anomaly");
    totalBytes = 0;
    expect(await status()).toBe("capacity_unknown");
    totalBytes = 100;
    await rename(child, child + "-away");
    expect(await status()).toBe("mount_changed");
    await rename(child + "-away", child);
    expect(await status()).toBe("anomaly");
    expect(await second.agent.listTickets()).toHaveLength(1);
    availableBytes = 20;
    expect(await status()).toBe("passed");
    availableBytes = 0;
    expect(await status()).toBe("watching");
    expect(await status()).toBe("anomaly");
    expect(await second.agent.listTickets()).toHaveLength(2);
    expect(second.create).not.toHaveBeenCalled();
    expect(first.create).not.toHaveBeenCalled();
    await request("schedules", "POST", await input());
    expect(
      await readFile(join(dir, "schedules", "schedules.json"), "utf8")
    ).not.toContain("storage_space");
    expect(
      await readFile(join(dir, "schedules", "capacity-schedules.json"), "utf8")
    ).toContain("storage_space");
  } finally {
    mock.mockRestore();
  }
});

it("rejects repeated healthy pages instead of satisfying minimum coverage", async () => {
  start({
    provider: new ArcaneAdapter({
      apiKey: "fixture",
      apiStyle: "legacy",
      baseUrl: "https://fixture.invalid",
      fetch: async () =>
        Response.json({ data: [healthy], pagination: { totalItems: 2 } }),
    }),
  });
  const body = await input();
  const { id } = (await (
    await request("schedules", "POST", {
      ...body,
      recipe: { ...body.recipe, minimumChecked: 2 },
    })
  ).json()) as { id: string };
  expect(
    await (await request("schedules/" + id + "/run", "POST")).json()
  ).toMatchObject({
    lastInspection: { status: "contract_drift", checked: 0 },
  });
});

it("keeps the first future run when editing a recurring or one-shot recipe", async () => {
  start();
  const body = await input();
  const { id } = (await (await request("schedules", "POST", body)).json()) as {
    id: string;
  };
  const future = "2026-12-19T13:00:00.000Z";
  for (const intervalMinutes of [10, undefined]) {
    const response = await request("schedules/" + id, "PUT", {
      ...body,
      startAt: future,
      intervalMinutes,
    });
    expect(await response.json()).toMatchObject({
      enabled: true,
      nextRunAt: future,
    });
  }
});

it("ticks and audits a restored recipe with zero budget and no runtime session", async () => {
  const original = start();
  const body = await input();
  const created = await request("schedules", "POST", body);
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: string };
  await expect((await request("schedules")).json()).resolves.toEqual({
    schedules: [],
  });
  await original.agent.quiesce();
  const { agent, create, resume, listContainers } = start();
  const before = await agent.getBackgroundBudgetSummary();
  expect(before.budget.paused).toBe(true);
  await vi.advanceTimersByTimeAsync(1000);
  const run = await agent.getSchedule(id);
  expect(run).toMatchObject({
    kind: "recipe",
    nextRunAt: "2026-12-18T12:05:00.000Z",
    lastRunAt: startAt,
    lastInspection: { status: "passed", checked: 1, anomalies: 0, flags: [] },
  });
  expect(listContainers).toHaveBeenCalledExactlyOnceWith({ inspection: true });
  await expect(
    (await request("schedules?kind=recipe")).json()
  ).resolves.toEqual({ schedules: [run] });
  const { entries } = await agent.listAudit({ method: "schedule.inspect" });
  expect(entries).toMatchObject([
    { subjectId: id, result: "ok", budgetConsumed: 0 },
  ]);
  expect(JSON.parse(entries[0]!.summary!)).toMatchObject({
    status: "passed",
    checked: 1,
    trigger: "scheduled",
  });
  expect((await agent.getBackgroundBudgetSummary()).usage).toEqual(
    before.usage
  );
  expect(await agent.listSessions()).toEqual([]);
  expect(await agent.listTickets()).toEqual([]);
  expect(create).not.toHaveBeenCalled();
  expect(resume).not.toHaveBeenCalled();
});

async function startWithSubscribedDevice() {
  const channelIds: string[] = [];
  const pushIds: string[] = [];
  const notifications = createNotificationService({
    dir: join(dir, "notifications"),
    adapters: [
      {
        id: "webhook",
        accepts: () => true,
        send: async ({ notification }) => {
          channelIds.push(notification.id);
          return { status: "sent" };
        },
      },
    ],
  });
  await notifications.updateSettings({
    targets: [
      {
        id: "test",
        channel: { source: "webhook", thread: "test" },
        categories: "all",
        enabled: true,
      },
    ],
  });
  const notify = vi.spyOn(notifications, "notify");
  const options = {
    notifications,
    pushRelayUrl: "https://relay.example",
    pushPairingRequired: true,
    pushFetch: async (_url, init) => {
      if (init?.method === "GET")
        return Response.json({
          protocol: "thebe-push-v3",
          events: ["thebe.permission", "thebe.ticket"],
        });
      pushIds.push(JSON.parse(String(init?.body)).id);
      return Response.json({ ok: true });
    },
  } satisfies Partial<Parameters<typeof createThebeApp>[0]>;
  const first = start(options);
  const device = (await (
    await request("devices", "POST", {
      token: "test",
      platform: "ios",
      relayDeviceId: "paired",
    })
  ).json()) as { registrationId: string };
  expect(
    (
      await request("push/devices/" + device.registrationId, "PATCH", {
        ticketAlerts: true,
      })
    ).status
  ).toBe(200);
  return { first, options, notify, channelIds, pushIds };
}

it("previews failing containers once per incident without publishing their identities or creating approvals", async () => {
  const bad = {
    ...healthy,
    id: "private-id",
    name: "private-name",
    health: "unhealthy" as const,
  };
  const provider = {
    listContainers: vi.fn(async () => [
      healthy,
      bad,
      { ...healthy, state: "exited" as const, id: "other" },
    ]),
    inspectContainer: vi.fn(async () => ({ ...bad, config: {} })),
    getContainerLogs: vi.fn(async () => "private-log: out of memory"),
    getStatusSummary: vi.fn(),
    restartContainer: vi.fn(),
  };
  const { agent, create } = start({ provider });
  const { id } = (await (
    await request("schedules", "POST", await input())
  ).json()) as { id: string };
  provider.listContainers.mockClear();
  const row = await agent.runSchedule(id);
  if (row.kind !== "recipe") throw new Error("Expected an inspection");
  expect(row.lastInspection).not.toHaveProperty("diagnosis");
  const diagnosis = {
    resource: row.lastInspection!.findings[0]!.resource,
    code: "oom_killed",
    restartSuggested: false,
  };
  const ticketId = row.incident!.ticketId!;
  const ticket = await (await request("tickets/" + ticketId)).json();
  expect(ticket).toMatchObject({ inputs: [{ payload: { diagnosis } }] });
  const incidents = async () =>
    (await request("schedules/" + id + "/incidents")).json();
  expect(await incidents()).toMatchObject({
    items: [{ ticketId, state: "active", diagnosis }],
  });
  expect(provider.listContainers).toHaveBeenCalledTimes(1);
  expect(provider.getStatusSummary).not.toHaveBeenCalled();
  expect(provider.inspectContainer).toHaveBeenCalledWith(bad.id);
  expect(await agent.listActivity("needs_approval")).toEqual([]);
  expect(create).not.toHaveBeenCalled();
  expect(
    JSON.stringify([ticket, row, await agent.listAudit({})])
  ).not.toContain("private-");
  await agent.quiesce();
  const second = start({ provider });
  await second.agent.runSchedule(id);
  expect(await (await request("tickets/" + ticketId)).json()).toEqual(ticket);
  provider.listContainers.mockResolvedValueOnce([healthy]);
  await second.agent.runSchedule(id);
  expect(await incidents()).toMatchObject({
    items: [{ ticketId, state: "recovered", diagnosis }],
  });
  expect(provider.inspectContainer).toHaveBeenCalledTimes(2);
  expect(provider.getContainerLogs).toHaveBeenCalledTimes(2);
  provider.getContainerLogs.mockResolvedValueOnce("");
  await second.agent.runSchedule(id);
  expect(await incidents()).toMatchObject({
    items: expect.arrayContaining([
      expect.objectContaining({
        state: "active",
        diagnosis: {
          resource: diagnosis.resource,
          code: "container_unhealthy",
          restartSuggested: true,
        },
      }),
    ]),
  });
  expect(await second.agent.listActivity("needs_approval")).toEqual([]);
  expect(provider.restartContainer).not.toHaveBeenCalled();
  expect(second.create).not.toHaveBeenCalled();
});

async function restartFixture() {
  const stopped = { ...healthy, state: "exited" as const, health: undefined };
  let current: ContainerSummary = stopped;
  const provider = {
    listContainers: vi.fn(async () => [current]),
    inspectContainer: vi.fn(async () => ({ ...current, config: {} })),
    getContainerLogs: vi.fn(async () => ""),
    getStatusSummary: vi.fn(),
    restartContainer: vi.fn(async () => {
      current = healthy;
    }),
  };
  const { agent, create } = start({ provider });
  const { id } = (await (
    await request("schedules", "POST", await input())
  ).json()) as { id: string };
  const row = await agent.runSchedule(id);
  if (row.kind !== "recipe" || !row.incident?.ticketId)
    throw new Error("Missing incident");
  const ticketId = row.incident.ticketId;
  const base = "schedules/" + id + "/incidents";
  const ask = (body: object = {}, ticket = ticketId) =>
    request(base + "/" + ticket + "/request-restart", "POST", body);
  const approve = (diagnosisRunId: string, resourceId = healthy.id) =>
    request("action", "POST", {
      diagnosisRunId,
      resource: { id: resourceId },
      approval: { approved: true, client: "ios" },
    });
  return {
    agent,
    create,
    id,
    provider,
    ask,
    approve,
    base,
    set: (value: ContainerSummary) => {
      current = value;
    },
    stopped,
  };
}

it("refuses stale incidents, changed containers, unsafe diagnoses and caller-selected actions", async () => {
  const { agent, create, provider, ask, set, stopped } = await restartFixture();
  expect((await ask({ approved: true })).status).toBe(400);
  expect((await ask({}, "0".repeat(32))).status).toBe(409);
  set({ ...stopped, id: "replacement" });
  expect((await ask()).status).toBe(409);
  set(healthy);
  expect((await ask()).status).toBe(409);
  set(stopped);
  provider.getContainerLogs.mockResolvedValueOnce("out of memory");
  expect((await ask()).status).toBe(409);
  provider.inspectContainer.mockResolvedValueOnce({
    ...stopped,
    id: "other",
    config: {},
  });
  expect((await ask()).status).toBe(503);
  provider.listContainers.mockRejectedValueOnce(new Error("private failure"));
  const response = await ask();
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("private");
  expect(await agent.listActivity()).toEqual([]);
  expect(provider.restartContainer).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});

it("does not replace a pending device request for the same container", async () => {
  const { agent, provider, ask } = await restartFixture();
  const existing = await agent.diagnose({
    resource: { kind: "container", id: healthy.id, provider: "unknown" },
  });
  expect(existing.approvalId).toBeTruthy();
  expect((await ask()).status).toBe(409);
  expect(
    (await agent.listActivity("needs_approval")).map((row) => row.id)
  ).toEqual([existing.approvalId]);
  expect(provider.restartContainer).not.toHaveBeenCalled();
});

it("keeps device denial final for the incident and refuses a different action target", async () => {
  const { agent, provider, ask, approve, base } = await restartFixture();
  expect((await ask()).status).toBe(200);
  const [pending] = await agent.listActivity("needs_approval");
  const runId = pending!.diagnosisRunId!;
  expect((await approve(runId, "other")).status).toBe(403);
  expect(
    (await request("activity/" + pending!.id + "/deny", "POST", {})).status
  ).toBe(200);
  const rejected = { approvalId: pending!.id, status: "rejected" };
  expect(await (await ask()).json()).toEqual(rejected);
  expect(await (await request(base)).json()).toMatchObject({
    items: [{ restart: rejected, state: "active" }],
  });
  expect((await approve(runId)).status).toBe(403);
  expect(await agent.listActivity("needs_approval")).toEqual([]);
  expect(provider.restartContainer).not.toHaveBeenCalled();
});

it("keeps the inspection decision across new diagnoses and activity rotation", async () => {
  const { agent, ask, set, provider } = await restartFixture();
  const pending = (await (await ask()).json()) as { approvalId: string };
  const resource = {
    kind: "container",
    id: healthy.id,
    provider: "unknown",
  } as const;
  expect((await agent.diagnose({ resource })).approvalId).toBeUndefined();
  set(healthy);
  await agent.diagnose({ resource });
  expect((await agent.listActivity("needs_approval")).map((r) => r.id)).toEqual(
    [pending.approvalId]
  );
  expect(
    (await request("activity/" + pending.approvalId + "/deny", "POST", {}))
      .status
  ).toBe(200);
  for (let i = 0; i < 55; i++) {
    const id = "different-" + i;
    set({ ...healthy, id });
    await agent.diagnose({ resource: { ...resource, id } });
  }
  expect(await (await ask()).json()).toEqual({
    ...pending,
    status: "rejected",
  });
  expect(await agent.listActivity("needs_approval")).toEqual([]);
  expect(provider.restartContainer).not.toHaveBeenCalled();
});

it("identifies simultaneous exits, binds independent repairs, and confirms recovery only after both writes", async () => {
  const targets = ["one", "two"];
  const fixed = new Set<string>();
  const row = (id: string): ContainerSummary => ({
    ...healthy,
    id,
    ...(fixed.has(id) ? {} : { state: "exited", health: undefined }),
  });
  const restartContainer = vi.fn(async (id: string) => {
    fixed.add(id);
  });
  const startContainer = vi.fn(async (id: string) => {
    fixed.add(id);
  });
  const { agent, create } = start({
    provider: {
      listContainers: async () => targets.map(row),
      inspectContainer: async (id) => ({ ...row(id), config: {} }),
      getContainerLogs: async () => "",
      getStatusSummary: vi.fn(),
      restartContainer,
      startContainer,
    },
  });
  const { id } = (await (
    await request("schedules", "POST", await input())
  ).json()) as { id: string };
  await agent.runSchedule(id);
  const path = "schedules/" + id + "/incidents";
  const read = async () =>
    (
      (await (await request(path)).json()) as {
        items: import("../../src/agent/orchestration/schedules/incident-schema.ts").InspectionIncident[];
      }
    ).items[0]!;
  const incident = await read();
  expect(incident.hypothesis).toEqual({
    resources: 2,
    cause: "simultaneous_exits",
  });
  const base = path + "/" + incident.ticketId + "/request-";
  const resource = incident.additionalDiagnoses![0]!.resource;
  expect(
    (await request(base + "start", "POST", { resource: "private" })).status
  ).toBe(400);
  expect(
    (await request(base + "start", "POST", { resource: "f".repeat(32) })).status
  ).toBe(409);
  expect((await request(base + "start", "POST", { resource })).status).toBe(
    200
  );
  expect((await request(base + "restart", "POST", { resource })).status).toBe(
    409
  );
  expect((await request(base + "restart", "POST", {})).status).toBe(200);
  const waiting = await agent.listActivity("needs_approval");
  expect(waiting).toHaveLength(2);
  expect((await read()).additionalRepairs).toMatchObject([
    { resource, status: "pending", operation: "start" },
  ]);
  const execute = (actionId: string, override?: string) => {
    const action = waiting.find((r) => r.actionId === actionId)!;
    return request("action", "POST", {
      actionId: override ?? actionId,
      resource: action.resource,
      diagnosisRunId: action.diagnosisRunId,
      approval: { approved: true, client: "ios" },
    });
  };
  expect((await execute("container_start", "container_restart")).status).toBe(
    403
  );
  expect(restartContainer).not.toHaveBeenCalled();
  expect((await execute("container_start")).status).toBe(200);
  expect(await read()).toMatchObject({
    state: "active",
    additionalRepairs: [{ operation: "start", status: "succeeded" }],
    restart: { status: "pending" },
  });
  expect((await execute("container_restart")).status).toBe(200);
  expect(await read()).toMatchObject({
    state: "recovered",
    restart: { status: "succeeded" },
  });
  await execute("container_start");
  expect(startContainer).toHaveBeenCalledTimes(1);
  expect(restartContainer).toHaveBeenCalledTimes(1);
  expect(fixed.size).toBe(2);
  expect(create).not.toHaveBeenCalled();
});

it("withdraws pending approval on recovery and prevents a delayed restart", async () => {
  const { agent, id, provider, ask, set, approve } = await restartFixture();
  expect((await ask()).status).toBe(200);
  const [pending] = await agent.listActivity("needs_approval");
  const runId = pending!.diagnosisRunId!;
  set(healthy);
  expect((await approve(runId)).status).toBe(403);
  await agent.runSchedule(id);
  expect(await agent.listActivity("needs_approval")).toEqual([]);
  expect((await approve(pending!.id)).status).toBe(403);
  expect((await ask()).status).toBe(409);
  expect((await approve(runId)).status).toBe(403);
  expect(provider.restartContainer).not.toHaveBeenCalled();
});

it("still opens the incident when a preview times out and never reads logs after the deadline", async () => {
  const bad = { ...healthy, state: "exited" as const, config: {} };
  let started!: () => void;
  const inspecting = new Promise<void>((resolve) => {
    started = resolve;
  });
  let finish!: (row: typeof bad) => void;
  const late = new Promise<typeof bad>((resolve) => {
    finish = resolve;
  });
  const getContainerLogs = vi.fn();
  const { agent } = start({
    provider: {
      listContainers: async () => [bad],
      inspectContainer: () => {
        started();
        return late;
      },
      getContainerLogs,
      getStatusSummary: vi.fn(),
    },
  });
  const { id } = (await (
    await request("schedules", "POST", await input())
  ).json()) as { id: string };
  const run = agent.runSchedule(id);
  await inspecting;
  await vi.advanceTimersByTimeAsync(3_000);
  expect(await run).toMatchObject({ lastInspection: { status: "anomaly" } });
  finish(bad);
  await vi.advanceTimersByTimeAsync(0);
  expect(getContainerLogs).not.toHaveBeenCalled();
  const tickets = await agent.listTickets();
  expect(tickets).toHaveLength(1);
  expect(tickets[0]!.inputs[0]!.payload).not.toHaveProperty("diagnosis");
});

it("opens one evidence-backed Ticket and owner notice per incident, including across restart", async () => {
  const { first, options, notify, channelIds, pushIds } =
    await startWithSubscribedDevice();
  const { notifications } = options;
  const body = await input();
  const { id } = (await (await request("schedules", "POST", body)).json()) as {
    id: string;
  };
  const bad: ContainerSummary = {
    ...healthy,
    id: "untrusted-id",
    name: "password=secret value",
    health: "unhealthy",
  };
  first.listContainers.mockResolvedValue([healthy, bad]);
  const run = () => request("schedules/" + id + "/run", "POST");
  await Promise.all([run(), run()]);
  const tickets = await first.agent.listTickets();
  expect(tickets).toHaveLength(1);
  const ticketId = tickets[0]!.id;
  const triggerId = tickets[0]!.inputs[0]!.triggerId;
  expect(tickets[0]).toMatchObject({
    mandate: { requester: "schedule" },
    assignments: [],
    origins: [{ source: "schedule", kind: "anomaly" }],
    inputs: [
      {
        at: startAt,
        payload: {
          scheduleId: id,
          recipe: body.recipe,
          status: "anomaly",
          trigger: "manual",
          checked: 2,
          anomalies: 1,
          findings: [{ reason: "unhealthy" }],
        },
      },
    ],
  });
  expect(notify).toHaveBeenCalledWith(
    expect.objectContaining({ ticketId, category: "attention" })
  );
  expect(await (await request("tickets/" + ticketId)).json()).toEqual(
    tickets[0]
  );
  await notifications.flush();
  await vi.waitFor(() => expect(pushIds).toEqual(["recipe-" + triggerId]));
  expect(channelIds).toEqual(pushIds);
  await first.agent.quiesce();
  const second = start(options);
  for (const [code, status] of [
    ["UNREACHABLE", "offline"],
    ["UNAUTHORIZED", "unauthorized"],
  ] as const) {
    second.listContainers.mockRejectedValueOnce(
      new ProviderError(code, "secret value")
    );
    expect(await (await run()).json()).toMatchObject({
      incident: { triggerId, ticketId },
      lastInspection: { status },
    });
  }
  second.listContainers.mockResolvedValue([bad]);
  const repeated = await (await run()).json();
  expect(repeated).toMatchObject({
    incident: { ticketId, triggerId },
    lastInspection: { status: "anomaly", checked: 1 },
  });
  expect(await second.agent.listTickets()).toEqual(tickets);
  expect(notify).toHaveBeenCalledTimes(1);
  const audit = await second.agent.listAudit({ method: "schedule.inspect" });
  expect(
    JSON.stringify([repeated, tickets, audit, notify.mock.calls])
  ).not.toMatch(/untrusted-id|secret value/);
  second.listContainers
    .mockResolvedValueOnce([healthy])
    .mockResolvedValueOnce([healthy]);
  expect(await (await run()).json()).not.toHaveProperty("incident");
  expect(await (await run()).json()).not.toHaveProperty("incident");
  const recovered = await (await request("tickets/" + ticketId)).json();
  expect(recovered).toMatchObject({
    id: ticketId,
    assignments: [],
    inputs: [
      { triggerId, kind: "anomaly" },
      {
        kind: "recovered",
        payload: {
          recoveredTriggerId: triggerId,
          status: "passed",
          checked: 1,
          anomalies: 0,
          findings: [],
        },
      },
    ],
  });
  expect(notify).toHaveBeenCalledTimes(1);
  const next = await second.agent.runSchedule(id);
  if (next.kind !== "recipe" || !next.incident)
    throw new Error("Expected a new incident");
  const nextTriggerId = next.incident.triggerId;
  expect(nextTriggerId).not.toBe(triggerId);
  expect(next.incident.ticketId).not.toBe(ticketId);
  const history = await second.agent.listAudit({ method: "schedule.inspect" });
  expect(history.entries.map((entry) => JSON.parse(entry.summary!))).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ status: "passed", triggerId, ticketId }),
      expect.objectContaining({ status: "anomaly", triggerId: nextTriggerId }),
    ])
  );
  await notifications.flush();
  await vi.waitFor(() =>
    expect(pushIds).toEqual(["recipe-" + triggerId, "recipe-" + nextTriggerId])
  );
  expect(channelIds).toEqual(pushIds);
  expect(await second.agent.listTickets()).toHaveLength(2);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(second.create).not.toHaveBeenCalled();
});

it("restores pending opening diagnoses after a Ticket write failure and restart", async () => {
  const bad = { ...healthy, health: "unhealthy" as const };
  const provider = {
    listContainers: vi.fn(async () => [bad]),
    inspectContainer: vi.fn(async () => ({ ...bad, config: {} })),
    getContainerLogs: vi.fn(async () => ""),
    getStatusSummary: vi.fn(),
    restartContainer: vi.fn(),
  };
  const first = start({ provider });
  const { id } = (await (
    await request("schedules", "POST", await input())
  ).json()) as { id: string };
  const path = join(dir, "tickets");
  await rm(path, { recursive: true, force: true });
  await writeFile(path, "");
  const pending = await first.agent.runSchedule(id);
  if (pending.kind !== "recipe") throw new Error("Expected an inspection");
  const diagnosis = pending.incident?.openingDiagnoses?.diagnosis;
  expect(diagnosis).toMatchObject({
    code: "container_unhealthy",
    restartSuggested: true,
  });
  await first.agent.quiesce();
  await rm(path);
  provider.inspectContainer.mockClear();
  const second = start({
    provider,
    now: () => new Date("2026-12-18T12:01:00Z"),
  });
  await vi.advanceTimersByTimeAsync(1000);
  const row = await second.agent.getSchedule(id);
  expect(row).toMatchObject({ incident: { ticketId: expect.any(String) } });
  expect(row).not.toHaveProperty("incident.openingDiagnoses");
  expect(await second.agent.listTickets()).toMatchObject([
    { inputs: [{ payload: { diagnosis } }] },
  ]);
  expect(provider.inspectContainer).not.toHaveBeenCalled();
});

it("retries recovery evidence after a Ticket write failure without another read or notification", async () => {
  const notifications = createNotificationService({});
  const notify = vi.spyOn(notifications, "notify");
  const first = start({ notifications });
  const { id } = (await (
    await request("schedules", "POST", await input())
  ).json()) as { id: string };
  first.listContainers.mockResolvedValueOnce([
    { ...healthy, health: "unhealthy" },
  ]);
  await vi.advanceTimersByTimeAsync(1000);
  const incident = await first.agent.getSchedule(id);
  if (incident.kind !== "recipe" || !incident.incident?.ticketId)
    throw new Error("Expected a scheduled incident");
  const { ticketId } = incident.incident;
  const path = join(dir, "tickets");
  await rename(path, path + ".saved");
  await writeFile(path, "");
  const pending = await first.agent.runSchedule(id);
  expect(pending).toMatchObject({
    lastInspection: { status: "passed" },
    lastError: "Inspection recovery pending.",
    incident: { ticketId, retryAt: "2026-12-18T12:01:00.000Z" },
  });
  expect((await request("schedules/" + id + "/run", "POST")).status).toBe(409);
  await first.agent.quiesce();
  await rm(path);
  await rename(path + ".saved", path);
  const second = start({
    notifications,
    now: () => new Date("2026-12-18T12:01:00Z"),
  });
  await vi.advanceTimersByTimeAsync(1000);
  const row = await second.agent.getSchedule(id);
  expect(row).toMatchObject({ incident: undefined, lastError: undefined });
  expect(await second.agent.listTickets()).toMatchObject([
    { id: ticketId, inputs: [{ kind: "anomaly" }, { kind: "recovered" }] },
  ]);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(second.listContainers).not.toHaveBeenCalled();
});

it("keeps the Ticket visible during a notification outage and retries only the original escalation", async () => {
  const notifications = createNotificationService({});
  const notify = vi
    .spyOn(notifications, "notify")
    .mockRejectedValueOnce(new Error("sensitive failure"));
  const first = start({ notifications });
  const { id } = (await (
    await request("schedules", "POST", await input())
  ).json()) as { id: string };
  first.listContainers.mockResolvedValue([{ ...healthy, health: "unhealthy" }]);
  await vi.advanceTimersByTimeAsync(1000);
  const pending = await first.agent.getSchedule(id);
  const tickets = await first.agent.listTickets();
  const ticketId = tickets[0]!.id;
  expect(pending).toMatchObject({
    incident: { ticketId, retryAt: "2026-12-18T12:01:00.000Z" },
  });
  expect(JSON.stringify(pending)).not.toContain("sensitive");
  await first.agent.quiesce();
  const second = start({
    notifications,
    now: () => new Date("2026-12-18T12:01:00Z"),
  });
  await vi.advanceTimersByTimeAsync(1000);
  expect(await second.agent.getSchedule(id)).toMatchObject({
    incident: { ticketId },
    lastError: undefined,
  });
  expect(second.listContainers).not.toHaveBeenCalled();
  expect(await second.agent.listTickets()).toEqual(tickets);
  expect(notify).toHaveBeenCalledTimes(2);
  expect(notify.mock.calls[1]).toEqual(notify.mock.calls[0]);
});

it("checks only the bound engine, catches tail failures, distinguishes limited coverage and refuses a changed revision", async () => {
  const save = (password: string) =>
    saveIntegrationsConfig(
      {
        qbittorrent: {
          baseUrl: "https://qbt.internal",
          username: "admin",
          password,
        },
        aria2: { baseUrl: "https://aria.internal", secret: "rpc" },
      },
      { path: join(dir, "config.json"), env: {} }
    );
  save("fixture");
  const write = vi.fn();
  const list = vi.fn(async (): Promise<DownloadItem[]> => []);
  const engine: DownloadProvider = {
    service: "qbittorrent",
    add: write,
    pause: write,
    get: vi.fn(),
    list,
  };
  const aria = {
    ...engine,
    service: "aria2",
    list: vi.fn(async (): Promise<DownloadItem[]> => []),
  };
  const downloads = createAgentDownloadHub([engine, aria], {
    configDir: dir,
    env: {},
  });
  const { agent } = start({ pipeline: { downloads } });
  const qc = await input("qbittorrent");
  const other = await input("aria2");
  const create = async (body: unknown) => {
    const result = await request("schedules", "POST", body);
    expect(result.status).toBe(201);
    return ((await result.json()) as { id: string }).id;
  };
  const qbId = await create({
    ...qc,
    recipe: { ...qc.recipe, minimumChecked: 1 },
  });
  const ariaId = await create(other);
  const item: DownloadItem = {
    id: "f".repeat(40),
    hash: "f".repeat(40),
    engine: "qbittorrent",
    phase: "downloading",
    state: "downloading",
    name: "password=hidden",
    progress: 0.4,
    capabilities: [],
    badges: [],
  };
  aria.list.mockClear();
  list.mockResolvedValueOnce([
    ...Array.from({ length: 120 }, (_, i) => ({
      ...item,
      id: i.toString(16).padStart(40, "0"),
    })),
    { ...item, badges: ["no_progress"] },
    { ...item, id: "e".repeat(40), phase: "error", state: "error" },
  ]);
  const anomaly = await agent.runSchedule(qbId);
  expect(anomaly).toMatchObject({
    lastInspection: {
      checked: 122,
      anomalies: 2,
      status: "anomaly",
      findings: [{ reason: "errored" }, { reason: "no_progress" }],
    },
  });
  expect(JSON.stringify([anomaly, await agent.listTickets()])).not.toMatch(
    /hidden|f{40}/
  );
  expect(aria.list).not.toHaveBeenCalled();
  expect(await agent.runSchedule(ariaId)).toMatchObject({
    lastInspection: {
      status: "window_limited",
      flags: ["window_limited"],
      windows: [{ source: "aria2", waiting: 100, recentStopped: 100 }],
    },
  });
  expect(await agent.listTickets()).toHaveLength(1);
  list.mockResolvedValueOnce([item]);
  await agent.runSchedule(qbId);
  expect(await agent.runSchedule(qbId)).toMatchObject({
    lastInspection: { status: "assertion_failed", flags: ["checked_empty"] },
  });
  expect(await agent.listTickets()).toHaveLength(2);
  const failed: DownloadItem = {
    ...item,
    engine: "aria2",
    id: "a".repeat(16),
    phase: "error",
  };
  aria.list
    .mockResolvedValueOnce([failed])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([failed]);
  const initial = await agent.runSchedule(ariaId);
  if (initial.kind !== "recipe" || !initial.incident)
    throw new Error("Expected an aria2 incident");
  expect(await agent.runSchedule(ariaId)).toMatchObject({
    lastInspection: { status: "window_limited", checked: 0 },
    incident: initial.incident,
  });
  expect(await agent.runSchedule(ariaId)).toMatchObject({
    lastInspection: { status: "anomaly" },
    incident: initial.incident,
  });
  expect(await agent.listTickets()).toHaveLength(3);
  list.mockClear();
  save("updated");
  expect(await agent.runSchedule(qbId)).toMatchObject({
    lastInspection: { status: "binding_changed" },
  });
  expect((await request("schedules", "POST", qc)).status).toBe(409);
  expect(list).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

it("quarantines consecutive malformed responses across restarts but never quarantines outages or denied reads", async () => {
  const malformed = () =>
    Response.json({
      data: [
        {
          id: "x",
          health: "healthy",
          replacedState: "running",
          token: "sensitive",
        },
      ],
      pagination: { totalItems: 1 },
    });
  const fetch = vi.fn(async (): Promise<Response> => malformed());
  const provider = new ArcaneAdapter({
    baseUrl: "https://nas.internal",
    apiKey: "key",
    apiStyle: "legacy",
    fetch,
  });
  const first = start({ provider });
  const body = await input();
  const { id } = (await (await request("schedules", "POST", body)).json()) as {
    id: string;
  };
  const path = "schedules/" + id;
  const run = async () => (await request(path + "/run", "POST")).json();
  fetch
    .mockRejectedValueOnce(new Error("offline: sensitive"))
    .mockResolvedValueOnce(new Response("sensitive", { status: 403 }));
  expect(await run()).toMatchObject({
    enabled: true,
    lastInspection: { status: "offline", flags: ["partial_offline"] },
  });
  expect(await run()).toMatchObject({
    enabled: true,
    lastInspection: { status: "unauthorized" },
  });
  expect(await run()).toMatchObject({
    enabled: true,
    consecutiveDrift: 1,
    lastInspection: { status: "contract_drift" },
  });
  fetch.mockResolvedValueOnce(new Response("", { status: 503 }));
  expect(await run()).toMatchObject({ enabled: true, consecutiveDrift: 0 });
  expect(await run()).toMatchObject({ enabled: true, consecutiveDrift: 1 });
  expect(await first.agent.listTickets()).toEqual([]);
  await first.agent.quiesce();
  const second = start({ provider });
  await vi.advanceTimersByTimeAsync(1000);
  const isolated = await second.agent.getSchedule(id);
  expect(isolated).toMatchObject({
    enabled: false,
    quarantined: true,
    consecutiveDrift: 2,
    lastInspection: { status: "contract_drift" },
  });
  expect(isolated.nextRunAt).toBeUndefined();
  await second.agent.quiesce();
  const third = start();
  expect(await third.agent.getSchedule(id)).toMatchObject({
    enabled: false,
    quarantined: true,
  });
  expect((await request(path + "/run", "POST")).status).toBe(409);
  expect((await request(path, "PATCH", { enabled: true })).status).toBe(409);
  expect(third.listContainers).not.toHaveBeenCalled();
  const tickets = await third.agent.listTickets();
  expect(tickets).toMatchObject([
    {
      inputs: [
        {
          kind: "contract_drift",
          payload: {
            scheduleId: id,
            consecutiveDrift: 2,
            trigger: "scheduled",
          },
        },
      ],
    },
  ]);
  expect(
    JSON.stringify([tickets, await third.agent.listAudit(), isolated])
  ).not.toContain("sensitive");
  expect((await request(path, "PUT", body)).status).toBe(200);
  expect((await request(path, "PATCH", { enabled: true })).status).toBe(200);
  expect(await run()).toMatchObject({
    enabled: true,
    lastInspection: { status: "passed" },
  });
});

it("never accepts a changed engine response as healthy through the configured adapters", async () => {
  const qbittorrent = {
    baseUrl: "https://qbt.internal",
    username: "admin",
    password: "password",
  };
  const aria2 = { baseUrl: "https://aria.internal", secret: "rpc" };
  saveIntegrationsConfig(
    { qbittorrent, aria2 },
    { path: join(dir, "config.json"), env: {} }
  );
  const qb = new QBittorrentDownloadProvider({
    ...qbittorrent,
    fetch: async (url) =>
      String(url).endsWith("auth/login")
        ? new Response("Ok.", { headers: { "set-cookie": "SID=fixture" } })
        : Response.json([{ hash: "a".repeat(40), newState: "idle" }]),
  });
  const aria = new Aria2DownloadProvider({
    ...aria2,
    fetch: async () =>
      Response.json({ result: [{ gid: "a".repeat(16), status: "newState" }] }),
  });
  const docker = new DockerEngineAdapter({
    baseUrl: "https://docker.internal",
    fetch: async () =>
      Response.json([{ Id: "x", Status: "Up (healthy)", newState: "running" }]),
  });
  const downloads = createAgentDownloadHub([qb, aria], {
    configDir: dir,
    env: {},
  });
  const { agent } = start({
    pipeline: { downloads },
    provider: docker,
    machines: { configDir: dir, env: {}, containerConnection: "docker_proxy" },
  });
  for (const service of ["qbittorrent", "aria2", "docker_proxy"]) {
    const { id } = (await (
      await request("schedules", "POST", await input(service))
    ).json()) as { id: string };
    expect
      .soft(await agent.runSchedule(id), service)
      .toMatchObject({ lastInspection: { status: "contract_drift" } });
  }
  expect(await agent.listTickets()).toEqual([]);
});

it("checks the normalized output contract before assertions and ignores late reads", async () => {
  const { agent, listContainers } = start();
  const { id } = (await (
    await request("schedules", "POST", await input())
  ).json()) as { id: string };
  listContainers.mockResolvedValueOnce([{ ...healthy, id: "" }]);
  expect
    .soft(await agent.runSchedule(id))
    .toMatchObject({ lastInspection: { status: "contract_drift" } });
  let finish!: (rows: ContainerSummary[]) => void;
  const started = new Promise<void>((resolve) => {
    listContainers.mockImplementationOnce(
      () =>
        new Promise((done) => {
          finish = done;
          resolve();
        })
    );
  });
  const pending = agent.runSchedule(id);
  await started;
  await vi.advanceTimersByTimeAsync(30_000);
  finish([{ ...healthy, health: "unhealthy" }]);
  expect(await pending).toMatchObject({
    enabled: true,
    consecutiveDrift: 0,
    lastInspection: { status: "offline" },
  });
  expect(await agent.listTickets()).toEqual([]);
});

it("rejects credentials, executable fields and unknown contracts without echoing input", async () => {
  const { agent, create, listContainers } = start();
  const body = await input();
  listContainers.mockClear(); // Instance discovery probes the configured provider.
  for (const change of [
    { goal: "do something" },
    { recipe: { ...body.recipe, apiKey: "sensitive" } },
    { title: "password=sensitive" },
    { recipe: { ...body.recipe, capability: "download_delete" } },
    { recipe: { ...body.recipe, contract: "v2" } },
    { recipe: { ...body.recipe, assertion: "true" } },
    { intervalMinutes: undefined, cron: "sensitive * * * *" },
  ]) {
    const result = await request("schedules", "POST", { ...body, ...change });
    expect(result.status).toBe(400);
    expect(await result.text()).not.toContain("sensitive");
  }
  expect(await agent.listSchedules()).toEqual([]);
  expect(listContainers).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});

it("rejects a container binding that rotated before or during an inspection", async () => {
  const env = { ARCANE_API_KEY: "before" };
  const { agent, listContainers } = start({
    machines: { configDir: dir, env, containerConnection: "arcane" },
  });
  const body = await input();
  const { id } = (await (await request("schedules", "POST", body)).json()) as {
    id: string;
  };
  listContainers.mockClear();
  listContainers.mockImplementationOnce(async () => {
    env.ARCANE_API_KEY = "after";
    return [{ ...healthy, health: "unhealthy" }];
  });
  for (let attempt = 0; attempt < 2; attempt++)
    expect(await agent.runSchedule(id)).toMatchObject({
      lastInspection: { status: "binding_changed" },
    });
  expect(listContainers).toHaveBeenCalledTimes(1);
  expect(await agent.listTickets()).toEqual([]);
  expect((await request("schedules", "POST", body)).status).toBe(409);
  expect((await request("schedules", "POST", await input())).status).toBe(409);
});

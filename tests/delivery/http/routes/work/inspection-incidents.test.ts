import { expect, it, vi } from "vitest";
import { createThebeAgent } from "../../../../../src/agent/create.ts";
import { createThebeHttpRouter } from "../../../../../src/delivery/http/router.ts";
import { createFakeRuntime } from "../../../../support/runtime/index.ts";

it("shows only verified recoveries on the original inspection ticket", async () => {
  const binding = {
    instanceId: "ins_" + "a".repeat(43),
    connectionRevision: "rev_" + "b".repeat(43),
  };
  let availableBytes = 1;
  let now = new Date("2026-12-30T01:00:00Z");
  const agent = createThebeAgent({
    now: () => now,
    runtime: createFakeRuntime().runtime,
    provider: {
      listContainers: vi.fn(),
      inspectContainer: vi.fn(),
      getContainerLogs: vi.fn(),
      getStatusSummary: vi.fn(),
    },
    storageBinding: () => ({
      ...binding,
      read: async () => [
        { device: "private-disk", availableBytes, totalBytes: 100 },
      ],
    }),
  });
  try {
    const router = createThebeHttpRouter({ agent, version: "test" });
    const history = (id: string) =>
      router.handle(
        new Request(`http://localhost/v1/schedules/${id}/incidents`)
      );
    const startAt = "2099-01-01T00:00:00Z";
    const ordinary = await agent.createSchedule({
      title: "Check",
      goal: "Read state",
      startAt,
    });
    expect((await history(ordinary.id)).status).toBe(404);
    expect((await history("missing")).status).toBe(404);
    const input = {
      kind: "recipe",
      title: "Disks",
      startAt,
      recipe: {
        ...binding,
        capability: "storage_space",
        contract: "inspection.v1",
        assertion: "no_anomalies",
        alertBelowPercent: 10,
        recoverAtPercent: 15,
        consecutiveChecks: 1,
      },
    } as const;
    const { id } = await agent.createSchedule(input);
    const other = await agent.createSchedule(input);
    await agent.runSchedule(other.id);
    const read = async () => {
      const response = await history(id);
      expect(response.status).toBe(200);
      return response.json();
    };
    expect(await read()).toEqual({ items: [] });
    const opened = await agent.runSchedule(id);
    if (opened.kind !== "recipe" || !opened.incident?.ticketId)
      throw new Error("Missing incident");
    const active = {
      ticketId: opened.incident.ticketId,
      openedAt: now.toISOString(),
      state: "active",
      kind: "anomaly",
      checked: 1,
      anomalies: 1,
      diagnosis: {
        resource: opened.lastInspection!.findings[0]!.resource,
        code: "low_space",
        restartSuggested: false,
      },
    };
    availableBytes = -1;
    await agent.runSchedule(id);
    expect(await read()).toEqual({ items: [active] });
    availableBytes = 25;
    now = new Date("2026-12-30T02:00:00Z");
    await agent.runSchedule(id);
    const recovered = {
      ...active,
      state: "recovered",
      recoveredAt: now.toISOString(),
    };
    expect(await read()).toEqual({ items: [recovered] });

    const tickets = await agent.listTickets();
    const ticket = tickets.find((row) => row.id === active.ticketId)!;
    const [first, last] = ticket.inputs;
    if (!first || !last) throw new Error("Missing recovery evidence");
    const list = vi.spyOn(agent, "listTickets");
    for (const seconds of [900, 901]) {
      const nearby = {
        ...ticket,
        id: "a".repeat(32),
        inputs: [
          {
            ...first,
            thread: "schedule:" + other.id,
            at: new Date(Date.parse(first.at) + seconds * 1000).toISOString(),
            payload: { ...first.payload, scheduleId: other.id },
          },
        ],
      };
      list.mockResolvedValueOnce([
        {
          ...ticket,
          inputs: [
            {
              ...first,
              payload: {
                ...first.payload,
                diagnosis: {
                  resource: "b".repeat(32),
                  code: "errored",
                  restartSuggested: false,
                },
              },
            },
          ],
        },
        nearby,
      ]);
      const state = await read();
      if (seconds === 900)
        expect(state).toMatchObject({
          items: [
            {
              hypothesis: {
                cause: "storage_pressure",
                resources: 2,
                relatedTicketId: nearby.id,
              },
            },
          ],
        });
      else expect(JSON.stringify(state)).not.toContain("hypothesis");
    }
    for (const invalid of [
      { recoveredTriggerId: "wrong" },
      { status: "window_limited" },
      { scheduleId: other.id },
    ]) {
      list.mockResolvedValueOnce([
        {
          ...ticket,
          inputs: [
            {
              ...first,
              payload: {
                ...first.payload,
                diagnosis: {
                  resource: "private-raw-id",
                  code: "private-error",
                  restartSuggested: true,
                },
              },
            },
            { ...last, payload: { ...last.payload, ...invalid } },
          ],
        },
      ]);
      expect(await read()).toEqual({
        items: [{ ...active, diagnosis: undefined, state: "unverified" }],
      });
    }
    const rows = Array.from({ length: 21 }, (_, i) => ({
      ...ticket,
      id: i.toString(16).padStart(32, "0"),
      inputs: [
        { ...first, at: new Date(now.getTime() + i * 1000).toISOString() },
      ],
    }));
    list.mockResolvedValueOnce(rows);
    const report = await read();
    expect(report).toMatchObject({
      items: rows
        .slice(1)
        .reverse()
        .map((row) => ({ ticketId: row.id })),
    });
  } finally {
    await agent.quiesce();
  }
});

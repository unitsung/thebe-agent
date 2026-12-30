import { it, expect, vi } from "vitest";
import { createThebeAgent } from "../../../../src/agent/create.ts";
import { createFakeRuntime } from "../../../support/runtime/index.ts";

it("recovers once the affected volume recovers, even across an incomplete read", async () => {
  const binding = {
    instanceId: "ins_" + "a".repeat(43),
    connectionRevision: "rev_" + "b".repeat(43),
  };
  let readings = [3, 12];
  const notify = vi.fn();
  const agent = createThebeAgent({
    runtime: createFakeRuntime().runtime,
    provider: {
      listContainers: vi.fn(),
      inspectContainer: vi.fn(),
      getContainerLogs: vi.fn(),
      getStatusSummary: vi.fn(),
    },
    storageBinding: () => ({
      ...binding,
      read: async () =>
        readings.map((availableBytes, i) => ({
          device: String(i + 1),
          availableBytes,
          totalBytes: 100,
        })),
    }),
    onRecipeIncident: notify,
  });
  try {
    const input = {
      kind: "recipe",
      title: "Disks",
      startAt: "2099-01-01T00:00:00Z",
      recipe: {
        ...binding,
        capability: "storage_space",
        contract: "inspection.v1",
        assertion: "no_anomalies",
        alertBelowPercent: 10,
        recoverAtPercent: 15,
        consecutiveChecks: 2,
      },
    } as const;
    const { id } = await agent.createSchedule(input);
    const run = async (status: string, anomalies = 0) =>
      expect(await agent.runSchedule(id)).toMatchObject({
        lastInspection: { status, anomalies },
      });
    await run("watching");
    await run("anomaly", 1);
    await agent.updateSchedule(id, {
      ...input,
      recipe: { ...input.recipe, recoverAtPercent: 17 },
    });
    readings = [12];
    await run("mount_changed");
    readings = [12, 12];
    await run("anomaly", 1);
    readings = [20, 12];
    await run("passed");
    readings = [20, 2];
    await run("watching");
    await run("anomaly", 1);
    expect(notify).toHaveBeenCalledTimes(2);
    await agent.updateSchedule(id, {
      ...input,
      recipe: { ...input.recipe, alertBelowPercent: 28, recoverAtPercent: 29 },
    });
    readings = [99, 29];
    await run("passed");
  } finally {
    await agent.quiesce();
  }
});

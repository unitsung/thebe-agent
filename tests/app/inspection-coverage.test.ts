import { expect, it, vi } from "vitest";
import { createThebeAgent } from "../../src/agent/create.ts";
import type { ContainerDetail } from "../../src/agent/capabilities/containers.ts";
import type { DownloadItem } from "../../src/agent/capabilities/pipeline/interface.ts";
import { createFakeRuntime } from "../support/runtime/index.ts";

const binding = {
  instanceId: "ins_" + "a".repeat(43),
  connectionRevision: "rev_" + "b".repeat(43),
};
const schedule = {
  kind: "recipe",
  title: "Read service health",
  startAt: "2099-01-01T00:00:00Z",
  intervalMinutes: 5,
} as const;
const recipe = {
  ...binding,
  contract: "inspection.v1",
  assertion: "no_anomalies",
} as const;

it("keeps two fast previews alongside a timed-out first container, under one deadline", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const containers = ["a", "b", "c", "d"].map((name) => ({
    id: "private-" + name,
    name,
    image: "private-image",
    state: "exited" as const,
    status: "exited",
    created: 0,
  }));
  let finish!: (detail: ContainerDetail) => void;
  const slow = new Promise<ContainerDetail>((resolve) => {
    finish = resolve;
  });
  const provider = {
    listContainers: vi.fn(async () => containers),
    inspectContainer: vi.fn(async (id: string) =>
      id === "private-a"
        ? slow
        : {
            ...containers.find((item) => item.id === id)!,
            config: {},
          }
    ),
    getContainerLogs: vi.fn(async () => "private-log"),
    getStatusSummary: vi.fn(),
    restartContainer: vi.fn(),
  };
  const agent = createThebeAgent({
    runtime: createFakeRuntime().runtime,
    provider,
    containerBinding: () => binding,
  });
  try {
    const { id } = await agent.createSchedule({
      ...schedule,
      recipe: { ...recipe, capability: "container_list" as const },
    });
    const running = agent.runSchedule(id);
    await vi.advanceTimersByTimeAsync(3000);
    const opened = await running;
    if (opened.kind !== "recipe" || !opened.lastInspection)
      throw new Error("Missing inspection");
    const [ticket] = await agent.listTickets();
    const payload = ticket!.inputs[0]!.payload;
    expect(payload).not.toHaveProperty("diagnosis");
    expect(payload?.additionalDiagnoses).toEqual(
      opened.lastInspection.findings.slice(1, 3).map(({ resource }) => ({
        resource,
        code: "container_exited",
        restartSuggested: true,
      }))
    );
    expect(opened.lastInspection).not.toHaveProperty("additionalDiagnoses");
    expect(JSON.stringify([opened, ticket])).not.toContain("private-");
    finish({ ...containers[0]!, config: {} });
    await vi.advanceTimersByTimeAsync(0);
    await agent.runSchedule(id);
    expect(provider.inspectContainer.mock.calls.flat()).toEqual([
      "private-a",
      "private-b",
      "private-c",
    ]);
    expect(provider.getContainerLogs).toHaveBeenCalledTimes(2);
    expect(provider.getStatusSummary).not.toHaveBeenCalled();
    expect(provider.restartContainer).not.toHaveBeenCalled();
    expect(await agent.listActivity("needs_approval")).toEqual([]);
    expect(await agent.listTickets()).toEqual([ticket]);
  } finally {
    vi.useRealTimers();
    await agent.quiesce();
  }
});

it.each(["errored", "no_progress", "low_space"] as const)(
  "uses a %s finding without issuing a second read or suggesting a restart",
  async (code) => {
    const list = vi.fn(async (): Promise<DownloadItem[]> => [
      {
        engine: "qbittorrent",
        id: "private-download",
        hash: "private-hash",
        name: "private-title",
        state: "error",
        progress: 0.1,
        phase: code === "errored" ? "error" : "downloading",
        badges: ["no_progress"],
        capabilities: [],
      },
    ]);
    const read = vi.fn(async () => [
      { device: "private-device", totalBytes: 100, availableBytes: 1 },
    ]);
    const provider = {
      listContainers: vi.fn(),
      inspectContainer: vi.fn(),
      getContainerLogs: vi.fn(),
      getStatusSummary: vi.fn(),
    };
    const agent = createThebeAgent({
      runtime: createFakeRuntime().runtime,
      provider,
      storageBinding: () => ({ ...binding, read }),
      pipeline: {
        downloads: {
          service: "qbittorrent",
          add: vi.fn(),
          get: vi.fn(),
          list,
          connection: (engine) =>
            engine === "qbittorrent"
              ? { ...binding, capabilities: ["download_list"] }
              : undefined,
        },
      },
    });
    try {
      const { id } = await agent.createSchedule({
        ...schedule,
        recipe:
          code === "low_space"
            ? {
                ...recipe,
                capability: "storage_space" as const,
                alertBelowPercent: 10,
                recoverAtPercent: 20,
                consecutiveChecks: 1,
              }
            : { ...recipe, capability: "download_list" as const },
      });
      const opened = await agent.runSchedule(id);
      if (opened.kind !== "recipe") throw new Error("Missing inspection");
      const [ticket] = await agent.listTickets();
      expect(ticket?.inputs[0]?.payload?.diagnosis).toEqual({
        resource: opened.lastInspection!.findings[0]!.resource,
        code,
        restartSuggested: false,
      });
      expect(JSON.stringify([opened, ticket])).not.toContain("private-");
      expect(provider.inspectContainer).not.toHaveBeenCalled();
      expect(list.mock.calls.length + read.mock.calls.length).toBe(1);
      expect(await agent.listActivity("needs_approval")).toEqual([]);
    } finally {
      await agent.quiesce();
    }
  }
);

import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { GoalRun } from "../../../../src/agent/types.ts";
import type { Ticket } from "../../../../src/agent/orchestration/tickets/types.ts";
import type { TicketStore } from "../../../../src/agent/orchestration/tickets/store.ts";
import { createThebeAgent } from "../../../../src/agent/index.ts";
import { createFakeRuntime } from "../../../support/runtime/index.ts";
import type { ContainerInfoProvider } from "../../../../src/agent/capabilities/containers.ts";
import type { FilesProvider } from "../../../../src/agent/capabilities/pipeline/interface.ts";
import type {
  Source,
  Trigger,
} from "../../../../src/agent/events/sources/types.ts";
import { recoverInterruptedTicketGoals } from "../../../../src/agent/orchestration/tickets/recovery.ts";

function ticket(id: string, goalId?: string): Ticket {
  return {
    id: id.padEnd(32, "0"),
    title: "Work",
    mandate: {
      strength: "inferred",
      decidedBy: "eval",
      evalId: "e".repeat(32),
      requester: "github",
      matchedRuleIds: ["rule-1"],
      scope: ["docker:write"],
    },
    subscriptions: ["resource:container:emby"],
    inputs: [],
    origins: [],
    channels: [],
    assignments: [],
    links: {
      ...(goalId ? { legacyGoalId: goalId } : {}),
      sessionIds: goalId ? [goalId] : [],
    },
    createdAt: "2026-11-11T09:00:00.000Z",
  };
}

function goal(
  id: string,
  status: GoalRun["status"],
  executor?: "ticket"
): GoalRun {
  return {
    thebeSessionId: id,
    goal: "Restart it",
    iteration: 1,
    maxIterations: 3,
    status,
    createdAt: "2026-11-11T09:00:00.000Z",
    updatedAt: "2026-11-11T09:01:00.000Z",
    subagentRunIds: [],
    ...(executor ? { executor } : {}),
  };
}

function store(tickets: Ticket[]): TicketStore {
  return {
    list: async () => tickets,
  } as unknown as TicketStore;
}

describe("Ticket assignment recovery", () => {
  it("resumes only Ticket Goals that were running when the process ended", async () => {
    const tickets = [
      ticket("a".repeat(32), "goal-running"),
      ticket("b".repeat(32), "goal-paused"),
      ticket("c".repeat(32), "goal-chat"),
      ticket("d".repeat(32), "goal-foreign"),
      ticket("e".repeat(32), "goal-denied"),
    ];
    const metas = new Map<string, { goalRun: GoalRun; goalEvents: [] }>([
      [
        "goal-running",
        { goalRun: goal("goal-running", "running", "ticket"), goalEvents: [] },
      ],
      [
        "goal-paused",
        { goalRun: goal("goal-paused", "paused", "ticket"), goalEvents: [] },
      ],
      ["goal-chat", { goalRun: goal("goal-chat", "running"), goalEvents: [] }],
      [
        "goal-denied",
        { goalRun: goal("goal-denied", "pausing", "ticket"), goalEvents: [] },
      ],
    ]);
    const restored: string[] = [];
    const resumed: string[] = [];

    const recovered = await recoverInterruptedTicketGoals({
      tickets: store(tickets),
      lookup: async (goalId) => {
        if (goalId === "goal-foreign") throw new Error("store unavailable");
        return metas.get(goalId) ?? {};
      },
      restore: (run) => restored.push(run.thebeSessionId),
      revalidate: async (goalId) =>
        goalId === "goal-denied"
          ? { allowed: false, reason: "policy changed" }
          : { allowed: true },
      resume: async (goalId) => resumed.push(goalId),
      onError: () => {},
    });

    expect(restored).toEqual(["goal-running", "goal-denied"]);
    expect(resumed).toEqual(["goal-running"]);
    expect(recovered).toEqual([
      { ticketId: "a".repeat(32), goalId: "goal-running" },
    ]);
  });

  it("restores a pause in flight without resuming it", async () => {
    const resume = vi.fn();
    const restored: string[] = [];
    const recovered = await recoverInterruptedTicketGoals({
      tickets: store([ticket("9".repeat(32), "goal-pausing")]),
      lookup: async () => ({
        goalRun: goal("goal-pausing", "pausing", "ticket"),
      }),
      restore: (run) => restored.push(run.thebeSessionId),
      revalidate: async () => ({ allowed: true }),
      resume,
    });
    expect(restored).toEqual(["goal-pausing"]);
    expect(resume).not.toHaveBeenCalled();
    expect(recovered).toEqual([]);
  });

  it("leaves a Ticket alone when the policy no longer authorizes its Mandate", async () => {
    const resume = vi.fn();
    const recovered = await recoverInterruptedTicketGoals({
      tickets: store([ticket("f".repeat(32), "goal-f")]),
      lookup: async () => ({
        goalRun: goal("goal-f", "running", "ticket"),
      }),
      restore: () => {},
      revalidate: async () => ({ allowed: false, reason: "rule removed" }),
      resume,
    });
    expect(recovered).toEqual([]);
    expect(resume).not.toHaveBeenCalled();
  });

  it("reports a failed resume and still recovers the next Ticket", async () => {
    const errors: Array<{ goalId: string; error: unknown }> = [];
    const recovered = await recoverInterruptedTicketGoals({
      tickets: store([
        ticket("a".repeat(32), "goal-fail"),
        ticket("b".repeat(32), "goal-next"),
      ]),
      lookup: async (goalId) => ({
        goalRun: goal(goalId, "running", "ticket"),
      }),
      restore: () => {},
      revalidate: async () => ({ allowed: true }),
      resume: async (goalId) => {
        if (goalId === "goal-fail") throw new Error("runtime down");
        return goalId;
      },
      onError: (goalId, error) => errors.push({ goalId, error }),
    });

    expect(recovered).toEqual([
      { ticketId: "b".repeat(32), goalId: "goal-next" },
    ]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.goalId).toBe("goal-fail");
    expect(errors[0]?.error).toBeInstanceOf(Error);
  });

  it("ignores a Ticket with no Goal and a Goal that already ended", async () => {
    const resume = vi.fn();
    await recoverInterruptedTicketGoals({
      tickets: store([
        ticket("1".repeat(32)),
        ticket("2".repeat(32), "goal-done"),
      ]),
      lookup: async () => ({
        goalRun: goal("goal-done", "completed", "ticket"),
      }),
      restore: () => {},
      revalidate: async () => ({ allowed: true }),
      resume,
    });
    expect(resume).not.toHaveBeenCalled();
  });

  it("waits for delayed ticketRecovery before matching recovered/polled Source triggers via isTicketLive", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-ticket-sync-"));
    const fake1 = createFakeRuntime();
    fake1.queueTurns([{ kind: "hang" }]);
    const emptyContainers: ContainerInfoProvider = {
      listContainers: async () => [],
      inspectContainer: async (id) => ({
        id,
        name: id,
        image: "img",
        state: "running",
        config: {},
      }),
      getContainerLogs: async () => "",
      getStatusSummary: async () => ({
        totalContainers: 0,
        runningContainers: 0,
        pausedContainers: 0,
        exitedContainers: 0,
        lastUpdated: 1,
      }),
    };
    const triggerEvent: Trigger = {
      id: "f".repeat(32),
      source: "container-health",
      kind: "container.went_down",
      at: "2026-12-15T10:00:00.000Z",
      threads: ["resource:container:emby"],
      resource: { kind: "container", id: "emby" },
      payload: { name: "emby", state: "exited" },
    };

    const first = createThebeAgent({
      runtime: fake1.runtime,
      provider: emptyContainers,
      agentStoreDir: dir,
    });
    const delegated = await first.delegateTicket({
      task: "Watch emby health",
      idempotencyKey: "watch-emby-sync",
      threads: ["resource:container:emby"],
    });
    const goalId = delegated.ticket.links.legacyGoalId!;
    const metaPath = join(dir, `${goalId}.json`);
    await vi.waitFor(async () => {
      const saved = JSON.parse(await readFile(metaPath, "utf8"));
      expect(saved.goalRun?.status).toBe("running");
    });
    await first.quiesce();
    // Ensure persisted Goal looks interrupted mid-run and add a dispatching pipeline job to delay recoverPlacements().
    const meta = JSON.parse(await readFile(metaPath, "utf8"));
    meta.goalRun.status = "running";
    meta.goalRun.executor = "ticket";
    await writeFile(metaPath, JSON.stringify(meta));
    await writeFile(
      join(dir, "pipeline-jobs.json"),
      JSON.stringify([
        {
          id: "job-delay",
          kind: "torrent",
          title: "Delay",
          hash: "a".repeat(40),
          filesSourceDir: "/dl",
          libraryDir: "/lib",
          contentName: "file.mkv",
          stage: "place",
          ticketId: delegated.ticket.id,
          placement: {
            id: "p1",
            source: "/dl/file.mkv",
            destination: "/lib/file.mkv",
            digest: "b".repeat(64),
            state: "dispatching",
          },
          attempts: {},
          log: [],
          createdAt: "2026-12-15T09:00:00.000Z",
          updatedAt: "2026-12-15T09:00:00.000Z",
        },
      ])
    );

    let releasePlacement!: () => void;
    let placementStarted!: () => void;
    const hitPlacement = new Promise<void>((resolve) => {
      placementStarted = resolve;
    });
    const slowFiles: FilesProvider = {
      service: "ol",
      list: () => {
        placementStarted();
        return new Promise((resolve) => {
          releasePlacement = () => resolve({ entries: [], total: 0 });
        });
      },
      mkdir: async () => {},
      copy: async () => ({ taskIds: [] }),
      move: async () => ({ taskIds: [] }),
    };

    const fake2 = createFakeRuntime();
    fake2.queueTurns([{ kind: "hang" }, { kind: "hang" }]);
    const source: Source = {
      id: "container-health",
      scope: "containers",
      assessedKinds: ["container.went_down"],
      read: async (cursor) =>
        cursor
          ? { triggers: [], cursor }
          : { triggers: [triggerEvent], cursor: "c1" },
    };

    const second = createThebeAgent({
      runtime: fake2.runtime,
      provider: emptyContainers,
      agentStoreDir: dir,
      sourceAdapters: [source],
      pipeline: {
        files: slowFiles,
        downloads: {
          service: "q",
          add: async () => ({ submitted: 1 }),
          list: async () => [],
          get: async () => undefined,
        },
      },
    });
    try {
      await hitPlacement;
      // Let sourceRunner poll triggerEvent while ticketRecovery is still blocked in recoverPlacements().
      await new Promise((r) => setTimeout(r, 25));
      releasePlacement();

      await vi.waitFor(async () => {
        const ticketRow = await second.getTicket(delegated.ticket.id);
        expect(
          ticketRow?.inputs.some((i) => i.triggerId === triggerEvent.id)
        ).toBe(true);
      });
    } finally {
      releasePlacement?.();
      await second.quiesce();
    }
  });
});

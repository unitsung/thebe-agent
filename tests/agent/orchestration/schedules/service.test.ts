import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createScheduleApi } from "../../../../src/agent/orchestration/schedules/service.ts";
import type { ThebeAgent } from "../../../../src/agent/interface.ts";
import type { GoalRun } from "../../../../src/agent/types.ts";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  );
});
const input = {
  title: "Health check",
  goal: "Check services without changing anything",
  startAt: "2026-10-06T01:00:00Z",
};
function fixture(dir?: string, options: { budgetExhausted?: boolean } = {}) {
  let time = new Date("2026-10-06T01:00:00Z");
  let quiesced = false;
  const runs: GoalRun[] = [];
  const createSession = vi.fn(async () => ({
    thebeSessionId: `session-${runs.length}`,
    runtimeId: "test",
    runtimeSessionId: "test",
    createdAt: time.toISOString(),
    updatedAt: time.toISOString(),
  }));
  const startGoal = vi.fn(
    async (value: Parameters<ThebeAgent["startGoal"]>[0]) => {
      const run: GoalRun = {
        ...value,
        status: "running",
        iteration: 0,
        maxIterations: 1,
        subagentRunIds: [],
        createdAt: time.toISOString(),
        updatedAt: time.toISOString(),
      };
      runs.push(run);
      return run;
    }
  );
  const api = createScheduleApi({
    dir,
    now: () => time,
    goals: { createSession, startGoal, listGoals: async () => runs },
    isQuiesced: () => quiesced,
    checkWritable() {
      if (quiesced) throw new Error("quiesced");
    },
    backgroundBudget: {
      exhausted: async () => options.budgetExhausted === true,
    },
  });
  return {
    api,
    runs,
    createSession,
    startGoal,
    time(value: string) {
      time = new Date(value);
    },
    quiesce(value: boolean) {
      quiesced = value;
    },
  };
}

describe("durable Goal schedules", () => {
  it("keeps the chosen future first run when editing a one-time or recurring Goal", async () => {
    const { api } = fixture();
    const row = await api.createSchedule(input);
    const future = { ...input, startAt: "2026-11-01T04:00:00.000Z" };
    for (const next of [future, { ...future, intervalMinutes: 30 }]) {
      expect(await api.updateSchedule(row.id, next)).toMatchObject({
        enabled: true,
        nextRunAt: future.startAt,
      });
    }
  });
  it("reserves manual request IDs before dispatch and reuses an identical create across restarts", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-schedule-requests-"));
    dirs.push(dir);
    const f = fixture(dir);
    const id = "c".repeat(32),
      key = "a".repeat(32);
    const [first, second] = await Promise.all([
      f.api.createSchedule(input, id),
      f.api.createSchedule(input, id),
    ]);
    expect(second.id).toBe(first.id);
    expect(await f.api.listSchedules()).toHaveLength(1);
    await expect(
      f.api.createSchedule({ ...input, goal: "Another" }, id)
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      f.api.runSchedule(first.id, key, "stale")
    ).rejects.toMatchObject({ status: 409 });
    expect(f.createSession).not.toHaveBeenCalled();
    const result = await f.api.runSchedule(first.id, key, first.updatedAt);
    expect(result).toMatchObject({ recentSessionIds: ["session-0"] });
    expect(result).not.toHaveProperty("manualRequests");
    await f.api.updateSchedule(first.id, { ...input, title: "New title" });
    const restored = fixture(dir);
    expect((await restored.api.createSchedule(input, id)).title).toBe(
      "New title"
    );
    await expect(restored.api.runSchedule(first.id, key)).rejects.toMatchObject(
      { status: 409, code: "request_conflict" }
    );
    expect(restored.createSession).not.toHaveBeenCalled();
  });
  it("loads paused storage plans after an older Core fills all 200 slots", async () => {
    const dir = await mkdtemp(join(tmpdir(), "schedule-rollback-"));
    dirs.push(dir);
    const legacy = Array.from({ length: 200 }, (_, i) => ({
      ...input,
      id: String(i),
      enabled: false,
    }));
    const id = "f741ecf9-896b-4f16-b796-d5a5701c348a";
    const storage = {
      id,
      kind: "recipe",
      enabled: false,
      title: "Disk",
      startAt: input.startAt,
      createdAt: input.startAt,
      updatedAt: input.startAt,
      recipe: {
        instanceId: "ins_" + "a".repeat(43),
        connectionRevision: "rev_" + "b".repeat(43),
        capability: "storage_space",
        contract: "inspection.v1",
        assertion: "no_anomalies",
        alertBelowPercent: 10,
        recoverAtPercent: 15,
        consecutiveChecks: 2,
      },
    };
    await writeFile(join(dir, "schedules.json"), JSON.stringify(legacy));
    await writeFile(
      join(dir, "capacity-schedules.json"),
      JSON.stringify([storage])
    );
    const { api } = fixture(dir);
    expect(await api.listSchedules()).toHaveLength(201);
    await expect(api.createSchedule(input)).rejects.toThrow("Schedule limit");
    await api.deleteSchedule(id);
    expect(await fixture(dir).api.listSchedules()).toHaveLength(200);
    await expect(api.createSchedule(input)).rejects.toThrow("Schedule limit");
  });
  it("persists the new session binding before the Goal can run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "schedule-dispatch-"));
    dirs.push(dir);
    const f = fixture(dir);
    const plan = await f.api.createSchedule(input);
    const execute = f.startGoal.getMockImplementation()!;
    f.startGoal.mockImplementationOnce(async (spec) => {
      const rows = JSON.parse(
        await readFile(join(dir, "schedules.json"), "utf8")
      );
      expect(rows[0]).toMatchObject({
        dispatching: true,
        lastSessionId: spec.thebeSessionId,
      });
      return execute(spec);
    });
    await f.api.runSchedule(plan.id);
    expect(f.runs).toHaveLength(1);
  });
  it("dispatches one shot once even when ticks race, and preserves the normal Goal input", async () => {
    const f = fixture();
    const schedule = await f.api.createSchedule({
      ...input,
      criteria: ["Use observations"],
      maxIterations: 3,
    });
    await Promise.all([f.api.tick(), f.api.tick()]);
    expect(f.startGoal).toHaveBeenCalledTimes(1);
    expect(f.startGoal).toHaveBeenCalledWith({
      thebeSessionId: "session-0",
      goal: input.goal,
      criteria: ["Use observations"],
      maxIterations: 3,
    });
    expect(await f.api.getSchedule(schedule.id)).toMatchObject({
      enabled: false,
      lastSessionId: "session-0",
      dispatching: false,
    });
  });
  it("runs an observe schedule read-only, and an ordinary one as before", async () => {
    const f = fixture();
    await f.api.createSchedule({ ...input, acceptMode: "observe" });
    await f.api.tick();
    expect(f.startGoal).toHaveBeenLastCalledWith(
      expect.objectContaining({ observe: true })
    );
    const g = fixture();
    await g.api.createSchedule({ ...input, acceptMode: "auto" });
    await g.api.tick();
    expect(g.startGoal.mock.calls[0]![0]).not.toHaveProperty("observe");
  });
  it("skips an automatic occurrence at the background budget but still allows a manual run", async () => {
    const f = fixture(undefined, { budgetExhausted: true });
    const schedule = await f.api.createSchedule({
      ...input,
      intervalMinutes: 60,
    });
    await f.api.tick();
    expect(f.startGoal).not.toHaveBeenCalled();
    expect(await f.api.getSchedule(schedule.id)).toMatchObject({
      enabled: true,
      lastError:
        "Occurrence skipped because today's background token budget is spent.",
    });

    await f.api.runSchedule(schedule.id);
    expect(f.startGoal).toHaveBeenCalledTimes(1);
  });
  it("refuses an unknown accept mode, and keeps the mode when a schedule is edited", async () => {
    const f = fixture();
    await expect(
      f.api.createSchedule({ ...input, acceptMode: "yolo" as never })
    ).rejects.toMatchObject({ status: 400 });
    const schedule = await f.api.createSchedule({
      ...input,
      intervalMinutes: 60,
      acceptMode: "observe",
    });
    expect(schedule.acceptMode).toBe("observe");
    const edited = await f.api.updateSchedule(schedule.id, {
      ...input,
      intervalMinutes: 60,
      acceptMode: "auto",
    });
    expect(edited.acceptMode).toBeUndefined();
  });
  it("passes allowAsk and reviewBeforeDone to the Goal, only when on, and validates them", async () => {
    const f = fixture();
    await f.api.createSchedule({
      ...input,
      allowAsk: true,
      reviewBeforeDone: true,
    });
    await f.api.tick();
    expect(f.startGoal).toHaveBeenLastCalledWith(
      expect.objectContaining({ allowAsk: true, reviewBeforeDone: true })
    );
    const g = fixture();
    await g.api.createSchedule({ ...input });
    await g.api.tick();
    expect(g.startGoal.mock.calls[0]![0]).not.toHaveProperty("allowAsk");
    expect(g.startGoal.mock.calls[0]![0]).not.toHaveProperty(
      "reviewBeforeDone"
    );
    await expect(
      g.api.createSchedule({ ...input, allowAsk: "yes" as never })
    ).rejects.toMatchObject({ status: 400 });
  });
  it("skips missed recurring occurrences and active/paused overlapping Goals", async () => {
    const f = fixture();
    const schedule = await f.api.createSchedule({
      ...input,
      intervalMinutes: 60,
    });
    f.time("2026-10-06T05:30:00Z");
    await f.api.tick();
    expect((await f.api.getSchedule(schedule.id)).nextRunAt).toBe(
      "2026-10-06T06:00:00.000Z"
    );
    f.runs[0]!.status = "paused";
    f.time("2026-10-06T06:01:00Z");
    await f.api.tick();
    expect(f.startGoal).toHaveBeenCalledTimes(1);
    await expect(f.api.runSchedule(schedule.id)).rejects.toMatchObject({
      status: 409,
    });
    expect((await f.api.getSchedule(schedule.id)).lastError).toContain(
      "skipped"
    );
  });
  it("keeps the next run when only the title changes", async () => {
    const f = fixture();
    const schedule = await f.api.createSchedule({
      ...input,
      intervalMinutes: 60,
    });
    f.time("2026-10-06T05:30:00Z");
    await f.api.tick();
    expect((await f.api.getSchedule(schedule.id)).nextRunAt).toBe(
      "2026-10-06T06:00:00.000Z"
    );

    const edited = await f.api.updateSchedule(schedule.id, {
      ...input,
      title: "Renamed check",
      intervalMinutes: 60,
    });
    expect(edited.nextRunAt).toBe("2026-10-06T06:00:00.000Z");

    f.time("2026-10-06T05:59:00Z");
    await f.api.tick();
    expect(f.startGoal).toHaveBeenCalledTimes(1);
  });
  it("persists edits and pause/resume/delete across recreation without replaying a completed occurrence", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-schedules-"));
    dirs.push(dir);
    const f = fixture(dir);
    const schedule = await f.api.createSchedule(input);
    await f.api.tick();
    const restored = fixture(dir);
    await restored.api.tick();
    expect(restored.startGoal).not.toHaveBeenCalled();
    expect((await restored.api.listSchedules())[0]?.lastSessionId).toBe(
      "session-0"
    );
    await restored.api.updateSchedule(schedule.id, {
      ...input,
      title: "Edited",
      intervalMinutes: 5,
    });
    await restored.api.setScheduleEnabled(schedule.id, true);
    await restored.api.setScheduleEnabled(schedule.id, false);
    const again = fixture(dir);
    expect((await again.api.getSchedule(schedule.id)).title).toBe("Edited");
    await again.api.deleteSchedule(schedule.id);
    expect(await fixture(dir).api.listSchedules()).toEqual([]);
  });
  it("retains failed dispatch information, never retries the same occurrence, and respects maintenance", async () => {
    const f = fixture();
    const schedule = await f.api.createSchedule(input);
    f.quiesce(true);
    await f.api.tick();
    expect(f.createSession).not.toHaveBeenCalled();
    f.quiesce(false);
    f.startGoal.mockRejectedValueOnce(new Error("provider unavailable"));
    await f.api.tick();
    await f.api.tick();
    expect(f.startGoal).toHaveBeenCalledTimes(1);
    expect(await f.api.getSchedule(schedule.id)).toMatchObject({
      lastError: "provider unavailable",
      lastSessionId: "session-0",
      enabled: false,
    });
  });
  it("does not replay an interrupted durable reservation", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thebe-schedules-"));
    dirs.push(dir);
    const f = fixture(dir);
    const row = await f.api.createSchedule(input);
    await writeFile(
      join(dir, "schedules.json"),
      JSON.stringify([
        {
          ...row,
          enabled: false,
          nextRunAt: undefined,
          dispatching: true,
          lastSessionId: "reserved",
        },
      ])
    );
    const restored = fixture(dir);
    await restored.api.tick();
    expect(restored.startGoal).not.toHaveBeenCalled();
    expect(await restored.api.getSchedule(row.id)).toMatchObject({
      dispatching: false,
      lastSessionId: "reserved",
      lastError: expect.stringContaining("restarted"),
    });
  });
  it("rejects invalid inputs before writing or running", async () => {
    const f = fixture();
    for (const patch of [
      { intervalMinutes: 0 },
      { maxIterations: 0 },
      { maxIterations: 1.5 },
      { startAt: "bad" },
      { title: "" },
      { criteria: [""] },
    ]) {
      await expect(
        f.api.createSchedule({ ...input, ...patch })
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(await f.api.listSchedules()).toEqual([]);
  });

  it("accepts a checkpoint budget above the old 32-checkpoint ceiling", async () => {
    const f = fixture();
    const row = await f.api.createSchedule({ ...input, maxIterations: 75 });
    expect(row.maxIterations).toBe(75);
  });
});

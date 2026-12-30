import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQuietHoursStore } from "../../../src/agent/communication/notifications/quiet-hours.ts";
import { createDeviceRegistry } from "../../../src/delivery/http/access/devices.ts";
import { createPushIdentity } from "../../../src/app/push/identity.ts";
import { createQuietHoursNotifier } from "../../../src/app/push/quiet-notifier.ts";
import {
  createPushNotifier,
  type DurablePushNotifier,
  type PushNotice,
} from "../../../src/app/push/notifier.ts";

const night = { start: "23:00", end: "07:00", timeZone: "UTC" };
const notice = (id: string): PushNotice => ({
  category: "thebe.permission",
  title: "Thebe",
  body: "An action is waiting for your approval.",
  deepLink: `thebe://approval/${id}`,
  id,
});

beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
afterEach(() => vi.useRealTimers());

async function setup(
  clock: { now: Date },
  options: { dir?: string; maxHeld?: number } = {}
) {
  const sent: string[] = [];
  const quiet = createQuietHoursStore({ dir: options.dir });
  await quiet.set(night);
  const inner: DurablePushNotifier = {
    notify: async (notice) => void sent.push(notice.id),
    flush: async () => undefined,
    status: () => ({ pending: 0, consecutiveFailures: 0, dropped: 0 }),
    history: () => [],
    close: () => undefined,
  };
  const notifier = createQuietHoursNotifier({
    inner,
    quiet,
    dir: options.dir,
    now: () => clock.now,
    maxHeld: options.maxHeld,
  });
  return { sent, quiet, notifier, inner };
}

describe("quiet hours notifier", () => {
  it("keeps a device named quiet separate from unassigned broadcasts after overflow and restart", async () => {
    const dir = await mkdtemp(join(tmpdir(), "quiet-device-"));
    const clock = { now: new Date("2026-11-06T23:30:00Z") };
    const registry = createDeviceRegistry();
    const device = await registry.register({
      relayDeviceId: "quiet",
      platform: "ios",
      token: "private",
      categories: [],
    });
    const open = () => setup(clock, { dir, maxHeld: 1 });
    const { notifier } = await open();
    await notifier.notify(notice("broadcast"));
    expect(notifier.history(10, [device])).toEqual([]);
    await notifier.notify({
      ...notice("test"),
      category: "thebe.push_test",
      relayDeviceId: "quiet",
    });
    expect(notifier.history(10, [device])).toMatchObject([
      { eventId: "test", status: "queued" },
    ]);
    await notifier.notify(notice("another"));
    notifier.close();

    const { notifier: restored } = await open();
    await restored.resume();
    expect(restored.history(10)).toHaveLength(3);
    const rows = restored.history(10, [device]);
    expect(rows).toMatchObject([
      { eventId: "test", status: "skipped", reason: "quiet_overflow" },
    ]);
    expect(rows[0]).not.toHaveProperty("targeted");
    restored.close();
  });

  it("projects held alerts only for currently subscribed devices before fan-out", async () => {
    const { notifier } = await setup({ now: new Date("2026-11-06T23:30:00Z") });
    const registry = createDeviceRegistry();
    for (const relayDeviceId of ["one", "two", "three"])
      await registry.register({
        relayDeviceId,
        token: "private-" + relayDeviceId,
        platform: "ios",
        categories: relayDeviceId === "two" ? [] : ["thebe.permission"],
      });
    await notifier.notify(notice("shared"));
    expect(notifier.history(10, await registry.list())).toMatchObject([
      { eventId: "shared", targetId: "one", reason: "quiet_hours" },
      { eventId: "shared", targetId: "three", reason: "quiet_hours" },
    ]);
    expect(notifier.status().quiet?.held).toBe(1);
    notifier.close();
  });
  it("releases older notices before a new arrival at the end of quiet hours", async () => {
    const clock = { now: new Date("2026-11-06T23:30:00Z") };
    const { sent, notifier } = await setup(clock);
    await notifier.notify(notice("queued"));
    clock.now = new Date("2026-11-07T07:00:00Z");
    await notifier.notify(notice("newer"));
    expect(sent).toEqual(["queued", "newer"]);
    notifier.close();
  });
  it("counts distinct held events and overflow across a restart, without exposing notice text", async () => {
    const dir = await mkdtemp(join(tmpdir(), "quiet-rollover-"));
    const clock = { now: new Date("2026-11-06T23:30:00Z") };
    const first = await setup(clock, { dir });
    for (let index = 0; index < 11; index++)
      await first.notifier.notify(notice("event-" + index));
    await first.notifier.notify(notice("event-10"));
    const expected = {
      pending: 0,
      quiet: { held: 10, overflow: 1, releaseAt: "2026-11-07T07:00:00.000Z" },
    };
    expect(first.notifier.status()).toMatchObject(expected);
    first.notifier.close();
    const second = await setup(clock, { dir });
    await second.notifier.resume();
    expect(second.notifier.status()).toMatchObject(expected);
    const rows = second.notifier.history(100);
    expect(rows).toHaveLength(11);
    expect(rows).toContainEqual(
      expect.objectContaining({
        eventId: "event-0",
        status: "skipped",
        reason: "quiet_overflow",
      })
    );
    expect(rows).toContainEqual(
      expect.objectContaining({
        eventId: "event-10",
        status: "queued",
        reason: "quiet_hours",
      })
    );
    expect(JSON.stringify(rows)).not.toContain("An action is waiting");
    second.notifier.close();
  });

  it("recomputes the release time on a zone change, then releases immediately on cancellation", async () => {
    const clock = { now: new Date("2026-11-06T23:30:00Z") };
    const { notifier, quiet, sent } = await setup(clock);
    await notifier.notify(notice("early"));
    await quiet.set({
      start: "23:00",
      end: "08:00",
      timeZone: "Asia/Shanghai",
    });
    await notifier.reschedule();
    expect(notifier.status().quiet?.releaseAt).toBe("2026-11-07T00:00:00.000Z");
    await quiet.set({
      start: "23:00",
      end: "07:45",
      timeZone: "Asia/Shanghai",
    });
    await notifier.reschedule();
    expect(notifier.status().quiet?.releaseAt).toBe("2026-11-06T23:45:00.000Z");
    await quiet.set(null);
    await notifier.reschedule();
    await vi.advanceTimersByTimeAsync(8 * 3600_000);
    expect(sent).toEqual(["early"]);
    notifier.close();
  });

  it("keeps the previous file until the receiving queue has persisted the event", async () => {
    const dir = await mkdtemp(join(tmpdir(), "quiet-handoff-"));
    const clock = { now: new Date("2026-11-07T01:00:00Z") };
    const { notifier, inner } = await setup(clock, { dir });
    await notifier.notify(notice("survives"));
    const previous = await readFile(join(dir, "quiet-held.json"), "utf8");
    inner.status = () => ({
      pending: 1,
      dropped: 0,
      consecutiveFailures: 0,
      storage: { state: "write_error", unsavedChanges: 1 },
    });
    clock.now = new Date("2026-11-07T09:00:00Z");
    await notifier.reschedule();
    expect(await readFile(join(dir, "quiet-held.json"), "utf8")).toBe(previous);
    expect(notifier.status().quiet?.held).toBe(1);
    notifier.close();
    const after = await setup(clock, { dir });
    await after.notifier.resume();
    expect(after.sent).toEqual(["survives"]);
    after.notifier.close();
  });

  it("persists held notices even if the skip log is unreadable", async () => {
    const dir = await mkdtemp(join(tmpdir(), "quiet-audit-"));
    const audit = join(dir, "quiet-skipped.json");
    await writeFile(audit, "corrupt");
    const clock = { now: new Date("2026-11-07T01:00:00Z") };
    const before = await setup(clock, { dir });
    await before.notifier.notify(notice("retained"));
    expect(before.notifier.status().quiet?.storageError).toBe(true);
    before.notifier.close();
    clock.now = new Date("2026-11-07T09:00:00Z");
    const after = await setup(clock, { dir });
    await after.notifier.resume();
    expect(after.sent).toEqual(["retained"]);
    expect(await readFile(audit, "utf8")).toBe("corrupt");
    after.notifier.close();
  });

  it("counts a broadcast once, then checks subscriptions before fan-out", async () => {
    const now = () => new Date("2026-11-07T01:00:00Z");
    const devices = createDeviceRegistry({ now });
    const subscribe = (id: string, enabled: boolean) =>
      devices.register({
        token: "test-" + id,
        platform: "ios",
        relayDeviceId: id,
        categories: enabled ? ["thebe.permission"] : [],
      });
    for (const device of ["one", "two", "three"]) await subscribe(device, true);
    const quiet = createQuietHoursStore({});
    await quiet.set(night);
    const inner = createPushNotifier({
      relayUrl: "https://relay.example",
      identity: createPushIdentity(),
      now,
      devices,
      fetch: async () => Response.json({ ok: true }),
    });
    const notifier = createQuietHoursNotifier({ inner, quiet, now });
    await notifier.notify(notice("shared"));
    expect(notifier.status().quiet?.held).toBe(1);
    await subscribe("one", false);
    await quiet.set(null);
    await notifier.flush();
    expect(
      notifier
        .history(10)
        .map((row) => row.targetId)
        .sort()
    ).toEqual(["three", "two"]);
    await quiet.set(night);
    await notifier.notify(notice("all-off"));
    for (const device of ["two", "three"]) await subscribe(device, false);
    await quiet.set(null);
    await notifier.flush();
    expect(notifier.history(10)).toContainEqual(
      expect.objectContaining({
        eventId: "all-off",
        status: "skipped",
        reason: "device_unsubscribed",
      })
    );
    notifier.close();
  });

  it("retries an interrupted handoff without an unhandled rejection", async () => {
    const clock = { now: new Date("2026-11-07T06:59:00Z") };
    const { notifier, inner, sent } = await setup(clock);
    await notifier.notify(notice("try-again"));
    inner.notify = vi
      .fn(inner.notify)
      .mockRejectedValueOnce(new Error("temporary"));
    clock.now = new Date("2026-11-07T07:00:00Z");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(notifier.status().quiet?.held).toBe(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toEqual(["try-again"]);
    notifier.close();
  });

  it("sends at once outside the window", async () => {
    const { sent, notifier } = await setup({
      now: new Date("2026-11-06T12:00:00Z"),
    });
    await notifier.notify(notice("a"));
    expect(sent).toEqual(["a"]);
  });

  it("holds during the window and sends when it ends, once each", async () => {
    const clock = { now: new Date("2026-11-06T23:30:00Z") };
    const { sent, notifier } = await setup(clock);
    await notifier.notify(notice("a"));
    await notifier.notify(notice("b"));
    await notifier.notify(notice("a"));
    expect(sent).toEqual([]);
    clock.now = new Date("2026-11-07T07:00:00Z");
    await vi.advanceTimersByTimeAsync(7.5 * 60 * 60_000);
    expect(sent).toEqual(["b", "a"]);
    notifier.stop();
  });

  it("keeps only the newest when more are held than the cap", async () => {
    const clock = { now: new Date("2026-11-07T01:00:00Z") };
    const { sent, notifier } = await setup(clock, { maxHeld: 2 });
    for (const id of ["a", "b", "c"]) await notifier.notify(notice(id));
    clock.now = new Date("2026-11-07T07:00:00Z");
    await vi.advanceTimersByTimeAsync(6 * 60 * 60_000);
    expect(sent).toEqual(["b", "c"]);
    notifier.stop();
  });

  it("serializes concurrent held notices before persisting", async () => {
    const dir = await mkdtemp(join(tmpdir(), "quiet-held-concurrent-"));
    const clock = { now: new Date("2026-11-07T01:00:00Z") };
    const { notifier } = await setup(clock, { dir });
    const notices = Array.from({ length: 20 }, (_, index) =>
      notice(`notice-${index}`)
    );

    await Promise.all(notices.map((row) => notifier.notify(row)));
    const saved = JSON.parse(
      await readFile(join(dir, "quiet-held.json"), "utf8")
    ) as PushNotice[];
    expect(saved.map((row) => row.id)).toEqual(
      notices.slice(-10).map((row) => row.id)
    );
    notifier.stop();
  });

  it("keeps holding when the window was moved later", async () => {
    const clock = { now: new Date("2026-11-07T01:00:00Z") };
    const { sent, quiet, notifier } = await setup(clock);
    await notifier.notify(notice("a"));
    await quiet.set({ start: "23:00", end: "09:00", timeZone: "UTC" });
    clock.now = new Date("2026-11-07T07:00:00Z");
    await vi.advanceTimersByTimeAsync(6 * 60 * 60_000);
    expect(sent).toEqual([]);
    clock.now = new Date("2026-11-07T09:00:00Z");
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
    expect(sent).toEqual(["a"]);
    notifier.stop();
  });

  it("survives a restart in the middle of the night", async () => {
    const dir = await mkdtemp(join(tmpdir(), "quiet-held-"));
    const clock = { now: new Date("2026-11-07T01:00:00Z") };
    const first = await setup(clock, { dir });
    await first.notifier.notify(notice("a"));
    first.notifier.stop();

    const second = await setup(clock, { dir });
    await second.notifier.resume();
    expect(second.sent).toEqual([]);
    clock.now = new Date("2026-11-07T07:00:00Z");
    await vi.advanceTimersByTimeAsync(6 * 60 * 60_000);
    // Sending rewrites the held file, which is real I/O the fake clock cannot wait for.
    await vi.waitFor(() => expect(second.sent).toEqual(["a"]));
    second.notifier.stop();
  });

  it("sends what was held at restart when the window is already over", async () => {
    const dir = await mkdtemp(join(tmpdir(), "quiet-held-"));
    const clock = { now: new Date("2026-11-07T01:00:00Z") };
    const first = await setup(clock, { dir });
    await first.notifier.notify(notice("a"));
    first.notifier.stop();

    clock.now = new Date("2026-11-07T09:00:00Z");
    const second = await setup(clock, { dir });
    await second.notifier.resume();
    expect(second.sent).toEqual(["a"]);
    // And it is not sent a second time on the next start.
    const third = await setup(clock, { dir });
    await third.notifier.resume();
    expect(third.sent).toEqual([]);
  });
});

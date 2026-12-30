import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDeviceRegistry } from "../../../src/delivery/http/access/devices.ts";
import { createPushIdentity } from "../../../src/app/push/identity.ts";
import {
  createPushNotifier,
  type DurablePushNotifier,
  type PushNotice,
} from "../../../src/app/push/notifier.ts";

const dirs: string[] = [];
const notifiers: DurablePushNotifier[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-04T12:00:00Z"));
});

afterEach(async () => {
  for (const notifier of notifiers.splice(0)) notifier.close();
  vi.useRealTimers();
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "thebe-outbox-"));
  dirs.push(dir);
  return dir;
}

type Received = {
  id: string;
  ticket?: string;
  seq?: number;
  device: string;
};

/** A relay stand-in: records what it accepted, and answers as the test says. */
function fakeRelay() {
  const received: Received[] = [];
  const attempts: [number, string][] = [];
  const start = Date.now();
  const state: {
    mode: "up" | "down" | "lost-response";
    respond?: (device: string, id: string) => Response | undefined;
  } = { mode: "up" };
  const fetchRelay = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string) as {
      relayDeviceId: string;
      id: string;
      ticket?: string;
      seq?: number;
    };
    attempts.push([Math.round((Date.now() - start) / 1000), body.id]);
    if (state.mode === "down") throw new Error("connect ECONNREFUSED");
    const answer = state.respond?.(body.relayDeviceId, body.id);
    if (answer) return answer;
    // Like the real relay: an id it has seen is acknowledged but not delivered twice.
    if (
      !received.some(
        (row) => row.device === body.relayDeviceId && row.id === body.id
      )
    ) {
      received.push({
        device: body.relayDeviceId,
        id: body.id,
        ticket: body.ticket,
        seq: body.seq,
      });
    }
    if (state.mode === "lost-response") throw new Error("socket hang up");
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as unknown as typeof fetch;
  return { received, attempts, state, fetch: fetchRelay };
}

async function setup(
  options: {
    dir?: string;
    devices?: string[];
    relay?: ReturnType<typeof fakeRelay>;
  } = {}
) {
  const dir = options.dir ?? (await tempDir());
  const devices = createDeviceRegistry({ dir });
  for (const [index, relayDeviceId] of (
    options.devices ?? ["relay-1"]
  ).entries()) {
    await devices.register({
      token: `token-${index}`,
      platform: "ios",
      relayDeviceId,
      categories: ["thebe.permission", "thebe.activity"],
    });
  }
  const relay = options.relay ?? fakeRelay();
  const notifier = createPushNotifier({
    relayUrl: "https://relay.example",
    identity: createPushIdentity({ dir }),
    devices,
    fetch: relay.fetch,
    dir,
  });
  notifiers.push(notifier);
  return { dir, devices, relay, notifier };
}

const notice = (id: string, ticket = "ticket-a"): PushNotice => ({
  category: "thebe.activity",
  title: "Thebe",
  body: "Something needs you.",
  deepLink: `thebe://ticket/${ticket}`,
  id,
  ticket,
});

const advance = (seconds: number) =>
  vi.advanceTimersByTimeAsync(seconds * 1000);

describe("push outbox", () => {
  it.each([1, 17, 60])(
    "honors a %is test limit without spending transient retries or daily quota",
    async (seconds) => {
      const { relay, notifier, dir } = await setup();
      relay.state.respond = () =>
        Response.json(
          { code: "push_test_rate_limited", error: "private-token" },
          { status: 429, headers: { "Retry-After": String(seconds) } }
        );
      await notifier.notify({
        ...notice("device-test-a"),
        category: "thebe.push_test",
        relayDeviceId: "relay-1",
      });
      await notifier.flush();
      expect(notifier.status()).toMatchObject({
        pending: 1,
        consecutiveFailures: 0,
        dropped: 0,
      });
      expect(notifier.status().quotaResetsAt).toBeUndefined();
      const nextAttemptAt = new Date(Date.now() + seconds * 1000).toISOString();
      expect(notifier.history(1)[0]).toMatchObject({
        reason: "push_test_rate_limited",
        nextAttemptAt,
      });
      notifier.close();
      relay.state.respond = undefined;
      const restarted = await setup({ dir, relay, devices: [] });
      await advance(seconds - 1);
      expect(relay.received).toHaveLength(0);
      await advance(1);
      await restarted.notifier.flush();
      expect(relay.received.map((r) => r.id)).toEqual(["device-test-a"]);
      restarted.notifier.close();
      const restored = await setup({ dir, relay, devices: [] });
      expect(restored.notifier.history(1)[0]).toMatchObject({
        status: "accepted",
        attempts: [
          {
            at: "2026-11-04T12:00:00.000Z",
            status: "queued",
            reason: "push_test_rate_limited",
            nextAttemptAt,
          },
          { at: nextAttemptAt, status: "accepted" },
        ],
      });
      expect(JSON.stringify(restored.notifier.history(1))).not.toContain(
        "private-token"
      );
    }
  );
  it("retains only the latest 20 attempts of a prolonged outage per device and event", async () => {
    const { relay, notifier } = await setup({ devices: ["one", "two"] });
    relay.state.respond = (id) =>
      id === "one"
        ? Response.json({ code: "delivery_paused" }, { status: 503 })
        : undefined;
    await notifier.notify(notice("shared"));
    await notifier.flush();
    await advance(60 * 21);
    relay.state.respond = undefined;
    await advance(60);
    const rows = notifier.history(2);
    expect(rows).toMatchObject([
      {
        eventId: "shared",
        targetId: "one",
        status: "accepted",
        attempts: expect.arrayContaining([
          { at: "2026-11-04T12:22:00.000Z", status: "accepted" },
        ]),
      },
      {
        eventId: "shared",
        targetId: "two",
        status: "accepted",
        attempts: [{ at: "2026-11-04T12:00:00.000Z", status: "accepted" }],
      },
    ]);
    expect(rows[0]?.attempts).toHaveLength(20);
  });
  it("paces the backlog per device even when retries fall a millisecond apart", async () => {
    const { relay, notifier } = await setup();
    relay.state.respond = () =>
      Response.json({ code: "delivery_paused" }, { status: 503 });
    await notifier.notify(notice("a", "one"));
    await notifier.flush();
    await vi.advanceTimersByTimeAsync(1);
    await notifier.notify(notice("b", "two"));
    await notifier.notify(notice("c", "two"));
    await notifier.flush();
    relay.state.respond = undefined;
    await advance(60);
    expect(relay.received.map((r) => r.id)).toEqual(["a"]);
    await advance(1);
    expect(relay.received.map((r) => r.id)).toEqual(["a", "b"]);
    await advance(1);
    expect(relay.received.map((r) => r.id)).toEqual(["a", "b", "c"]);
  });
  it("requires a positive acknowledgement for v3, including after a proxy page", async () => {
    const { devices, relay, dir, notifier: previous } = await setup();
    previous.close();
    const notifier = createPushNotifier({
      relayUrl: "https://relay.example",
      identity: createPushIdentity({ dir }),
      devices,
      dir,
      fetch: relay.fetch,
      prepare: async () => ({ createdAt: Math.floor(Date.now() / 1000) }),
    });
    notifiers.push(notifier);
    relay.state.respond = () => new Response("<html>Login</html>");
    await notifier.notify(notice("proxy"));
    await notifier.flush();
    expect(notifier.history(1)[0]).toMatchObject({
      status: "unknown",
      reason: "relay_result_unknown",
    });
    relay.state.respond = () => Response.json({ ok: true, duplicate: true });
    await advance(5);
    await notifier.flush();
    expect(notifier.history(1)[0]?.status).toBe("accepted");
  });

  it("keeps legacy diagnostics private and ignores impossible dates after upgrade", async () => {
    const dir = await tempDir();
    await writeFile(
      join(dir, "push-outbox.json"),
      JSON.stringify({
        version: 1,
        entries: [],
        seq: {},
        lastFailureAt: 1e17,
        lastError: "proxy-private",
        finished: [
          {
            queue: "q",
            device: "one",
            id: "evt",
            at: Date.now(),
            outcome: "dropped",
            reason: "relay-private",
            attempts: [
              {
                status: "failed",
                at: new Date().toISOString(),
                reason: "private-token",
              },
              {
                status: "failed",
                at: new Date().toISOString(),
                reason: "apns_rejected",
                body: "private-token",
              },
            ],
          },
        ],
      })
    );
    const { notifier } = await setup({ dir });
    expect(notifier.status().dropped).toBe(1);
    expect(
      JSON.stringify([notifier.status(), notifier.history(2)])
    ).not.toContain("private");
  });
  it.each([undefined, "delivery_paused"])(
    "retains paused events across restarts and rechecks each subscription (%s)",
    async (code) => {
      const first = await setup({ devices: ["relay-1", "relay-2"] });
      const { relay, dir } = first;
      relay.state.respond = () =>
        Response.json({ code, error: "delivery paused" }, { status: 503 });
      await first.notifier.notify(notice("pause"));
      await first.notifier.notify(notice("next"));
      await first.notifier.flush();
      expect(first.notifier.history(4)).toContainEqual(
        expect.objectContaining({
          status: "queued",
          reason: "delivery_paused",
          nextAttemptAt: "2026-11-04T12:01:00.000Z",
        })
      );
      await advance(180);
      expect(first.notifier.status()).toMatchObject({
        pending: 4,
        dropped: 0,
        consecutiveFailures: 0,
      });
      first.notifier.close();
      const second = await setup({ dir, devices: [], relay });
      const device = (await second.devices.list()).find(
        (row) => row.relayDeviceId === "relay-1"
      )!;
      await second.devices.revoke(device.registrationId);
      relay.state.respond = undefined;
      await advance(59);
      expect(relay.received).toHaveLength(0);
      await advance(1);
      await second.notifier.flush();
      expect(relay.received).toHaveLength(1);
      await advance(1);
      await second.notifier.flush();
      expect(
        relay.received.map((row) => [row.device, row.id, row.seq])
      ).toEqual([
        ["relay-2", "pause", 1],
        ["relay-2", "next", 2],
      ]);
      expect(second.notifier.history(4)).toContainEqual(
        expect.objectContaining({
          targetId: "relay-1",
          status: "skipped",
          reason: "device_revoked",
        })
      );
    }
  );

  it.each([
    ["1", 5],
    ["600", 300],
    ["invalid", 60],
    ["15", 15],
  ] as const)("bounds pause hints (%s)", async (retryAfter, delay) => {
    const { notifier, relay } = await setup();
    relay.state.respond = () =>
      Response.json(
        { code: "delivery_paused" },
        { status: 503, headers: { "Retry-After": retryAfter } }
      );
    await notifier.notify(notice("n1"));
    await notifier.flush();
    expect(notifier.history(1)[0]).toMatchObject({
      nextAttemptAt: new Date(Date.now() + delay * 1000).toISOString(),
    });
  });

  it("keeps uncertainty through maintenance, restart and a final rejection", async () => {
    const { notifier, dir, relay } = await setup();
    relay.state.mode = "lost-response";
    await notifier.notify(notice("uncertain"));
    await notifier.flush();
    relay.state.respond = () =>
      Response.json({ code: "delivery_paused" }, { status: 503 });
    await advance(5);
    expect(notifier.history(1)[0]).toMatchObject({
      status: "unknown",
      reason: "relay_result_unknown",
    });
    notifier.close();
    relay.state.respond = () =>
      Response.json(
        { code: "apns_rejected", error: "private-token" },
        { status: 502 }
      );
    const restart = await setup({ dir, relay });
    await advance(60);
    await restart.notifier.flush();
    expect(restart.notifier.status().pending).toBe(0);
    expect(restart.notifier.history(1)[0]).toMatchObject({
      status: "unknown",
      reason: "relay_result_unknown",
      attempts: [
        { status: "unknown", reason: "relay_result_unknown" },
        { status: "queued", reason: "delivery_paused" },
        { status: "failed", reason: "apns_rejected" },
      ],
    });
    expect(JSON.stringify(restart.notifier.status())).not.toContain(
      "private-token"
    );
  });

  it("bounds temporary rejections, isolates invalid registrations and never echoes provider content", async () => {
    const { notifier, relay } = await setup({
      devices: ["ok", "invalid", "rejected", "busy", "other"],
    });
    relay.state.respond = (device) => {
      if (device === "ok") return undefined;
      if (device === "other")
        return Response.json(
          { error: "delivery paused private-token" },
          { status: 503 }
        );
      const code =
        device === "busy"
          ? "apns_temporary_failure"
          : device === "invalid"
            ? "device_token_invalid"
            : "apns_rejected";
      return Response.json(
        { code, error: "private-token" },
        { status: device === "invalid" ? 410 : 502 }
      );
    };
    await notifier.notify(notice("n1"));
    await notifier.flush();
    expect(notifier.status()).toMatchObject({ pending: 2, dropped: 2 });
    await advance(15);
    expect(relay.received.map((row) => row.device)).toEqual(["ok"]);
    expect(relay.attempts).toHaveLength(9);
    expect(notifier.status()).toMatchObject({ pending: 0, dropped: 4 });
    expect(notifier.history(5)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          targetId: "busy",
          status: "failed",
          reason: "apns_temporary_failure",
        }),
        expect.objectContaining({
          targetId: "invalid",
          reason: "device_token_invalid",
        }),
        expect.objectContaining({
          targetId: "rejected",
          reason: "apns_rejected",
        }),
      ])
    );
    expect(
      JSON.stringify([notifier.status(), notifier.history(5)])
    ).not.toContain("private-token");
  });
  it("delivers a ticket's notices to a device in order, each with a sequence number", async () => {
    const { notifier, relay } = await setup();
    await notifier.notify(notice("n1"));
    await notifier.notify(notice("n2"));
    await notifier.notify(notice("n3"));
    await notifier.flush();
    expect(relay.received.map((row) => [row.id, row.ticket, row.seq])).toEqual([
      ["n1", "ticket-a", 1],
      ["n2", "ticket-a", 2],
      ["n3", "ticket-a", 3],
    ]);
  });

  it("numbers each ticket's notices separately for each device", async () => {
    const { notifier, relay } = await setup({
      devices: ["relay-1", "relay-2"],
    });
    await notifier.notify(notice("a1", "ticket-a"));
    await notifier.notify(notice("b1", "ticket-b"));
    await notifier.notify(notice("a2", "ticket-a"));
    await notifier.flush();
    const forDevice = (device: string, ticket: string) =>
      relay.received
        .filter((row) => row.device === device && row.ticket === ticket)
        .map((row) => [row.id, row.seq]);
    expect(forDevice("relay-1", "ticket-a")).toEqual([
      ["a1", 1],
      ["a2", 2],
    ]);
    expect(forDevice("relay-2", "ticket-a")).toEqual([
      ["a1", 1],
      ["a2", 2],
    ]);
    expect(forDevice("relay-2", "ticket-b")).toEqual([["b1", 1]]);
  });

  it("keeps every notice through a ten-minute relay outage and delivers each once, in order", async () => {
    const { notifier, relay } = await setup();
    relay.state.mode = "down";
    await notifier.notify(notice("n1"));
    await notifier.notify(notice("n2"));
    await advance(10 * 60);
    expect(relay.received).toEqual([]);
    expect(notifier.status().pending).toBe(2);
    expect(notifier.status().consecutiveFailures).toBeGreaterThanOrEqual(5);
    expect(notifier.status().dropped).toBe(0);

    relay.state.mode = "up";
    await advance(300);
    expect(relay.received.map((row) => [row.id, row.seq])).toEqual([
      ["n1", 1],
      ["n2", 2],
    ]);
    expect(notifier.status()).toMatchObject({
      pending: 0,
      consecutiveFailures: 0,
      dropped: 0,
    });
    await advance(3600);
    expect(relay.received).toHaveLength(2);
  });

  it("retries the head with back-off from 5 to 300 seconds while later notices wait behind it", async () => {
    const { notifier, relay } = await setup();
    relay.state.mode = "down";
    await notifier.notify(notice("n1"));
    await notifier.notify(notice("n2"));
    await advance(700);
    expect(relay.attempts).toEqual([
      [0, "n1"],
      [5, "n1"],
      [15, "n1"],
      [35, "n1"],
      [75, "n1"],
      [155, "n1"],
      [315, "n1"],
      [615, "n1"],
    ]);
    expect(relay.received).toEqual([]);
  });

  it("drops the head after three transient failures and moves the queue on", async () => {
    const { notifier, relay } = await setup();
    relay.state.respond = (_device, id) =>
      id === "n1"
        ? new Response(JSON.stringify({ error: "APNs refused the notice" }), {
            status: 502,
          })
        : undefined;
    await notifier.notify(notice("n1"));
    await notifier.notify(notice("n2"));
    await advance(1);
    expect(relay.received).toEqual([]);
    await advance(5);
    await advance(10);
    expect(relay.received.map((row) => row.id)).toEqual(["n2"]);
    expect(notifier.status()).toMatchObject({ pending: 0, dropped: 1 });
    expect(notifier.status().lastDrop).toMatchObject({
      id: "n1",
      reason: expect.stringContaining("APNs refused"),
    });
    await advance(3600);
    expect(relay.received.map((row) => row.id)).toEqual(["n2"]);
  });

  it("drops a notice at once when the relay refuses it for good, and records why", async () => {
    const { notifier, relay } = await setup();
    relay.state.respond = (_device, id) =>
      id === "n1"
        ? new Response(JSON.stringify({ error: "bad signature" }), {
            status: 401,
          })
        : undefined;
    await notifier.notify(notice("n1"));
    await notifier.notify(notice("n2"));
    await notifier.flush();
    expect(relay.received.map((row) => row.id)).toEqual(["n2"]);
    expect(notifier.status().dropped).toBe(1);
    expect(notifier.status().lastDrop).toMatchObject({
      id: "n1",
      reason: "relay refused (401): bad signature",
    });
    expect(notifier.status().consecutiveFailures).toBe(0);
  });

  it("drops a notice for a device the relay no longer knows without blocking another device", async () => {
    const { notifier, relay } = await setup({
      devices: ["relay-1", "relay-2"],
    });
    relay.state.respond = (device) =>
      device === "relay-1"
        ? new Response(JSON.stringify({ error: "unknown device" }), {
            status: 404,
          })
        : undefined;
    await notifier.notify(notice("n1"));
    await notifier.flush();
    expect(relay.received.map((row) => [row.device, row.id])).toEqual([
      ["relay-2", "n1"],
    ]);
    expect(notifier.status().dropped).toBe(1);
  });

  it("shows a notice once when the relay delivered it but the answer was lost", async () => {
    const { notifier, relay } = await setup();
    relay.state.mode = "lost-response";
    await notifier.notify(notice("n1"));
    await advance(1);
    expect(relay.received).toHaveLength(1);
    relay.state.mode = "up";
    await advance(300);
    expect(relay.received).toHaveLength(1);
    expect(notifier.status()).toMatchObject({ pending: 0, dropped: 0 });
  });

  it("ignores a notice id it was already given", async () => {
    const { notifier, relay } = await setup();
    await notifier.notify(notice("n1"));
    await notifier.notify(notice("n1"));
    await notifier.flush();
    await notifier.notify(notice("n1"));
    await notifier.flush();
    expect(relay.received).toHaveLength(1);
  });

  it("keeps undelivered notices across a Core restart", async () => {
    const first = await setup();
    first.relay.state.mode = "down";
    await first.notifier.notify(notice("n1"));
    await first.notifier.notify(notice("n2"));
    await advance(30);
    first.notifier.close();

    const second = await setup({ dir: first.dir });
    await advance(300);
    expect(second.relay.received.map((row) => [row.id, row.seq])).toEqual([
      ["n1", 1],
      ["n2", 2],
    ]);
  });

  it("continues a ticket's numbering and remembers delivered ids after a restart", async () => {
    const first = await setup();
    await first.notifier.notify(notice("n1"));
    await first.notifier.flush();
    first.notifier.close();

    const second = await setup({ dir: first.dir });
    await second.notifier.notify(notice("n1"));
    await second.notifier.notify(notice("n2"));
    await second.notifier.flush();
    expect(second.relay.received.map((row) => [row.id, row.seq])).toEqual([
      ["n2", 2],
    ]);
  });

  it("sends nothing to devices that did not ask for the category", async () => {
    const dir = await tempDir();
    const devices = createDeviceRegistry({ dir });
    await devices.register({
      token: "t",
      platform: "ios",
      relayDeviceId: "relay-1",
      categories: ["thebe.permission"],
    });
    const relay = fakeRelay();
    const notifier = createPushNotifier({
      relayUrl: "https://relay.example",
      identity: createPushIdentity({ dir }),
      devices,
      fetch: relay.fetch,
      dir,
    });
    notifiers.push(notifier);
    await notifier.notify(notice("n1"));
    await notifier.flush();
    expect(relay.received).toEqual([]);
    expect(notifier.status().pending).toBe(0);
  });
});

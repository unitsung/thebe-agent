import { expect, it, vi } from "vitest";
import { z } from "zod";
import { createThebeApp } from "../../../src/app/create.ts";
import { createFakeRuntime } from "../../support/runtime/index.ts";

it("reports a held device test over HTTP and releases only eligible events when quiet hours are disabled", async () => {
  let now = new Date("2026-12-28T23:30:00Z");
  const sent: string[] = [];
  const unused = async () => {
    throw new Error("No container calls expected");
  };
  const app = createThebeApp({
    runtime: createFakeRuntime().runtime,
    provider: {
      listContainers: unused,
      inspectContainer: unused,
      getContainerLogs: unused,
      getStatusSummary: unused,
    },
    now: () => now,
    token: "owner",
    pushRelayUrl: "https://relay.example",
    pushPairingRequired: true,
    pushFetch: async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path === "/v1/capabilities")
        return Response.json({
          protocol: "thebe-push-v3",
          events: ["thebe.permission", "thebe.push_test"],
        });
      if (path === "/v1/events") sent.push(JSON.parse(String(init?.body)).id);
      return Response.json({ ok: true });
    },
  });
  const call = async (path: string, method = "GET", body?: object) => {
    const response = await app.handler.handle(
      new Request("http://127.0.0.1/v1/" + path, {
        method,
        headers: { "x-thebe-token": "owner" },
        body: JSON.stringify(body),
      })
    );
    expect(response.ok).toBe(true);
    return response.json();
  };
  try {
    const testDevice = async (relayDeviceId: string) => {
      const { registrationId } = z.object({ registrationId: z.string() }).parse(
        await call("devices", "POST", {
          platform: "ios",
          token: "token-" + relayDeviceId,
          relayDeviceId,
        })
      );
      const path = "push/devices/" + registrationId;
      const test = async () =>
        z
          .object({ id: z.string() })
          .parse(await call(path + "/test", "POST", {})).id;
      return { relayDeviceId, path, test };
    };
    const a = await testDevice("quiet");
    const b = await testDevice("other");
    await call("push/quiet-hours", "PUT", {
      quietHours: { start: "23:00", end: "07:00", timeZone: "UTC" },
    });
    const expired = await a.test();
    expect(await call("health")).toMatchObject({
      push: {
        pending: 0,
        quiet: {
          held: 1,
          overflow: 0,
          releaseAt: "2026-12-29T07:00:00.000Z",
          expiresBeforeRelease: 1,
        },
      },
    });
    expect(await call("notifications/history")).toMatchObject({
      items: expect.arrayContaining([
        expect.objectContaining({
          status: "queued",
          reason: "quiet_expiring",
          eventId: expired,
          targetId: a.relayDeviceId,
          nextAttemptAt: "2026-12-29T07:00:00.000Z",
        }),
      ]),
    });
    now = new Date("2026-12-29T06:50:00Z");
    const revoked = await b.test();
    const live = await a.test();
    expect(await call(a.path + "/history-export")).toMatchObject({
      items: [
        { kind: "test", status: "queued", reason: "quiet_hours" },
        { kind: "test", status: "queued", reason: "quiet_expiring" },
      ],
    });
    expect(await call("health")).toMatchObject({
      push: { pending: 0, quiet: { held: 3, expiresBeforeRelease: 1 } },
    });
    await call(b.path, "DELETE");
    expect(sent).toEqual([]);
    await call("push/quiet-hours", "PUT", { quietHours: null });
    await vi.waitFor(async () => {
      expect(await call("notifications/history")).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({
            status: "skipped",
            reason: "notice_expired",
            eventId: expired,
          }),
          expect.objectContaining({
            status: "skipped",
            reason: "device_revoked",
            eventId: revoked,
          }),
          expect.objectContaining({ status: "accepted", eventId: live }),
        ]),
      });
    });
    expect(sent).toEqual([live]);
  } finally {
    await app.agent.quiesce();
  }
});

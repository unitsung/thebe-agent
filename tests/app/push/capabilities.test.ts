import { afterEach, expect, it, vi } from "vitest";
import { createRelayCapabilities } from "../../../src/app/push/capabilities.ts";
import { createPushRevocations } from "../../../src/app/push/revocations.ts";
import { createPushIdentity } from "../../../src/app/push/identity.ts";
import { createDeviceRegistry } from "../../../src/delivery/http/access/devices.ts";

const relayUrl = "https://relay.example";
const protocol = "thebe-push-v3";
const extended = () =>
  Response.json({
    protocol,
    events: ["thebe.permission", "thebe.push_test", "thebe.ticket"],
    revokeByCore: true,
  });
const legacy = () => new Response(null, { status: 404 });
const now = () => new Date();

afterEach(() => {
  vi.useRealTimers();
});

it("coalesces reads and expires results, including offline and malformed responses", async () => {
  vi.useFakeTimers();
  const probe = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(new Response("bad json"))
    .mockResolvedValueOnce(
      Response.json({
        protocol: "other",
        events: ["thebe.permission"],
        revokeByCore: true,
      })
    )
    .mockResolvedValueOnce(
      Response.json({ protocol, events: ["thebe.permission", "thebe.ticket"] })
    )
    .mockResolvedValueOnce(legacy());
  const read = createRelayCapabilities({ relayUrl, now, fetch: probe });
  expect(await Promise.all([read(), read()])).toEqual([
    { relayStatus: "unknown" },
    { relayStatus: "unknown" },
  ]);
  await read();
  expect(probe).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(5_000);
  expect(await read()).toEqual({ relayStatus: "unknown" });
  expect(await read(true)).toEqual({ relayStatus: "unknown" });
  expect(await read(true)).toEqual({
    relayStatus: "extended",
    ticketAlertsAvailable: true,
  });
  vi.advanceTimersByTime(30_000);
  expect(await read()).toEqual({ relayStatus: "approval_only" });
  expect(probe).toHaveBeenCalledTimes(5);
});

it("backs off unsupported and failed remote revocations and only completes on 204", async () => {
  vi.useFakeTimers();
  const devices = createDeviceRegistry({ now });
  const { registrationId } = await devices.register({
    token: "token",
    platform: "ios",
    relayDeviceId: "paired",
    categories: ["thebe.permission"],
  });
  await devices.revoke(registrationId);
  const probe = vi
    .fn()
    .mockImplementationOnce(legacy)
    .mockImplementation(extended);
  const post = vi
    .fn()
    .mockResolvedValueOnce(legacy())
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  const sync = createPushRevocations({
    devices,
    identity: createPushIdentity({}),
    relayUrl,
    now,
    capabilities: createRelayCapabilities({ relayUrl, now, fetch: probe }),
    fetch: post,
  });
  await Promise.all([sync.flush(), sync.flush()]);
  expect(await devices.list()).toEqual([]);
  vi.advanceTimersByTime(15_000);
  await sync.flush();
  expect(probe).toHaveBeenCalledTimes(1);
  expect(post).not.toHaveBeenCalled();
  vi.advanceTimersByTime(15_000);
  await sync.flush();
  expect(post).toHaveBeenCalledTimes(1);
  expect(await devices.listManaged()).toMatchObject([
    { revocation: "pending" },
  ]);
  vi.advanceTimersByTime(59_999);
  await sync.flush();
  expect(post).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  await sync.flush();
  await sync.flush();
  expect(post).toHaveBeenCalledTimes(2);
  expect(await devices.listManaged()).toMatchObject([
    { revocation: "complete" },
  ]);
});

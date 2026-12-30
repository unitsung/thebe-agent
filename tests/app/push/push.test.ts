import { mkdtemp, rm } from "node:fs/promises";
import { createPublicKey, verify } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ContainerInfoProvider,
  ContainerState,
} from "../../../src/agent/capabilities/containers.ts";
import { createDeviceRegistry } from "../../../src/delivery/http/access/devices.ts";
import { createThebeHttpHandler } from "../../../src/delivery/http/handler.ts";
import { splitAdminListeners } from "../../../src/delivery/http/server/admin-web.ts";
import { createThebeApp } from "../../../src/app/create.ts";
import { createFakeRuntime } from "../../support/runtime/index.ts";
import {
  createPushIdentity,
  pushEventMessage,
} from "../../../src/app/push/identity.ts";
import { createPushNotifier } from "../../../src/app/push/notifier.ts";
import { createNotificationService } from "../../../src/agent/communication/notifications/service.ts";

const dirs: string[] = [];
const apps: Array<ReturnType<typeof createThebeApp>> = [];
const extendedRelay = () =>
  Response.json({
    protocol: "thebe-push-v3",
    events: ["thebe.permission", "thebe.push_test", "thebe.ticket"],
    revokeByCore: true,
  });
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(apps.splice(0).map((a) => a.agent.quiesce()));
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "thebe-push-"));
  dirs.push(dir);
  return dir;
}

function publicKeyOf(raw: string) {
  return createPublicKey({
    key: Buffer.concat([
      Buffer.from("302a300506032b6570032100", "hex"),
      Buffer.from(raw, "base64url"),
    ]),
    format: "der",
    type: "spki",
  });
}

describe("push identity", () => {
  it("pairs through the HTTPS API address when the admin UI uses a separate port", async () => {
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: emptyContainers(),
      token: "owner",
      pushRelayUrl: "https://relay.example",
      pushPairingRequired: true,
      allowedHosts: ["core.example"],
    });
    apps.push(app);
    const web = "https://core.example:8789";
    const { main } = splitAdminListeners(app.handler, "", [], web, 8787);
    const invite = (origin: string, host = "core.example:8787") =>
      main.handle(
        new Request("http://core.example:8787/v1/push/invitations", {
          method: "POST",
          headers: { origin, host, "x-thebe-token": "owner" },
          body: "{}",
        })
      );
    expect((await invite("https://core.example:8888")).status).toBe(403);
    expect((await invite(web, "other.example:8787")).status).toBe(403);
    const result = await invite(web);
    expect(result.status).toBe(201);
    expect(result.headers.get("access-control-allow-origin")).toBe(web);
    const { url } = (await result.json()) as { url: string };
    expect(new URL(url).searchParams.get("core")).toBe(
      "https://core.example:8787"
    );
  });

  it("issues an HTTPS-only invite that rejects expiry, fingerprint mismatch, and concurrent replay", async () => {
    let now = new Date("2026-12-04T00:00:00Z");
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: switchableContainers([]).provider,
      token: "owner",
      now: () => now,
      pushRelayUrl: "https://relay.example",
      pushFetch: async () => extendedRelay(),
      pushPairingRequired: true,
      allowedHosts: ["core.example"],
    });
    apps.push(app);
    const identity = await app.handler.handle(
      new Request("http://core.example/v1/push/identity", {
        headers: { "x-thebe-token": "owner" },
      })
    );
    expect(await identity.json()).toMatchObject({
      invitationsAvailable: true,
      testPushAvailable: true,
    });
    const request = (
      path: string,
      body: object,
      origin = "https://core.example"
    ) =>
      app.handler.handle(
        new Request(`http://core.example/v1/push/${path}`, {
          method: "POST",
          headers: { "x-thebe-token": "owner", origin },
          body: JSON.stringify(body),
        })
      );
    expect(
      (await request("invitations", {}, "http://core.example")).status
    ).toBe(400);
    const response = await request("invitations", {});
    expect(response.status).toBe(201);
    const { url, expiresAt } = (await response.json()) as {
      url: string;
      expiresAt: string;
    };
    const invite = new URL(url);
    expect([...invite.searchParams.keys()].sort()).toEqual([
      "core",
      "fingerprint",
      "invite",
    ]);
    expect(invite.searchParams.get("core")).toBe("https://core.example");
    expect(expiresAt).toBe("2026-12-04T00:05:00.000Z");
    const fields = {
      challenge: Buffer.alloc(32).toString("base64url"),
      invitationId: invite.searchParams.get("invite"),
      fingerprint: invite.searchParams.get("fingerprint"),
    };
    expect(
      (
        await request("pairing-proof", {
          ...fields,
          fingerprint: "0".repeat(64),
        })
      ).status
    ).toBe(403);
    const responses = await Promise.all([
      request("pairing-proof", fields),
      request("pairing-proof", fields),
    ]);
    expect(responses.map((item) => item.status).sort()).toEqual([200, 410]);
    const next = new URL(
      ((await (await request("invitations", {})).json()) as { url: string }).url
    );
    now = new Date(expiresAt);
    expect(
      (
        await request("pairing-proof", {
          ...fields,
          invitationId: next.searchParams.get("invite"),
        })
      ).status
    ).toBe(410);
  });

  it("does not advertise invitations when the Relay uses HTTP", async () => {
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: emptyContainers(),
      token: "owner",
      pushRelayUrl: "http://relay.example",
      pushFetch: async () => extendedRelay(),
      pushPairingRequired: true,
      allowedHosts: ["core.example"],
    });
    apps.push(app);
    const headers = { "x-thebe-token": "owner" };
    const response = await app.handler.handle(
      new Request("https://core.example/v1/push/identity", { headers })
    );
    const identity = await response.json();
    expect(identity).toMatchObject({ pairingRequired: true });
    expect(identity).not.toHaveProperty("invitationsAvailable");
    const invite = await app.handler.handle(
      new Request("https://core.example/v1/push/invitations", {
        method: "POST",
        headers,
      })
    );
    expect(invite.status).toBe(400);
  });

  it("keeps the same key across restarts and signs what the public half verifies", async () => {
    const dir = await tempDir();
    const first = createPushIdentity({ dir });
    const again = createPushIdentity({ dir });
    expect(again.publicKey).toBe(first.publicKey);
    const signature = first.sign("hello");
    expect(
      verify(
        null,
        Buffer.from("hello"),
        publicKeyOf(first.publicKey),
        Buffer.from(signature, "base64url")
      )
    ).toBe(true);
    expect(
      verify(
        null,
        Buffer.from("other"),
        publicKeyOf(first.publicKey),
        Buffer.from(signature, "base64url")
      )
    ).toBe(false);
  });
});

describe("push notifier", () => {
  it("rechecks writes on downgrade, keeps opt-out available and never queues a rejected test", async () => {
    let response = extendedRelay;
    const requests: string[] = [];
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      token: "owner",
      provider: emptyContainers(),
      pushRelayUrl: "https://relay.example",
      pushPairingRequired: true,
      pushFetch: async (url) => {
        requests.push(new URL(String(url)).pathname);
        return response();
      },
    });
    const call = (path: string, method = "GET", body?: object) =>
      app.handler.handle(
        new Request("http://127.0.0.1/v1/" + path, {
          method,
          headers: { "x-thebe-token": "owner" },
          body: JSON.stringify(body),
        })
      );
    try {
      const register = async (token: string, relayDeviceId?: string) => {
        const device = (await (
          await call("devices", "POST", {
            token,
            platform: "ios",
            relayDeviceId,
            categories: ["thebe.permission", "thebe.ticket"],
          })
        ).json()) as { categories: string[]; registrationId: string };
        expect(device.categories).toEqual(["thebe.permission"]);
        return "push/devices/" + device.registrationId;
      };
      const device = await register("paired", "paired");
      const unpaired = await register("unpaired");
      expect(
        (await call(unpaired, "PATCH", { ticketAlerts: true })).status
      ).toBe(404);
      expect((await call(device, "PATCH", { ticketAlerts: true })).status).toBe(
        200
      );
      response = () => new Response(null, { status: 404 });
      expect((await call(device + "/test", "POST", {})).status).toBe(503);
      expect((await call(device, "PATCH", { ticketAlerts: true })).status).toBe(
        503
      );
      const count = requests.length;
      const off = await call(device, "PATCH", { ticketAlerts: false });
      expect(await off.json()).toMatchObject({
        device: { categories: ["thebe.permission"] },
      });
      const identity = await (await call("push/identity")).json();
      expect(identity).toMatchObject({
        relayStatus: "approval_only",
        pairingRequired: true,
      });
      expect(identity).not.toHaveProperty("testPushAvailable");
      expect(identity).not.toHaveProperty("ticketAlertsAvailable");
      expect(requests).toHaveLength(count);
      expect(new Set(requests)).toEqual(new Set(["/v1/capabilities"]));
      expect(await (await call("health")).json()).toMatchObject({
        push: { pending: 0, dropped: 0 },
      });
    } finally {
      await app.agent.quiesce();
    }
  });

  it("distinguishes an offline Relay from an ambiguous send timeout", async () => {
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: switchableContainers([]).provider,
      token: "owner",
      pushRelayUrl: "https://relay.example",
      pushPairingRequired: true,
      pushFetch: async (_url, init) => {
        if (init?.method === "GET") return extendedRelay();
        const event = JSON.parse(String(init?.body));
        if (event.relayDeviceId === Buffer.alloc(32, 1).toString("base64url")) {
          throw new DOMException("no response", "TimeoutError");
        }
        throw new TypeError("connection refused");
      },
    });
    apps.push(app);
    const call = (path: string, body?: object) =>
      app.handler.handle(
        new Request(`http://127.0.0.1/v1/${path}`, {
          method: body ? "POST" : "GET",
          headers: { "x-thebe-token": "owner" },
          ...(body ? { body: JSON.stringify(body) } : {}),
        })
      );
    for (const code of [1, 2]) {
      const device = {
        platform: "ios",
        relayDeviceId: Buffer.alloc(32, code).toString("base64url"),
        token: `token-${code}`,
      };
      const { registrationId } = (await (
        await call("devices", device)
      ).json()) as { registrationId: string };
      expect(
        (await call(`push/devices/${registrationId}/test`, {})).status
      ).toBe(202);
    }
    await vi.waitFor(async () => {
      expect(await (await call("notifications/history")).json()).toEqual({
        items: expect.arrayContaining([
          expect.objectContaining({
            status: "unknown",
            reason: "relay_result_unknown",
          }),
          expect.objectContaining({
            status: "failed",
            reason: "relay_offline",
          }),
        ]),
      });
    });
  });
  it("stops queueing a revoked device while Relay is offline and retries after restart", async () => {
    const dir = await tempDir();
    const requests: string[] = [];
    let online = false;
    const makeApp = () => {
      const app = createThebeApp({
        runtime: createFakeRuntime().runtime,
        provider: switchableContainers([]).provider,
        token: "owner",
        agentStoreDir: dir,
        pushRelayUrl: "https://relay.example",
        pushPairingRequired: true,
        pushFetch: async (url) => {
          if (new URL(String(url)).pathname === "/v1/capabilities")
            return extendedRelay();
          requests.push(String(url));
          if (!online) throw new TypeError("offline");
          return new Response(null, { status: 204 });
        },
      });
      apps.push(app);
      return (path: string, method = "GET", body?: object) =>
        app.handler.handle(
          new Request(`http://127.0.0.1/v1/${path}`, {
            method,
            headers: { "x-thebe-token": "owner" },
            ...(body ? { body: JSON.stringify(body) } : {}),
          })
        );
    };
    const call = makeApp();
    const device = {
      platform: "ios",
      relayDeviceId: Buffer.alloc(32, 4).toString("base64url"),
      token: "paired",
      categories: ["thebe.permission"],
    };
    const { registrationId } = (await (
      await call("devices", "POST", device)
    ).json()) as { registrationId: string };
    expect(
      (await call(`push/devices/${registrationId}`, "DELETE")).status
    ).toBe(202);
    expect(await (await call("push/devices")).json()).toMatchObject({
      devices: [
        expect.objectContaining({ registrationId, revocation: "pending" }),
      ],
    });
    expect(
      (await call(`push/devices/${registrationId}/test`, "POST", {})).status
    ).toBe(404);
    expect(
      (await call("devices", "POST", { ...device, token: "rotated" })).status
    ).toBe(410);
    await vi.waitFor(() =>
      expect(requests).toEqual([
        "https://relay.example/v1/registrations/revoke-by-core",
      ])
    );
    expect(await (await call("push/devices")).json()).toMatchObject({
      devices: [
        {
          revocationCheck: {
            lastAt: expect.any(String),
            nextAt: expect.any(String),
          },
        },
      ],
    });
    await apps.at(-1)?.agent.quiesce();
    online = true;
    const restored = makeApp();
    await vi.waitFor(async () =>
      expect(await (await restored("push/devices")).json()).toMatchObject({
        devices: [
          expect.objectContaining({ registrationId, revocation: "complete" }),
        ],
      })
    );
    expect(requests).toHaveLength(2);
  });
  it("keeps same-name device failures visible after newer successes and restart", async () => {
    const dir = await tempDir();
    let time = Date.parse("2026-11-04T12:00:00Z");
    const now = () => new Date(time);
    const devices = createDeviceRegistry({ dir, now });
    for (const relayDeviceId of ["a", "b"]) {
      await devices.register({
        platform: "ios",
        alias: "Phone",
        relayDeviceId,
        categories: ["thebe.permission"],
        token: "private-" + relayDeviceId,
      });
    }
    const start = () =>
      createPushNotifier({
        dir,
        now,
        devices: createDeviceRegistry({ dir, now }),
        identity: createPushIdentity({ dir }),
        relayUrl: "https://relay.example",
        fetch: async (_, init) => {
          const { relayDeviceId, id } = JSON.parse(String(init?.body));
          return id === "alert" && relayDeviceId === "b"
            ? Response.json({ error: "private-response" }, { status: 410 })
            : Response.json({ ok: true });
        },
      });
    const notice = {
      id: "alert",
      category: "thebe.permission",
      title: "private-title",
      body: "private-body",
      deepLink: "private-link",
    };
    const first = start();
    try {
      await first.notify(notice);
      await first.flush();
      time += 1000;
      await first.notify({
        ...notice,
        id: "device-test-123",
        category: "thebe.push_test",
        relayDeviceId: "b",
      });
      await first.flush();
      time += 1000;
      await first.notify({ ...notice, id: "new-alert" });
      await first.flush();
    } finally {
      first.close();
    }
    const restored = start();
    try {
      const handler = createThebeHttpHandler({
        version: "test",
        deviceRegistry: createDeviceRegistry({ dir, now }),
        pushOutbox: restored,
        notifications: {
          ...createNotificationService({ adapters: [] }),
          history: async (limit) =>
            Array.from({ length: Math.min(limit, 100) }, (_, i) => ({
              id: "channel-" + i,
              eventId: "event-" + i,
              targetId: "ops",
              transport: "channel" as const,
              status: "accepted" as const,
              at: new Date(time + i + 1).toISOString(),
            })),
        },
      });
      const read = async (path: string) => {
        const result = await handler.handle(
          new Request("http://localhost/v1/" + path)
        );
        expect(result.status).toBe(200);
        const body = await result.text();
        expect(body).not.toMatch(/private-|tokenDigest|"token"/);
        return JSON.parse(body);
      };
      expect(await read("health")).toMatchObject({
        push: { consecutiveFailures: 0 },
      });
      expect(await read("devices")).toMatchObject({
        devices: expect.arrayContaining([
          expect.objectContaining({ relayDeviceId: "a" }),
          expect.objectContaining({ relayDeviceId: "b" }),
        ]),
      });
      expect(await read("notifications/history")).toMatchObject({
        nextOffset: 100,
      });
      expect(await read("notifications/history?offset=100")).toMatchObject({
        items: expect.arrayContaining([
          expect.objectContaining({ targetId: "a", status: "accepted" }),
          expect.objectContaining({ targetId: "b", status: "failed" }),
        ]),
      });
      expect(await read("push/devices")).toMatchObject({
        devices: [
          {
            alias: "Phone",
            relayDeviceId: "a",
            delivery: {
              latestAlert: { eventId: "new-alert", status: "accepted" },
            },
          },
          {
            alias: "Phone",
            relayDeviceId: "b",
            delivery: {
              latestAlert: { eventId: "new-alert", status: "accepted" },
              latestTest: { eventId: "device-test-123", status: "accepted" },
              lastFailure: { eventId: "alert", reason: "device_token_invalid" },
            },
          },
        ],
      });
      for (const [device, status] of [
        ["a", "accepted"],
        ["b", "failed"],
      ]) {
        expect(
          await read(
            "notifications/history?transport=app&eventId=alert&targetId=" +
              device
          )
        ).toMatchObject({
          items: [
            {
              targetId: device,
              eventId: "alert",
              status,
              attempts: [{ status }],
            },
          ],
        });
      }
    } finally {
      restored.close();
    }
  });
  it("test-pushes only to the selected registration and retains it across token rotation", async () => {
    const events: { relayDeviceId: string; category: string }[] = [];
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: switchableContainers([]).provider,
      token: "owner",
      pushRelayUrl: "https://relay.example",
      pushPairingRequired: true,
      pushFetch: async (_url, init) => {
        if (init?.method === "GET") return extendedRelay();
        events.push(JSON.parse(String(init?.body)));
        return new Response("{}");
      },
    });
    apps.push(app);
    const call = (path: string, body?: object) =>
      app.handler.handle(
        new Request(`http://127.0.0.1/v1/${path}`, {
          method: body ? "POST" : "GET",
          headers: { "x-thebe-token": "owner" },
          ...(body ? { body: JSON.stringify(body) } : {}),
        })
      );
    const device = {
      platform: "ios",
      relayDeviceId: Buffer.alloc(32, 1).toString("base64url"),
      token: "old-token",
      categories: ["thebe.permission"],
    };
    const registered = (await (await call("devices", device)).json()) as {
      registrationId: string;
    };
    await call("devices", {
      ...device,
      relayDeviceId: Buffer.alloc(32, 2).toString("base64url"),
    });
    const id = registered.registrationId;
    const response = await call(`push/devices/${id}/test`, {});
    expect(response.status).toBe(202);
    await vi.waitFor(() =>
      expect(events).toEqual([
        expect.objectContaining({
          relayDeviceId: device.relayDeviceId,
          category: "thebe.push_test",
        }),
      ])
    );
    const rotated = await (
      await call("devices", { ...device, token: "new-token" })
    ).json();
    expect(rotated).toMatchObject({ registrationId: id });
    const listed = await (await call("devices")).json();
    expect(listed).toMatchObject({
      devices: [expect.any(Object), expect.any(Object)],
    });
    expect(JSON.stringify(listed)).not.toContain("new-token");
  });
  it("retries ordinary relay rate limits and signs again with the original Activity time", async () => {
    vi.useFakeTimers();
    const createdAt = 1796030400;
    vi.setSystemTime(createdAt * 1000);
    const calls: Array<Record<string, unknown>> = [];
    const containers = switchableContainers(["media"]);
    containers.set("media", "exited");
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: containers.provider,
      pushRelayUrl: "https://relay.example",
      pushPairingRequired: true,
      pushFetch: async (_url, init) => {
        if (init?.method === "GET") return extendedRelay();
        calls.push(JSON.parse(String(init?.body)));
        if (calls.length === 1) {
          return Response.json(
            { error: "rate limited" },
            { status: 429, headers: { "Retry-After": "60" } }
          );
        }
        return new Response("{}");
      },
    });
    apps.push(app);
    const request = (path: string, body?: object) =>
      app.handler.handle(
        new Request(
          `http://127.0.0.1:8787${path}`,
          body
            ? {
                method: "POST",
                body: JSON.stringify(body),
              }
            : {}
        )
      );
    const { publicKey } = (await (
      await request("/v1/push/identity")
    ).json()) as { publicKey: string };
    expect(
      (
        await request("/v1/devices", {
          token: "fixture-token",
          platform: "ios",
          relayDeviceId: "relay-1",
          categories: ["thebe.activity", "thebe.permission"],
        })
      ).status
    ).toBe(200);
    const { approvalId } = (await (
      await request("/v1/diagnosis", {
        resource: { id: "id-media", name: "media", provider: "docker" },
      })
    ).json()) as { approvalId: string };
    expect(approvalId).toBeTruthy();
    await vi.waitFor(async () => {
      const { push } = (await (await request("/v1/health")).json()) as {
        push: { consecutiveFailures: number };
      };
      expect(push.consecutiveFailures).toBe(1);
      expect(push).not.toHaveProperty("quotaResetsAt");
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toHaveLength(2);
    const id = `approval-${approvalId}`;
    const deepLink = `thebe://approval/${approvalId}`;
    for (const event of calls) {
      expect(event).toMatchObject({ id, deepLink, createdAt });
      expect(
        verify(
          null,
          Buffer.from(
            JSON.stringify([
              "thebe-push-v3",
              "relay-1",
              id,
              event.ts,
              "thebe.permission",
              "Thebe",
              "An action is waiting for your approval.",
              deepLink,
              id,
              1,
              createdAt,
            ])
          ),
          publicKeyOf(publicKey),
          Buffer.from(String(event.signature), "base64url")
        )
      ).toBe(true);
    }
    expect(calls[1]?.ts).not.toBe(calls[0]?.ts);
  });

  it("sends one signed, minimal event per device that registered with the relay for the category", async () => {
    const dir = await tempDir();
    const devices = createDeviceRegistry({ dir });
    await devices.register({
      token: "t1",
      platform: "ios",
      relayDeviceId: "relay-1",
      categories: ["thebe.permission"],
    });
    await devices.register({
      token: "t2",
      platform: "ios",
      relayDeviceId: "relay-2",
      categories: ["thebe.activity"],
    });
    await devices.register({
      token: "t3",
      platform: "ios",
      categories: ["thebe.permission"],
    });
    const identity = createPushIdentity({ dir });
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const notifier = createPushNotifier({
      relayUrl: "https://relay.example",
      identity,
      devices,
      now: () => new Date("2026-11-01T00:00:00Z"),
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(init.body as string) });
        return new Response("{}");
      }) as unknown as typeof fetch,
    });

    await notifier.notify({
      category: "thebe.permission",
      title: "Thebe",
      body: "An action is waiting for your approval.",
      deepLink: "thebe://approval/abc",
      id: "approval-abc",
    });
    await notifier.flush();
    notifier.close();

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://relay.example/v1/events");
    const { signature, ...rest } = calls[0]!.body as {
      signature: string;
    } & Parameters<typeof pushEventMessage>[0];
    const event: Parameters<typeof pushEventMessage>[0] = rest;
    expect(event.relayDeviceId).toBe("relay-1");
    expect(event.ticket).toBe("approval-abc");
    expect(event.seq).toBe(1);
    // The signature is random base64, so it can contain "t1" by chance; only the readable fields matter.
    expect(JSON.stringify(rest)).not.toContain("t1");
    expect(
      verify(
        null,
        Buffer.from(pushEventMessage(event)),
        publicKeyOf(identity.publicKey),
        Buffer.from(signature, "base64url")
      )
    ).toBe(true);
  });

  it("keeps the notice queued when the relay is down", async () => {
    const dir = await tempDir();
    const devices = createDeviceRegistry({ dir });
    await devices.register({
      token: "t1",
      platform: "ios",
      relayDeviceId: "relay-1",
      categories: ["thebe.permission"],
    });
    const notifier = createPushNotifier({
      relayUrl: "https://relay.example",
      identity: createPushIdentity({ dir }),
      devices,
      fetch: (async () => {
        throw new Error("offline");
      }) as unknown as typeof fetch,
    });
    await expect(
      notifier.notify({
        category: "thebe.permission",
        title: "t",
        body: "b",
        deepLink: "thebe://home",
        id: "x",
      })
    ).resolves.toBeUndefined();
    expect(notifier.status()).toMatchObject({
      pending: 1,
      consecutiveFailures: 1,
      dropped: 0,
    });
    expect(notifier.status().lastError).toContain("relay unreachable");
    notifier.close();
  });
});

describe("push identity route", () => {
  it("advertises required pairing and only signs canonical challenges for full-access Core callers", async () => {
    const settings = {
      runtime: createFakeRuntime().runtime,
      provider: emptyContainers(),
      pushRelayUrl: "https://relay.example",
      pushPairingRequired: true,
    };
    const app = createThebeApp({
      ...settings,
      token: {
        verify(value) {
          if (value === "owner") return { name: "owner" };
          if (value === "scoped")
            return { name: "client", scopes: ["mcp:read"] };
        },
      },
    });
    apps.push(app);
    const url = "http://127.0.0.1:8787/v1/push";
    const challenge = Buffer.alloc(32, 255).toString("base64url");
    const proof = (service = app, token?: string, value = challenge) =>
      service.handler.handle(
        new Request(`${url}/pairing-proof`, {
          method: "POST",
          headers: token ? { "x-thebe-token": token } : {},
          body: JSON.stringify({ challenge: value }),
        })
      );
    const identity = await app.handler.handle(
      new Request(`${url}/identity`, {
        headers: { "x-thebe-token": "owner" },
      })
    );
    const { publicKey, pairingRequired } = (await identity.json()) as {
      publicKey: string;
      pairingRequired?: boolean;
    };
    expect(pairingRequired).toBe(true);
    expect((await proof()).status).toBe(401);
    expect((await proof(app, "wrong")).status).toBe(401);
    expect((await proof(app, "scoped")).status).toBe(403);
    const noToken = createThebeApp(settings);
    apps.push(noToken);
    expect((await proof(noToken)).status).toBe(401);
    for (const nonCanonical of [
      challenge + "=",
      challenge.slice(0, -1) + "9",
      challenge.slice(1),
      " " + challenge,
    ]) {
      expect((await proof(app, "owner", nonCanonical)).status).toBe(400);
    }
    const response = await proof(app, "owner");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const { signature, publicKey: signedWith } = (await response.json()) as {
      signature: string;
      publicKey: string;
    };
    expect(signedWith).toBe(publicKey);
    expect(
      verify(
        null,
        Buffer.from(
          JSON.stringify(["thebe-push-pairing-v1", publicKey, challenge])
        ),
        publicKeyOf(publicKey),
        Buffer.from(signature, "base64url")
      )
    ).toBe(true);
  });

  it("reports where to register, and that push is off when no relay is set", async () => {
    const off = createThebeHttpHandler({ version: "0.1.0" });
    const offBody = (await (
      await off.handle(new Request("http://127.0.0.1:8787/v1/push/identity"))
    ).json()) as Record<string, unknown>;
    expect(offBody).toEqual({
      ok: true,
      available: false,
      publicKey: null,
      relayUrl: null,
    });

    const on = createThebeHttpHandler({
      version: "0.1.0",
      pushIdentity: { publicKey: "abc", relayUrl: "https://relay.example" },
    });
    const onBody = (await (
      await on.handle(new Request("http://127.0.0.1:8787/v1/push/identity"))
    ).json()) as Record<string, unknown>;
    expect(onBody).toEqual({
      ok: true,
      available: true,
      publicKey: "abc",
      relayUrl: "https://relay.example",
    });
    const unavailable = await on.handle(
      new Request("http://127.0.0.1:8787/v1/push/pairing-proof", {
        method: "POST",
        body: JSON.stringify({
          challenge: Buffer.alloc(32).toString("base64url"),
        }),
      })
    );
    expect(unavailable.status).toBe(404);
  });

  it("reports outbox state on health only when push is on", async () => {
    const off = createThebeHttpHandler({ version: "0.1.0" });
    const offBody = (await (
      await off.handle(new Request("http://127.0.0.1:8787/v1/health"))
    ).json()) as Record<string, unknown>;
    expect(offBody).not.toHaveProperty("push");

    const on = createThebeHttpHandler({
      version: "0.1.0",
      pushOutbox: {
        status: () => ({
          pending: 2,
          consecutiveFailures: 3,
          dropped: 1,
          lastDrop: {
            id: "notice-1",
            reason: "relay refused (404): unknown device",
            at: "2026-11-01T00:00:00.000Z",
          },
        }),
      },
    });
    const onBody = (await (
      await on.handle(new Request("http://127.0.0.1:8787/v1/health"))
    ).json()) as Record<string, unknown>;
    expect(onBody.push).toEqual({
      pending: 2,
      consecutiveFailures: 3,
      dropped: 1,
      lastDrop: {
        id: "notice-1",
        reason: "relay refused (404): unknown device",
        at: "2026-11-01T00:00:00.000Z",
      },
    });
  });

  it("keeps the relay device id when the same device registers again without one", async () => {
    const dir = await tempDir();
    const devices = createDeviceRegistry({ dir });
    await devices.register({
      token: "t",
      platform: "ios",
      relayDeviceId: "relay-9",
      categories: [],
    });
    const again = await devices.register({
      token: "t",
      platform: "ios",
      categories: ["thebe.permission"],
    });
    expect(again.relayDeviceId).toBe("relay-9");
    expect(again.categories).toEqual(["thebe.permission"]);
  });

  it("stores the relay device id a device registers with", async () => {
    const dir = await tempDir();
    const app = createThebeHttpHandler({
      version: "0.1.0",
      deviceStoreDir: dir,
    });
    const response = await app.handle(
      new Request("http://127.0.0.1:8787/v1/devices", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token: "t",
          platform: "ios",
          relayDeviceId: "relay-9",
          categories: ["thebe.permission"],
        }),
      })
    );
    expect(
      ((await response.json()) as Record<string, unknown>).relayDeviceId
    ).toBe("relay-9");
  });
});

describe("push app composition", () => {
  it("rechecks six approval deliveries after a minute of Relay maintenance", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T11:31:00Z"));
    const containers = switchableContainers([]);
    const attempts: { id: string; relayDeviceId: string }[] = [];
    let paused = true;
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: {
        ...containers.provider,
        restartContainer: async (id) => containers.set(id.slice(3), "running"),
      },
      token: "owner",
      pushRelayUrl: "https://relay.example",
      pushPairingRequired: true,
      pushFetch: async (url, init) => {
        const path = new URL(String(url)).pathname;
        if (path === "/v1/capabilities") return extendedRelay();
        if (path === "/v1/registrations/revoke-by-core")
          return new Response(null, { status: 204 });
        attempts.push(JSON.parse(String(init?.body)));
        return paused
          ? Response.json({ code: "delivery_paused" }, { status: 503 })
          : Response.json({ ok: true });
      },
    });
    apps.push(app);
    const call = async (
      path: string,
      method = "GET",
      body?: object,
      status?: number
    ) => {
      const response = await app.handler.handle(
        new Request(`http://127.0.0.1/v1/${path}`, {
          method,
          headers: { "x-thebe-token": "owner" },
          body: JSON.stringify(body),
        })
      );
      if (status) expect(response.status).toBe(status);
      else expect(response.ok).toBe(true);
      return response.status === 204 ? undefined : response.json();
    };
    const register = async (
      relayDeviceId: string,
      categories = ["thebe.permission"]
    ) =>
      (await call("devices", "POST", {
        token: "token-" + relayDeviceId,
        platform: "ios",
        relayDeviceId,
        categories,
      })) as { registrationId: string };
    const diagnose = async (name: string) => {
      containers.set(name, "exited");
      const resource = { id: "id-" + name, name, provider: "docker" };
      const { approvalId, runId } = (await call("diagnosis", "POST", {
        resource,
      })) as {
        approvalId: string;
        runId: string;
      };
      expect(approvalId).toBeTruthy();
      return {
        eventId: "approval-" + approvalId,
        diagnosisRunId: runId,
        resource,
      };
    };

    const { registrationId } = await register("first");
    await call("push/quiet-hours", "PUT", {
      quietHours: { start: "11:00", end: "12:00", timeZone: "UTC" },
    });
    const expired = await diagnose("expired");
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    const approved = await diagnose("approved");
    const denied = await diagnose("denied");
    await register("second");
    await register("third");
    const pending = await diagnose("pending");
    const history = () => call("notifications/history");
    expect(await history()).toMatchObject({
      items: Array.from({ length: 6 }, () => ({
        status: "queued",
        reason: "delivery_paused",
        nextAttemptAt: "2026-12-01T12:01:00.000Z",
      })),
    });

    for (const [record, allow] of [
      [approved, true],
      [denied, false],
    ] as const) {
      await call(
        "action",
        "POST",
        {
          resource: record.resource,
          diagnosisRunId: record.diagnosisRunId,
          approval: { approved: allow, client: "ios" },
          idempotencyKey: record.eventId,
        },
        allow ? 200 : 403
      );
    }
    await call("push/devices/" + registrationId, "DELETE");
    await register("second", ["thebe.activity"]);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(attempts).toHaveLength(6);
    paused = false;
    await vi.advanceTimersByTimeAsync(1);
    const accepted = { id: pending.eventId, relayDeviceId: "third" };
    expect(attempts.slice(6)).toMatchObject([accepted]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(attempts.slice(6)).toMatchObject([accepted]);
    const skipped = (eventId: string, targetId: string, reason: string) =>
      expect.objectContaining({ eventId, targetId, status: "skipped", reason });
    expect(await history()).toMatchObject({
      items: expect.arrayContaining([
        skipped(approved.eventId, "first", "approval_resolved"),
        skipped(denied.eventId, "first", "approval_resolved"),
        skipped(expired.eventId, "first", "notice_expired"),
        skipped(pending.eventId, "first", "device_revoked"),
        skipped(pending.eventId, "second", "device_unsubscribed"),
        expect.objectContaining({
          eventId: pending.eventId,
          targetId: "third",
          status: "accepted",
        }),
      ]),
    });
    expect(await call("health")).toMatchObject({
      push: { pending: 0, dropped: 5 },
    });
  });

  it("keeps an approval pending when the relay drops its push at the daily quota", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T23:59:00Z"));
    const dir = await tempDir();
    const containers = switchableContainers(["media"]);
    containers.set("media", "exited");
    const relay = vi.fn(async () =>
      Response.json(
        { code: "push_quota_exceeded", error: "daily push quota exceeded" },
        { status: 429, headers: { "Retry-After": "60" } }
      )
    );
    const start = () => {
      const app = createThebeApp({
        runtime: createFakeRuntime().runtime,
        provider: containers.provider,
        agentStoreDir: dir,
        pushRelayUrl: "https://relay.example",
        pushPairingRequired: true,
        pushFetch: relay,
      });
      apps.push(app);
      return {
        app,
        request: (path: string, body?: object) =>
          app.handler.handle(
            new Request(`http://127.0.0.1:8787${path}`, {
              method: body ? "POST" : "GET",
              body: body ? JSON.stringify(body) : undefined,
            })
          ),
      };
    };
    const first = start();
    expect(
      (
        await first.request("/v1/devices", {
          token: "device-token",
          platform: "ios",
          relayDeviceId: "relay-1",
          categories: ["thebe.permission"],
        })
      ).status
    ).toBe(200);
    const { approvalId } = (await (
      await first.request("/v1/diagnosis", {
        resource: { id: "id-media", name: "media", provider: "docker" },
      })
    ).json()) as { approvalId: string };
    expect(approvalId).toBeTruthy();
    const quotaResetsAt = "2026-12-02T00:00:00.000Z";
    await vi.waitFor(async () => {
      expect(await (await first.request("/v1/health")).json()).toMatchObject({
        push: {
          pending: 0,
          dropped: 1,
          lastDrop: {
            id: `approval-${approvalId}`,
            reason: "push_quota_exceeded",
          },
          quotaResetsAt,
        },
      });
    });
    await vi.advanceTimersByTimeAsync(5000);
    await first.app.agent.quiesce();
    const restarted = start();
    expect(await (await restarted.request("/v1/health")).json()).toMatchObject({
      push: { pending: 0, dropped: 1, quotaResetsAt },
    });
    expect(
      await (
        await restarted.request("/v1/activity?group=needs_approval")
      ).json()
    ).toMatchObject({
      items: [expect.objectContaining({ id: approvalId })],
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(
      await (await restarted.request("/v1/health")).json()
    ).not.toHaveProperty("push.quotaResetsAt");
    expect(relay).toHaveBeenCalledTimes(1);
  });

  it("exposes the outbox on health when a relay is configured", async () => {
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: emptyContainers(),
      agentStoreDir: await tempDir(),
      pushRelayUrl: "https://relay.example",
      pushFetch: (async () =>
        new Response("{}", { status: 200 })) as unknown as typeof fetch,
    });
    apps.push(app);
    const body = (await (
      await app.handler.handle(new Request("http://127.0.0.1:8787/v1/health"))
    ).json()) as Record<string, unknown>;
    expect(body.push).toEqual({
      storage: { state: "saved", unsavedChanges: 0 },
      pending: 0,
      consecutiveFailures: 0,
      dropped: 0,
    });
  });

  it.each([false, true])(
    "filters Goal attention for official relay mode %s",
    async (pushPairingRequired) => {
      const dir = await tempDir();
      const calls: Array<Record<string, unknown>> = [];
      const fake = createFakeRuntime();
      fake.queueTurns([
        {
          kind: "tools",
          calls: [
            {
              name: "goal_report",
              args: { state: "ask", question: "Which library?" },
            },
          ],
        },
      ]);
      const app = createThebeApp({
        runtime: fake.runtime,
        provider: emptyContainers(),
        agentStoreDir: dir,
        pushRelayUrl: "https://relay.example",
        pushPairingRequired,
        pushFetch: (async (_url: string, init: RequestInit) => {
          calls.push(
            JSON.parse(init.body as string) as Record<string, unknown>
          );
          return new Response("{}", { status: 200 });
        }) as unknown as typeof fetch,
      });
      apps.push(app);
      await app.handler.handle(
        new Request("http://127.0.0.1:8787/v1/devices", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            token: "t1",
            platform: "ios",
            relayDeviceId: "relay-1",
            categories: ["thebe.activity"],
          }),
        })
      );
      const created = (await (
        await app.handler.handle(
          new Request("http://127.0.0.1:8787/v1/tickets", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              task: "Move the library",
              idempotencyKey: "push-library",
              allowAsk: true,
            }),
          })
        )
      ).json()) as Record<string, any>;
      await vi.waitFor(async () => {
        const log = await app.handler.handle(
          new Request(
            `http://127.0.0.1:8787/v1/tickets/${created.ticket.id}/log`
          )
        );
        const { events } = (await log.json()) as { events: unknown[] };
        expect(events).toContainEqual(
          expect.objectContaining({ type: "ticket_completed" })
        );
      });
      if (pushPairingRequired) {
        expect(calls).toEqual([]);
        return;
      }
      await vi.waitFor(() => {
        expect(calls).toHaveLength(1);
      });
      expect(calls[0]).toMatchObject({
        relayDeviceId: "relay-1",
        category: "thebe.activity",
        body: "A task has a question for you.",
        deepLink: expect.stringContaining("thebe://goal/"),
        ticket: created.ticket.id,
        seq: 1,
      });
      expect(calls[0]).not.toHaveProperty("createdAt");
    }
  );

  it("pushes one notice while model assessments stay unavailable", async () => {
    vi.useFakeTimers();
    const dir = await tempDir();
    const calls: Array<Record<string, unknown>> = [];
    const containers = switchableContainers(["emby", "plex"]);
    const fake = createFakeRuntime();
    fake.queueTurns([
      { kind: "error", message: "503 provider unavailable" },
      { kind: "error", message: "503 provider unavailable" },
    ]);
    const app = createThebeApp({
      runtime: fake.runtime,
      provider: containers.provider,
      agentStoreDir: dir,
      sources: { containerHealth: true, intervalMs: 1000 },
      pushRelayUrl: "https://relay.example",
      pushFetch: (async (_url: string, init: RequestInit) => {
        calls.push(JSON.parse(init.body as string) as Record<string, unknown>);
        return new Response("{}", { status: 200 });
      }) as unknown as typeof fetch,
    });
    apps.push(app);
    await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/devices", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token: "t1",
          platform: "ios",
          relayDeviceId: "relay-1",
          categories: ["thebe.activity"],
        }),
      })
    );
    await app.agent.setPolicy({
      rules: ["Restart a media server that stopped"],
      acceptMode: "observe",
    });
    await vi.advanceTimersByTimeAsync(0); // Source baseline
    containers.set("emby", "exited");
    containers.set("plex", "exited");
    await vi.advanceTimersByTimeAsync(1000);
    await vi.waitFor(async () =>
      expect(await app.agent.listDecisions()).toHaveLength(2)
    );
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      category: "thebe.activity",
      body: expect.stringContaining("could not reach the model provider"),
      deepLink: "thebe://core",
    });
    await app.agent.quiesce();
  });

  it("pushes threshold warnings and paused notice for autonomous budget", async () => {
    const dir = await tempDir();
    const calls: Array<Record<string, unknown>> = [];
    const app = createThebeApp({
      runtime: createFakeRuntime().runtime,
      provider: emptyContainers(),
      agentStoreDir: dir,
      dailyBackgroundTokenBudget: 1_000,
      dailyBackgroundTokenBudgetThresholds: [0.5, 0.8, 1.0],
      pushRelayUrl: "https://relay.example",
      pushFetch: (async (_url: string, init: RequestInit) => {
        calls.push(JSON.parse(init.body as string) as Record<string, unknown>);
        return new Response("{}", { status: 200 });
      }) as unknown as typeof fetch,
    });
    apps.push(app);

    await app.handler.handle(
      new Request("http://127.0.0.1:8787/v1/devices", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          token: "t1",
          platform: "ios",
          relayDeviceId: "relay-1",
          categories: ["thebe.activity"],
        }),
      })
    );

    await app.agent.recordBackgroundUsage?.({
      id: "u1",
      input: 500,
      output: 0,
      cacheWrite: 0,
    });
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({
      category: "thebe.activity",
      title: "Background budget at 50%",
      deepLink: "thebe://usage",
    });

    await app.agent.recordBackgroundUsage?.({
      id: "u2",
      input: 500,
      output: 0,
      cacheWrite: 0,
    });
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(calls[1]).toMatchObject({
      category: "thebe.activity",
      title: "Background budget at 80%",
      deepLink: "thebe://usage",
    });
    expect(calls[2]).toMatchObject({
      category: "thebe.activity",
      title: "Background work paused",
      deepLink: "thebe://usage",
    });
  });
});

function emptyContainers(): ContainerInfoProvider {
  return {
    listContainers: async () => [],
    inspectContainer: async (id) => ({
      id,
      name: id,
      image: "image",
      state: "running",
      config: {},
    }),
    getContainerLogs: async () => "",
    getStatusSummary: async () => ({
      totalContainers: 0,
      runningContainers: 0,
      pausedContainers: 0,
      exitedContainers: 0,
      lastUpdated: 0,
    }),
  };
}

function switchableContainers(names: string[]) {
  const states = new Map(
    names.map((name) => [name, "running" as ContainerState])
  );
  const provider = {
    listContainers: async () =>
      [...states].map(([name, state]) => ({
        id: `id-${name}`,
        name,
        image: "image",
        state,
        status: state,
        created: 1,
      })),
    inspectContainer: async (id: string) => ({
      id,
      name: id.slice(3),
      image: "image",
      state: states.get(id.slice(3)) ?? "running",
      config: {},
    }),
    getContainerLogs: async () => "",
    getStatusSummary: async () => ({
      totalContainers: names.length,
      runningContainers: [...states.values()].filter(
        (state) => state === "running"
      ).length,
      pausedContainers: 0,
      exitedContainers: [...states.values()].filter(
        (state) => state === "exited"
      ).length,
      lastUpdated: 1,
    }),
  } as ContainerInfoProvider;
  return {
    provider,
    set(name: string, state: ContainerState) {
      states.set(name, state);
    },
  };
}

import { describe, expect, it } from "vitest";
import type { NotificationDeliveryRecord } from "../../../../../src/agent/communication/notifications/types.ts";
import {
  createDeviceRegistry,
  type DeviceRegistry,
} from "../../../../../src/delivery/http/access/devices.ts";
import { createThebeHttpHandler } from "../../../../../src/delivery/http/handler.ts";
import type { PushOutboxStatus } from "../../../../../src/delivery/http/http-helpers.ts";

function exportHistory(
  deviceRegistry: DeviceRegistry,
  records?: NotificationDeliveryRecord[],
  storage?: Pick<PushOutboxStatus, "storage" | "quiet">
) {
  const handler = createThebeHttpHandler({
    version: "test",
    token: "owner",
    deviceRegistry,
    pushOutbox: records && {
      status: () => ({
        pending: 0,
        dropped: 0,
        consecutiveFailures: 0,
        ...storage,
      }),
      history: (limit) => records.slice(0, limit),
    },
  });
  return (id: string, token = "owner", prefix = "v1") =>
    handler.handle(
      new Request(
        `http://localhost/${prefix}/push/devices/${id}/history-export`,
        {
          headers: { "X-Thebe-Token": token },
        }
      )
    );
}

const phone = {
  platform: "ios",
  alias: "private-phone",
  token: "private-token",
  relayDeviceId: "private-target",
  categories: ["thebe.permission"],
};

describe("push history export", () => {
  it("downloads every retained delivery for one registration without disclosing identifiers or free text", async () => {
    const registry = createDeviceRegistry();
    const { registrationId } = await registry.register(phone);
    await registry.register({
      ...phone,
      token: "private-other",
      relayDeviceId: "private-other",
    });
    const at = (i: number) =>
      new Date(1_800_000_000_000 + i * 1000).toISOString();
    const base = {
      id: "private-record",
      targetId: phone.relayDeviceId,
      eventId: "device-test-private-event",
      transport: "app" as const,
      at: at(100),
      status: "queued" as const,
      reason: "quiet_hours",
      nextAttemptAt: at(200),
      body: "private-message",
    };
    const attempts = [
      {
        at: at(98),
        status: "failed" as const,
        reason: "private-provider-error",
        token: phone.token,
      },
      {
        at: at(99),
        status: "queued" as const,
        reason: "delivery_paused",
        nextAttemptAt: at(100),
      },
    ];
    const alerts = Array.from({ length: 100 }, (_, i) => ({
      ...base,
      id: "private-record-" + i,
      eventId: "private-alert-" + i,
      at: at(99 - i),
      reason: "private-text",
    }));
    const get = exportHistory(registry, [
      { ...base, targetId: "private-other" },
      { ...base, transport: "channel" },
      { ...base, attempts },
      ...alerts,
    ]);
    const response = await get(registrationId);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; filename="?push-history\.json"?$/
    );
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("content-type")).toContain("application/json");
    const body = await response.text();
    expect(body).not.toContain("private-");
    expect(body).not.toContain(registrationId);
    const { items, exportedAt, version } = JSON.parse(body);
    expect(version).toBe(1);
    expect(new Date(exportedAt).toISOString()).toBe(exportedAt);
    expect(items).toHaveLength(101);
    expect(items[0]).toEqual({
      kind: "test",
      at: at(100),
      status: "queued",
      reason: "quiet_hours",
      nextAttemptAt: at(200),
      attempts: [{ at: at(98), status: "failed" }, attempts[1]],
    });
    expect(items[100]).toEqual({
      kind: "alert",
      at: at(0),
      status: "queued",
      nextAttemptAt: at(200),
    });
  });

  it("refuses to export a malformed timestamp instead of copying raw text", async () => {
    const registry = createDeviceRegistry();
    const { registrationId } = await registry.register(phone);
    const get = exportHistory(registry, [
      {
        id: "app:notice",
        targetId: phone.relayDeviceId,
        eventId: "notice",
        transport: "app",
        at: "private-value",
        status: "skipped",
      },
    ]);
    const response = await get(registrationId);
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private-");
  });

  it("distinguishes empty history from missing access, pairing and storage", async () => {
    const registry = createDeviceRegistry();
    const { registrationId } = await registry.register(phone);
    const unpaired = await registry.register({
      ...phone,
      token: "unpaired",
      relayDeviceId: undefined,
    });
    const get = exportHistory(registry, []);
    expect((await get(registrationId, "wrong")).status).toBe(401);
    expect((await get(registrationId, "", "docs")).status).toBe(404);
    expect((await get(registrationId, "owner", "v2")).status).toBe(404);
    expect((await get("unknown")).status).toBe(404);
    expect((await get(unpaired.registrationId)).status).toBe(404);
    expect((await exportHistory(registry)(registrationId)).status).toBe(503);
    const response = await get(registrationId);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ items: [] });
  });

  it("does not present unavailable storage as an empty export", async () => {
    const registry = createDeviceRegistry();
    const { registrationId } = await registry.register(phone);
    const unreadable = {
      ...registry,
      listManaged: async () => {
        throw new Error("private-path");
      },
    };
    for (const get of [
      exportHistory(unreadable, []),
      exportHistory(registry, [], {
        storage: { state: "read_error", unsavedChanges: 0 },
      }),
      exportHistory(registry, [], {
        quiet: { held: 0, overflow: 0, storageError: true },
      }),
    ]) {
      const response = await get(registrationId);
      expect(response.status).toBe(503);
      expect(response.headers.has("content-disposition")).toBe(false);
      expect(await response.text()).not.toContain("private-");
    }
  });
});

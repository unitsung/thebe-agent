import { expect, it, vi } from "vitest";
import {
  isPairedForPush,
  testPushResult,
  loadAdminStatus,
  mcpConnectionStatus,
  loadMcpTools,
} from "../admin/shared/status.ts";
import type { Json } from "../admin/shared/types.ts";

import { AdminApiError } from "../admin/shared/api.ts";

it("tracks exactly the queued test across retries without claiming device delivery", () => {
  const item = { transport: "app", eventId: "current", status: "accepted" };
  expect(testPushResult([item], "other")).toBe("queued");
  expect(testPushResult([{ ...item, transport: "email" }], "current")).toBe(
    "queued"
  );
  expect(testPushResult([item], "current")).toBe("accepted");
  expect(
    testPushResult(
      [{ ...item, status: "failed", reason: "relay_offline" }],
      "current"
    )
  ).toBe("offline");
  for (const status of ["unknown", "failed", "queued", "skipped"])
    expect(testPushResult([{ ...item, status }], "current")).toBe(status);
});

it("distinguishes maintenance, temporary rejections and registration problems", () => {
  const record = { transport: "app", eventId: "test" };
  for (const [reason, result] of [
    ["push_test_rate_limited", "limited"],
    ["push_quota_exceeded", "quota"],
    ["quiet_hours", "quiet"],
    ["retry_pending", "retry"],
  ]) {
    expect(
      testPushResult([{ ...record, status: "queued", reason }], "test")
    ).toBe(result);
  }
  expect(
    testPushResult(
      [{ ...record, status: "queued", reason: "delivery_paused" }],
      "test"
    )
  ).toBe("paused");
  expect(
    testPushResult(
      [{ ...record, status: "failed", reason: "device_token_invalid" }],
      "test"
    )
  ).toBe("invalid");
  expect(
    testPushResult(
      [
        {
          ...record,
          status: "failed",
          reason: "apns_temporary_failure",
          nextAttemptAt: "2027-01-01T00:00:00Z",
        },
      ],
      "test"
    )
  ).toBe("retry");
  expect(
    testPushResult(
      [{ ...record, status: "failed", reason: "apns_temporary_failure" }],
      "test"
    )
  ).toBe("exhausted");
  expect(
    testPushResult(
      [{ ...record, status: "unknown", reason: "relay_result_unknown" }],
      "test"
    )
  ).toBe("unknown");
  expect(
    healthWarnings(
      { push: { storage: { state: "write_error", unsavedChanges: 3 } } },
      null,
      (x) => x
    ).join(" ")
  ).toContain("3");
});

it("handles independent Relay features", async () => {
  const api = mockApi({
    "/v1/push/identity": {
      ticketAlertsAvailable: true,
      relayStatus: "extended",
    },
  });
  expect((await loadAdminStatus(api)).pushIdentity).toMatchObject({
    ticketAlertsAvailable: true,
    testAvailable: false,
    relayStatus: "extended",
  });
});

it("counts only active relay registrations as paired for notifications", () => {
  const device = { registrationId: "phone", platform: "ios", categories: [] };
  expect(isPairedForPush(device)).toBe(false);
  const registered = { ...device, relayDeviceId: "relay" };
  expect(isPairedForPush(registered)).toBe(true);
  expect(isPairedForPush({ ...registered, revocation: "pending" })).toBe(false);
});

it("rejects the entire snapshot if a section loses authentication", async () => {
  const failure = new AdminApiError(401, "Unauthorized");
  await expect(
    loadAdminStatus(mockApi({ "/v1/schedules": failure }))
  ).rejects.toBe(failure);
});
import { when, healthWarnings, expiryDelay } from "../admin/shared/types.ts";
it("skips invalid expiration timers and formats bad dates safely", () => {
  expect(when("bad")).toBe("—");
  expect(expiryDelay("bad", 0)).toBeUndefined();
  expect(expiryDelay("1970-01-01T00:00:01Z", 100)).toBe(900);
  expect(expiryDelay("1970-01-01T00:00:01Z", 2000)).toBe(0);
});
it("surfaces isolation, source and push failures without healthy noise", () => {
  expect(
    healthWarnings(
      {
        sources: [
          { id: "ok", state: "healthy" },
          { id: "docker", state: "failing", lastError: "Timeout" },
        ],
        push: { consecutiveFailures: 2 },
      },
      { isolation: { warnings: ["No sandbox"] } },
      (x) => x
    )
  ).toEqual(["No sandbox", "docker · Timeout", "Push failures · 2"]);
  expect(healthWarnings(null, null, (x) => x)).toEqual([]);
});
function mockApi(responses: Record<string, Json | Error> = {}) {
  const defaults: Record<string, Json> = {
    "/v1/skills": { skills: [] },
    "/v1/schedules": { schedules: [] },
    "/v1/extensions/mcp/servers": { servers: [] },
    "/v1/extensions/mcp/tools": { tools: [] },
    "/v1/machines/services": { services: [] },
    "/v1/push/devices": { devices: [] },
  };
  return vi.fn(async (path: string) => {
    const result = responses[path] ?? defaults[path] ?? {};
    if (result instanceof Error) throw result;
    return result;
  });
}

it("can refresh administration without triggering MCP discovery", async () => {
  const api = mockApi();
  await loadAdminStatus(api);
  expect(api).not.toHaveBeenCalledWith("/v1/extensions/mcp/tools");
});
it("prefers live probes over configuration and ignores disabled server probes", () => {
  const checks = [
    { id: "mcp:notes", canCheck: true, check: { status: "offline" } },
  ];
  expect(mcpConnectionStatus({ name: "notes" }, checks)).toBe("Offline");
  expect(mcpConnectionStatus({ name: "notes", disabled: true }, checks)).toBe(
    "Disabled"
  );
  expect(mcpConnectionStatus({ name: "other" }, checks)).toBe("Configured");
});
it("loads available sections and preserves failed reads instead of reporting empty lists", async () => {
  const api = mockApi({
    "/v1/health": { version: "test", capabilities: ["mcp-oauth"] },
    "/v1/system/status": { quiesced: false },
    "/v1/skills": new Error("Skill registry unavailable"),
    "/v1/schedules": { schedules: [] },
    "/v1/push/identity": { available: true, invitationsAvailable: true },
    "/v1/oauth/connections": { connections: [{ id: "connector" }] },
  });
  await expect(loadAdminStatus(api)).resolves.toMatchObject({
    version: { version: "test", quiesced: false },
    skills: null,
    schedules: [],
    pushIdentity: { invitationsAvailable: true, testAvailable: false },
    oauthEnabled: true,
    connections: [{ id: "connector" }],
    errors: ["/v1/skills · Skill registry unavailable"],
  });
});

it("skips disabled OAuth and leaves pairing unavailable without invitation support", async () => {
  const api = mockApi({
    "/v1/push/identity": { available: true },
  });
  await expect(loadAdminStatus(api)).resolves.toMatchObject({
    pushIdentity: { invitationsAvailable: false, testAvailable: false },
    oauthEnabled: false,
    connections: null,
    errors: [],
  });
  expect(api).not.toHaveBeenCalledWith("/v1/oauth/connections");
});

it("keeps a missing optional machine directory local to connection checks", async () => {
  const path = "/v1/machines/services";
  const missing = await loadAdminStatus(
    mockApi({ [path]: new AdminApiError(404, "Unsupported") })
  );
  expect(missing.machineServices).toBeNull();
  expect(missing.errors).toEqual([]);
  const failed = await loadAdminStatus(
    mockApi({ [path]: new AdminApiError(503, "Offline") })
  );
  expect(failed.errors).toContain(path + " · Offline");
});
it("keeps MCP servers and connection checks available when the tool list fails", async () => {
  const api = mockApi({
    "/v1/extensions/mcp/servers": { servers: [{ name: "notes" }] },
    "/v1/extensions/mcp/tools": { unexpected: [] },
    "/v1/machines/services": {
      services: [{ id: "mcp:notes", canCheck: true }],
    },
  });
  await expect(loadAdminStatus(api)).resolves.toMatchObject({
    servers: [{ name: "notes" }],
    machineServices: [{ id: "mcp:notes", canCheck: true }],
    errors: [],
  });
  await expect(loadMcpTools(api)).rejects.toThrow(
    "The server did not return tools"
  );
});

it("distinguishes failed push discovery from configured test delivery", async () => {
  await expect(
    loadAdminStatus(
      mockApi({
        "/v1/push/identity": new Error("Push identity unavailable"),
      })
    )
  ).resolves.toMatchObject({ pushIdentity: null });
  await expect(
    loadAdminStatus(
      mockApi({
        "/v1/push/identity": { testPushAvailable: true },
      })
    )
  ).resolves.toMatchObject({
    pushIdentity: { invitationsAvailable: false, testAvailable: true },
  });
});

it("reports an unavailable Core as a failed refresh", async () => {
  const api = mockApi({
    "/v1/system/status": new Error("Core unavailable"),
  });
  await expect(loadAdminStatus(api)).rejects.toThrow("Core unavailable");
});

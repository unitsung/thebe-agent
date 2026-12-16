import { expect, it, vi } from "vitest";
import { loadAdminStatus } from "../admin/shared/status.ts";
import type { Json } from "../admin/shared/types.ts";

import { AdminApiError } from "../admin/shared/api.ts";
it("rejects the entire snapshot if a section loses authentication", async () => {
  const failure = new AdminApiError(401, "Unauthorized");
  await expect(
    loadAdminStatus(mockApi({ "/v1/schedules": failure }))
  ).rejects.toBe(failure);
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
    tools: null,
    machineServices: [{ id: "mcp:notes", canCheck: true }],
    errors: ["/v1/extensions/mcp/tools · Core did not return tools"],
  });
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
